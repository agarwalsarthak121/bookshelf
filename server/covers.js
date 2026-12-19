// Finds cover images on Google Books and Open Library, and stores them as files in data/covers/.
import fsp from 'node:fs/promises';
import path from 'node:path';

import { lookup } from './lookup.js';

// All candidate covers for an item, best match first.
export async function searchCovers({ title, creators }) {
  const results = await lookup({ title, creators });
  return results.filter(r => r.cover).map(r => ({
    source: r.source, title: r.title, author: r.creators, year: r.year,
    url: r.cover.url, fallback: r.cover.fallback, thumb: r.cover.thumb, score: r.score,
  }));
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
        if (!getLibrary().items[it.id] || this.covers[safeId(it.id)]) { this.state.done++; continue; }
        try {
          const best = (await searchCovers(it)).find(c => c.score >= 0.6);
          if (best && !this.covers[safeId(it.id)]) { await this.saveFromUrl(it.id, best.url, best.fallback); this.state.found++; }
          else if (!best) this.missing.add(it.id);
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
