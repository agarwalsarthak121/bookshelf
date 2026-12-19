// Finds cover images on Google Books and Open Library, and stores them as files in data/covers/.
import fsp from 'node:fs/promises';
import path from 'node:path';

const GB = process.env.GB_BASE || 'https://www.googleapis.com/books/v1/volumes';
const OL = process.env.OL_BASE || 'https://openlibrary.org/search.json';
const OLC = process.env.OL_COVERS_BASE || 'https://covers.openlibrary.org/b/id';
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'vol', 'volume', 'book', 'edition', 'part']);

export function cleanTitle(t = '') {
  return t.replace(/\(([^)]*)\)/g, (m, inner) => (/compendium|omnibus|deluxe|illustrated|edition|onward|compact|special/i.test(inner) || /[^\x00-\x7F]/.test(inner) ? '' : m))
    .replace(/[^\x00-\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
}
const tokens = s => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w));
const surnames = c => (c || '').split(',').map(s => s.trim().split(' ').slice(-1)[0].toLowerCase()).filter(Boolean);

function score(query, cand) {
  const q = tokens(query.title); const c = new Set(tokens(cand.title));
  if (!q.length) return 0;
  let s = q.filter(w => c.has(w)).length / q.length;
  const extra = [...c].filter(w => !q.includes(w)).length;
  s -= Math.min(0.25, extra * 0.04);
  const want = surnames(query.author);
  const have = (cand.author || '').toLowerCase();
  if (want.length && have && want.some(w => have.includes(w))) s += 0.3;
  return s;
}

async function getJSON(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Bookshelf/1.0 (personal library app)' } });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.json();
}

async function googleBooks(title, author) {
  let q = `intitle:${title}`;
  if (author) q += ` inauthor:${author}`;
  const data = await getJSON(`${GB}?q=${encodeURIComponent(q)}&maxResults=10&printType=books`);
  return (data.items || []).filter(v => v.volumeInfo?.imageLinks?.thumbnail).map(v => {
    const thumb = v.volumeInfo.imageLinks.thumbnail.replace(/^http:\/\/books\.google/, 'https://books.google').replace('&edge=curl', '');
    return {
      source: 'Google Books', title: [v.volumeInfo.title, v.volumeInfo.subtitle].filter(Boolean).join(': '),
      author: (v.volumeInfo.authors || []).join(', '), year: (v.volumeInfo.publishedDate || '').slice(0, 4),
      url: `${thumb}&fife=w600`, fallback: thumb, thumb,
    };
  });
}

async function openLibrary(title, author) {
  const p = new URLSearchParams({ title, limit: '10', fields: 'cover_i,title,author_name,first_publish_year' });
  if (author) p.set('author', author);
  const data = await getJSON(`${OL}?${p}`);
  return (data.docs || []).filter(d => d.cover_i).map(d => ({
    source: 'Open Library', title: d.title, author: (d.author_name || []).join(', '), year: String(d.first_publish_year || ''),
    url: `${OLC}/${d.cover_i}-L.jpg?default=false`, thumb: `${OLC}/${d.cover_i}-M.jpg`,
  }));
}

// All candidate covers for an item, best match first.
export async function searchCovers({ title, creators, kind }) {
  const t = cleanTitle(title);
  const author = surnames(creators)[0] || '';
  const query = { title: t, author: creators };
  const runs = [googleBooks(t, author), openLibrary(t, author)];
  let results = (await Promise.allSettled(runs)).flatMap(r => (r.status === 'fulfilled' ? r.value : []));
  if (results.length < 3 && author) {
    const more = await Promise.allSettled([googleBooks(t, ''), openLibrary(t, '')]);
    results = results.concat(more.flatMap(r => (r.status === 'fulfilled' ? r.value : [])));
  }
  const seen = new Set();
  return results
    .filter(r => (seen.has(r.url) ? false : seen.add(r.url)))
    .map(r => ({ ...r, score: score(query, r) + (kind === 'comic' && r.source === 'Google Books' ? 0.02 : 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);
}

async function fetchImage(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'follow' });
  if (!res.ok) throw new Error(`Image request failed (${res.status})`);
  const type = res.headers.get('content-type') || '';
  if (!type.startsWith('image/')) throw new Error('Not an image');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2500) throw new Error('Image too small (probably a placeholder)');
  return buf;
}

export class CoverStore {
  constructor(dir) {
    this.dir = dir;
    this.missingFile = path.join(dir, 'missing.json');
    this.covers = {}; // id -> mtime
    this.missing = new Set();
    this.state = { running: false, done: 0, total: 0 };
    this.queued = false;
  }

  async init() {
    await fsp.mkdir(this.dir, { recursive: true });
    for (const f of await fsp.readdir(this.dir)) {
      if (!f.endsWith('.jpg')) continue;
      const st = await fsp.stat(path.join(this.dir, f));
      this.covers[f.slice(0, -4)] = Math.round(st.mtimeMs);
    }
    try { this.missing = new Set(JSON.parse(await fsp.readFile(this.missingFile, 'utf8'))); } catch { /* first run */ }
  }

  file(id) { return path.join(this.dir, `${safeId(id)}.jpg`); }

  async saveFromUrl(id, url, fallback) {
    let buf;
    try { buf = await fetchImage(url); } catch (err) { if (!fallback) throw err; buf = await fetchImage(fallback); }
    await fsp.writeFile(this.file(id), buf);
    this.covers[safeId(id)] = Date.now();
    this.missing.delete(id);
    await this.saveMissing();
  }

  async remove(id) {
    await fsp.unlink(this.file(id)).catch(() => {});
    delete this.covers[safeId(id)];
    this.missing.add(id);
    await this.saveMissing();
  }

  saveMissing() { return fsp.writeFile(this.missingFile, JSON.stringify([...this.missing])).catch(() => {}); }

  status() { return { covers: this.covers, missing: [...this.missing], ...this.state }; }

  // Looks up covers for every item that has neither a cover file nor a pasted link.
  fill(getLibrary, { retry = false } = {}) {
    if (retry) this.missing.clear();
    if (this.state.running) { this.queued = true; return; }
    const todo = Object.values(getLibrary().items).filter(it => !it.cover && !this.covers[safeId(it.id)] && !this.missing.has(it.id));
    if (!todo.length) return;
    this.state = { running: true, done: 0, total: todo.length, found: 0 };
    (async () => {
      let offline = 0;
      for (const it of todo) {
        if (!getLibrary().items[it.id]) { this.state.done++; continue; }
        try {
          const best = (await searchCovers(it)).find(c => c.score >= 0.6);
          if (best) { await this.saveFromUrl(it.id, best.url, best.fallback); this.state.found++; } else this.missing.add(it.id);
          offline = 0;
        } catch (err) {
          if (++offline >= 3) { console.log(`Cover lookup paused: ${err.message}. Is this device online?`); break; }
        }
        this.state.done++;
        await new Promise(r => setTimeout(r, 350));
      }
      await this.saveMissing();
      console.log(`Covers: found ${this.state.found} of ${this.state.total}.`);
      this.state.running = false;
      if (this.queued) { this.queued = false; this.fill(getLibrary); }
    })();
  }
}

export function safeId(id) { return String(id).replace(/[^a-zA-Z0-9_-]/g, '_'); }
