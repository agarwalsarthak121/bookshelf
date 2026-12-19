// Looks up books and comics on Google Books and Open Library and turns the results
// into Bookshelf fields: creators, publisher, pages, year, ISBN, description, category and cover.
const GB = process.env.GB_BASE || 'https://www.googleapis.com/books/v1/volumes';
const OL = process.env.OL_BASE || 'https://openlibrary.org/search.json';
const OLC = process.env.OL_COVERS_BASE || 'https://covers.openlibrary.org/b/id';
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'vol', 'volume', 'book', 'edition', 'part']);

export function cleanTitle(t = '') {
  return t.replace(/\(([^)]*)\)/g, (m, inner) => (/compendium|omnibus|deluxe|illustrated|edition|onward|compact|special/i.test(inner) || /[^\x00-\x7F]/.test(inner) ? '' : m))
    .replace(/[^\x00-\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
}
const tokens = s => (s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w));
const surnames = c => (c || '').split(',').map(s => s.trim().split(' ').slice(-1)[0].toLowerCase()).filter(Boolean);

export function score(query, cand) {
  const q = tokens(query.title); const c = new Set(tokens(cand.title));
  if (!q.length) return 0;
  let s = q.filter(w => c.has(w)).length / q.length;
  s -= Math.min(0.25, [...c].filter(w => !q.includes(w)).length * 0.04);
  const want = surnames(query.creators);
  const have = (cand.creators || '').toLowerCase();
  if (want.length && have && want.some(w => have.includes(w))) s += 0.3;
  return Math.round(s * 100) / 100;
}

const COMIC_PUBLISHERS = /\b(dc|marvel|image|dark horse|idw|vertigo|boom|viz|kodansha|yen press|seven seas|vertical|titan|dynamite|oni|top shelf|fantagraphics|drawn & quarterly|first second|holy cow|yali|raj comics|tokyopop|abrams comicarts)\b/i;
const MANGA = /manga|viz|kodansha|yen press|seven seas|tokyopop|vertical/i;
const INDIAN = /holy cow|yali|raj comics|amar chitra|campfire|bullseye press/i;
const SUPER = /superhero|super hero|batman|superman|spider-?man|wonder woman|avengers|x-men|justice league|daredevil|green lantern|flash|captain america|iron man|hulk|thor|wolverine/i;

// Guesses comic vs book and a category from the subjects, publisher and title.
export function classify({ subjects = [], publisher = '', title = '' }) {
  const subj = subjects.join(' | ').toLowerCase();
  const isComic = /comic|graphic novel|manga|cartoons/.test(subj) || COMIC_PUBLISHERS.test(publisher);
  if (isComic) {
    if (INDIAN.test(publisher)) return { kind: 'comic', category: 'Indian' };
    if (/manga/.test(subj) || MANGA.test(publisher)) return { kind: 'comic', category: 'Manga' };
    if (SUPER.test(subj) || SUPER.test(title)) return { kind: 'comic', category: 'Superhero' };
    return { kind: 'comic', category: 'Non-superhero' };
  }
  const rules = [
    [/horror|ghost|supernatural|occult|paranormal/, 'Horror'],
    [/thriller|suspense|psychological fiction/, 'Thriller'],
    [/mystery|detective|crime|murder/, 'Mystery'],
    [/science fiction|sci-fi|dystopia|time travel/, 'Sci-fi'],
    [/fantasy|magic|wizards|dragons/, 'Fantasy'],
    [/mytholog|epic|mahabharata|ramayana|folklore/, 'Mythology'],
    [/puzzle|games|riddles/, 'Puzzle'],
    [/biography|history|self-help|business|science|philosophy|psychology|nonfiction|non-fiction|essays|true crime/, 'Non-fiction'],
  ];
  for (const [re, cat] of rules) if (re.test(subj)) return { kind: 'book', category: cat };
  return { kind: 'book', category: subj ? 'Literary' : '' };
}

function stripHtml(s = '') {
  return s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
}

async function getJSON(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Bookshelf/1.0 (personal library app)' } });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.json();
}

async function googleBooks(q) {
  const data = await getJSON(`${GB}?q=${encodeURIComponent(q)}&maxResults=12&printType=books&country=IN`);
  return (data.items || []).map(v => {
    const i = v.volumeInfo || {};
    const thumb = i.imageLinks?.thumbnail?.replace(/^http:\/\/books\.google/, 'https://books.google').replace('&edge=curl', '');
    const isbn = (i.industryIdentifiers || []).find(x => x.type === 'ISBN_13') || (i.industryIdentifiers || [])[0];
    const price = v.saleInfo?.listPrice?.currencyCode === 'INR' ? Math.round(v.saleInfo.listPrice.amount) : null;
    const title = [i.title, i.subtitle].filter(Boolean).join(': ');
    return {
      source: 'Google Books', sourceId: v.id, title,
      creators: (i.authors || []).join(', '), publisher: i.publisher || '', pages: i.pageCount || null,
      year: (i.publishedDate || '').slice(0, 4), isbn: isbn?.identifier || '', description: stripHtml(i.description || '').slice(0, 2000),
      subjects: i.categories || [], price,
      cover: thumb ? { url: `${thumb}&fife=w600`, fallback: thumb, thumb } : null,
      ...classify({ subjects: i.categories || [], publisher: i.publisher || '', title }),
    };
  });
}

async function openLibrary(params) {
  const p = new URLSearchParams({ ...params, limit: '12', fields: 'key,cover_i,title,subtitle,author_name,publisher,number_of_pages_median,first_publish_year,isbn,subject' });
  const data = await getJSON(`${OL}?${p}`);
  return (data.docs || []).map(d => {
    const subjects = (d.subject || []).slice(0, 30);
    const publisher = (d.publisher || [])[0] || '';
    const title = [d.title, d.subtitle].filter(Boolean).join(': ');
    return {
      source: 'Open Library', sourceId: d.key, title,
      creators: (d.author_name || []).slice(0, 4).join(', '), publisher, pages: d.number_of_pages_median || null,
      year: d.first_publish_year ? String(d.first_publish_year) : '', isbn: (d.isbn || [])[0] || '', description: '',
      subjects, price: null,
      cover: d.cover_i ? { url: `${OLC}/${d.cover_i}-L.jpg?default=false`, thumb: `${OLC}/${d.cover_i}-M.jpg` } : null,
      ...classify({ subjects, publisher, title }),
    };
  });
}

// Free text ("kill or be killed brubaker") or a known item ({ title, creators }).
export async function lookup({ q, title, creators }) {
  let runs;
  const t = cleanTitle(title || '');
  const author = surnames(creators)[0] || '';
  if (q) runs = [googleBooks(q), openLibrary({ q })];
  else runs = [googleBooks(`intitle:${t}${author ? ` inauthor:${author}` : ''}`), openLibrary(author ? { title: t, author } : { title: t })];
  const settled = await Promise.allSettled(runs);
  let results = settled.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
  const failures = settled.filter(r => r.status === 'rejected');
  if (!q && results.length < 3 && author) {
    const more = await Promise.allSettled([googleBooks(`intitle:${t}`), openLibrary({ title: t })]);
    results = results.concat(more.flatMap(r => (r.status === 'fulfilled' ? r.value : [])));
  }
  if (!results.length && failures.length === runs.length) throw new Error(failures[0].reason.message);
  const query = q ? { title: q, creators: '' } : { title: t, creators };
  const seen = new Set();
  const ranked = results
    .filter(r => { const k = `${tokens(r.title).join(' ')}|${surnames(r.creators)[0] || ''}|${r.cover?.url || r.source}`; return seen.has(k) ? false : seen.add(k); })
    .map(r => ({ ...r, score: score(query, r) + (r.cover ? 0.05 : 0) + (r.description ? 0.03 : 0) }))
    .sort((a, b) => b.score - a.score);
  const good = ranked.filter(r => r.score >= 0.25);
  return (good.length ? good : ranked.slice(0, 4)).slice(0, 12);
}
