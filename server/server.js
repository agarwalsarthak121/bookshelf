// Bookshelf server: serves the built app and stores your library in a JSON file.
// No npm packages needed at runtime, so it runs as-is in Termux on Android.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { CoverStore, searchCovers, safeId } from './covers.js';
import { lookup } from './lookup.js';
import { PriceTracker } from './prices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'library.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const SEED_FILE = path.join(ROOT, 'server', 'seed.json');
const PORT = Number(process.env.PORT || 5180);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BACKUPS = 30;
const covers = new CoverStore(path.join(DATA_DIR, 'covers'));
const getLibrary = () => library;
const prices = new PriceTracker(DATA_DIR, getLibrary);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json',
};

let library = null;
let writeChain = Promise.resolve();
let lastBackupAt = 0;

async function load() {
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
  try {
    library = JSON.parse(await fsp.readFile(DB_FILE, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error(`Could not read ${DB_FILE}: ${err.message}`);
      process.exit(1);
    }
    library = JSON.parse(await fsp.readFile(SEED_FILE, 'utf8'));
    library.version = 1;
    await persist();
    console.log('Created data/library.json from the starter collection.');
  }
}

function persist() {
  const snapshot = JSON.stringify(library, null, 1);
  writeChain = writeChain.then(async () => {
    const tmp = DB_FILE + '.tmp';
    await fsp.writeFile(tmp, snapshot);
    await fsp.rename(tmp, DB_FILE);
    // Keep at most one backup every 10 minutes, newest MAX_BACKUPS only.
    if (Date.now() - lastBackupAt > 10 * 60 * 1000) {
      lastBackupAt = Date.now();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      await fsp.writeFile(path.join(BACKUP_DIR, `library-${stamp}.json`), snapshot);
      const files = (await fsp.readdir(BACKUP_DIR)).filter(f => f.endsWith('.json')).sort();
      for (const f of files.slice(0, Math.max(0, files.length - MAX_BACKUPS))) {
        await fsp.unlink(path.join(BACKUP_DIR, f)).catch(() => {});
      }
    }
  }).catch(err => console.error('Save failed:', err.message));
  return writeChain;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, limit = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function isValidLibrary(lib) {
  return lib && typeof lib === 'object' && lib.items && typeof lib.items === 'object' &&
    lib.columns && ['reading', 'unread', 'finished', 'wishlist'].every(k => Array.isArray(lib.columns[k]));
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/health') return send(res, 200, { ok: true, version: library.version });

  if (url.pathname === '/api/library' && req.method === 'GET') {
    const since = Number(url.searchParams.get('since') || 0);
    if (since && since === library.version) return send(res, 200, { unchanged: true, version: library.version });
    return send(res, 200, library);
  }

  if (url.pathname === '/api/library' && req.method === 'PUT') {
    let payload;
    try { payload = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Invalid JSON' }); }
    const { baseVersion, library: next, force } = payload || {};
    if (!isValidLibrary(next)) return send(res, 400, { error: 'Not a library document' });
    if (!force && baseVersion !== library.version) {
      return send(res, 409, { error: 'Changed on another device', library });
    }
    library = { ...next, version: library.version + 1, savedAt: new Date().toISOString() };
    await persist();
    covers.fill(getLibrary); // look up covers for anything newly added
    return send(res, 200, { version: library.version, savedAt: library.savedAt });
  }

  if (url.pathname === '/api/prices' && req.method === 'GET') return send(res, 200, prices.view());

  if (url.pathname === '/api/prices/check' && req.method === 'POST') {
    let body; try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Invalid JSON' }); }
    if (!body?.url) return send(res, 400, { error: 'Give a product link' });
    try {
      const item = body.itemId ? library.items[body.itemId] : null;
      return send(res, 200, await prices.check(body.url, { notify: !!item, item }));
    } catch (err) { return send(res, 502, { error: err.message }); }
  }

  if (url.pathname === '/api/prices/run' && req.method === 'POST') { prices.runAll(); await new Promise(r => setTimeout(r, 50)); return send(res, 200, prices.view()); }
  if (url.pathname === '/api/prices/read' && req.method === 'POST') { await prices.markRead(); return send(res, 200, prices.view()); }

  if (url.pathname === '/api/settings') {
    if (req.method === 'GET') return send(res, 200, prices.settings);
    if (req.method === 'PUT') {
      let body; try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Invalid JSON' }); }
      return send(res, 200, await prices.updateSettings(body || {}));
    }
  }

  if (url.pathname === '/api/notify/test' && req.method === 'POST') {
    const results = await prices.send('Bookshelf price alerts are on', 'You will get a message like this when something on your wishlist gets cheaper, hits your target price, or comes back in stock.', { type: 'test' });
    return send(res, 200, { results });
  }

  if (url.pathname === '/api/lookup') {
    const q = Object.fromEntries(url.searchParams);
    if (!q.q && !q.title) return send(res, 400, { error: 'Give q or title' });
    try { return send(res, 200, { results: await lookup(q) }); }
    catch (err) { return send(res, 502, { error: `Could not reach Google Books or Open Library (${err.message}). Is the tablet online?` }); }
  }

  if (url.pathname === '/api/covers' && req.method === 'GET') return send(res, 200, covers.status());

  if (url.pathname === '/api/covers/search') {
    const q = Object.fromEntries(url.searchParams);
    try { return send(res, 200, { results: await searchCovers({ title: q.title || '', creators: q.creators || '', kind: q.kind }) }); }
    catch (err) { return send(res, 502, { error: `Could not search for covers: ${err.message}` }); }
  }

  if (url.pathname === '/api/covers/fill' && req.method === 'POST') {
    let retry = false;
    try { retry = !!JSON.parse((await readBody(req)) || '{}').retry; } catch { /* no body */ }
    covers.fill(getLibrary, { retry });
    return send(res, 200, covers.status());
  }

  const m = url.pathname.match(/^\/api\/covers\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]); // may be an item that was just added and not saved yet
    if (req.method === 'DELETE') { await covers.remove(id); return send(res, 200, covers.status()); }
    if (req.method === 'PUT') {
      let body; try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Invalid JSON' }); }
      if (!/^https?:\/\//.test(body?.url || '')) return send(res, 400, { error: 'Give an http(s) image link' });
      try { await covers.saveFromUrl(id, body.url, body.fallback); return send(res, 200, covers.status()); }
      catch (err) { return send(res, 502, { error: `Could not download that image: ${err.message}` }); }
    }
  }

  return send(res, 404, { error: 'Not found' });
}

async function serveCover(res, name) {
  const file = path.join(covers.dir, `${safeId(name.replace(/\.jpg$/, ''))}.jpg`);
  try {
    const buf = await fsp.readFile(file);
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.end(buf);
  } catch { send(res, 404, 'No cover', 'text/plain'); }
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = path.normalize(path.join(DIST, rel));
  if (!file.startsWith(DIST)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const st = await fsp.stat(file);
    if (st.isDirectory()) file = path.join(file, 'index.html');
  } catch {
    file = path.join(DIST, 'index.html'); // SPA fallback
  }
  if (!fs.existsSync(file)) {
    return send(res, 500, 'The app is not built. Run "npm install && npm run build" once.', 'text/plain');
  }
  const ext = path.extname(file);
  const immutable = rel.startsWith('/assets/');
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
}

await load();
await covers.init();
covers.fill(getLibrary);
await prices.init();

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname.startsWith('/covers/')) return await serveCover(res, decodeURIComponent(url.pathname.slice(8)));
    return await serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: err.message });
  }
}).listen(PORT, HOST, () => {
  const ips = lanAddresses();
  console.log(`\n  Bookshelf is running.\n`);
  console.log(`  On this device:      http://localhost:${PORT}`);
  for (const ip of ips) console.log(`  On your Wi-Fi:       http://${ip}:${PORT}`);
  if (!ips.length) console.log('  (No Wi-Fi address found. Run "ifconfig" to find this device\'s IP.)');
  console.log(`\n  Library file: ${DB_FILE}\n`);
});
