export const COLUMNS = [
  { key: 'reading', label: 'Currently reading', short: 'Reading', empty: 'Drag something here to start reading it.' },
  { key: 'unread', label: 'On the shelf', short: 'To read', empty: 'Everything you own is read. Time to buy more.' },
  { key: 'finished', label: 'Finished', short: 'Finished', empty: 'Books you finish land here.' },
  { key: 'wishlist', label: 'Wishlist', short: 'Wishlist', empty: 'Nothing on the wishlist.' },
];

export const CATEGORIES = {
  comic: ['Superhero', 'Non-superhero', 'Manga', 'Indian'],
  book: ['Horror', 'Thriller', 'Mystery', 'Sci-fi', 'Fantasy', 'Mythology', 'Literary', 'Non-fiction', 'Puzzle'],
};
export const BUY_STATUSES = ['Ready to buy', 'Expensive', 'Wait for compact', 'Not available', 'Price TBD', 'Check if owned'];
export const PRIORITIES = ['High', 'Medium', 'Low'];

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// Spine palettes: [background, accent]
const PALETTES = [
  ['#1f3a4d', '#d9b36c'], ['#6b1e23', '#e8c77c'], ['#22303f', '#c9c2b0'], ['#c08a2b', '#2a1d10'],
  ['#2f4a35', '#e4d39b'], ['#2b2b2e', '#d0453a'], ['#4a2c4f', '#e7c6a3'], ['#a44a24', '#f1dfbf'],
  ['#e8dcc2', '#7a2b22'], ['#35506b', '#f0c75e'], ['#121212', '#f2f2f2'], ['#7c6a4a', '#1c1610'],
  ['#0f4c4a', '#f3a65a'], ['#8f2d4a', '#f6d7a7'], ['#d7c25a', '#1d1d1d'], ['#3d3d73', '#e9e1ff'],
];

export function paletteFor(item) {
  const [bg, accent] = PALETTES[hash(item.title + item.creators) % PALETTES.length];
  return { bg, accent, fg: luminance(bg) > 0.5 ? '#1a140e' : '#f7f0e2' };
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => {
    v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function defaultPages(item) {
  if (item.pages) return item.pages;
  const t = item.title.toLowerCase();
  if (/compendium|omnibus|complete|saga|absolute/.test(t)) return 620;
  if (item.kind === 'book') return 320;
  if (item.category === 'Manga') return 200;
  return 180;
}

export function spineSize(item) {
  const h = hash(item.id || item.title);
  const pages = defaultPages(item);
  const width = Math.round(Math.min(66, Math.max(24, 15 + pages / 13)));
  let height;
  if (item.kind === 'book') height = 188 + (h % 22);
  else if (item.category === 'Manga') height = 166 + (h % 10);
  else height = 206 + (h % 18);
  if (/omnibus|compendium|deluxe|illustrated/i.test(item.title)) height += 14;
  return { width, height: Math.min(height, 232) };
}

export function publisherMark(pub = '') {
  const p = pub.toLowerCase();
  if (!p) return '';
  if (p.includes('vertigo')) return 'V';
  if (p.startsWith('dc')) return 'DC';
  if (p.includes('marvel')) return 'M';
  if (p.includes('image')) return 'i';
  if (p.includes('dark horse')) return 'DH';
  if (p.includes('idw')) return 'IDW';
  if (p.includes('viz')) return 'VIZ';
  if (p.includes('holy cow')) return 'HC';
  if (p.includes('yali')) return 'YD';
  return pub.split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase();
}

export function rupees(n) {
  if (n == null || n === '' || isNaN(n)) return '';
  return '₹' + Number(n).toLocaleString('en-IN');
}

export function shortCreators(c = '') {
  const parts = c.split(',').map(s => s.trim()).filter(Boolean);
  const last = parts.map(p => p.split(' ').slice(-1)[0]);
  return last.slice(0, 2).join(' · ');
}

export function newId(kind, title) {
  return `${kind[0]}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}-${Date.now().toString(36)}`;
}

export function blankItem(kind = 'comic') {
  return {
    id: '', kind, title: '', creators: '', publisher: '', category: CATEGORIES[kind][0], format: '',
    pages: null, progress: 0, rating: 0, price: null, ppMin: null, ppMax: null, buyStatus: '',
    whereToBuy: '', priority: '', notes: '', cover: '', year: '', isbn: '', description: '',
    addedAt: new Date().toISOString().slice(0, 10),
  };
}

export function matches(item, { kind, query, category }) {
  if (kind !== 'all' && item.kind !== kind) return false;
  if (category && item.category !== category) return false;
  if (query) {
    const q = query.toLowerCase();
    const hay = `${item.title} ${item.creators} ${item.publisher} ${item.category} ${item.notes}`.toLowerCase();
    if (!q.split(/\s+/).every(w => hay.includes(w))) return false;
  }
  return true;
}

const DETAIL_FIELDS = ['creators', 'publisher', 'pages', 'year', 'isbn', 'description'];
const LABELS = { title: 'title', creators: 'creators', publisher: 'publisher', pages: 'pages', year: 'year', isbn: 'ISBN', description: 'description', category: 'category', kind: 'type', price: 'price' };

// Turns an internet match into a patch for an item.
// "replace" (adding something new) takes everything; "fill" only fills fields that are empty.
export function matchPatch(item, m, mode = 'fill', { withPrice = false } = {}) {
  const patch = {};
  const empty = v => v == null || v === '' || v === 0;
  if (mode === 'replace') {
    if (m.title) patch.title = m.title;
    if (m.kind) patch.kind = m.kind;
    if (m.category) patch.category = m.category;
  }
  for (const k of DETAIL_FIELDS) {
    if (m[k] && (mode === 'replace' || empty(item[k]))) patch[k] = m[k];
  }
  if (withPrice && m.price && empty(item.price)) patch.price = m.price;
  const changed = Object.keys(patch).filter(k => String(patch[k]) !== String(item[k] ?? ''));
  return { patch: Object.fromEntries(changed.map(k => [k, patch[k]])), labels: changed.map(k => LABELS[k] || k) };
}

export function needsDetails(item) {
  return !item.description || !item.pages || !item.year || !item.publisher || !item.creators;
}

export function safeId(id) { return String(id).replace(/[^a-zA-Z0-9_-]/g, '_'); }

// Where an item's cover comes from: a downloaded file on the server, or a link saved on the item.
export function coverSrc(item, covers) {
  const v = covers?.[safeId(item.id)];
  if (v) return `/covers/${safeId(item.id)}.jpg?v=${v}`;
  return item.cover || '';
}

export async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

export function toCSV(lib) {
  const cols = ['shelf', 'kind', 'title', 'creators', 'publisher', 'category', 'year', 'isbn', 'pages', 'progress', 'rating', 'price', 'ppMin', 'ppMax', 'buyStatus', 'whereToBuy', 'priority', 'notes'];
  const esc = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [cols.join(',')];
  for (const c of COLUMNS) for (const id of lib.columns[c.key]) {
    const it = lib.items[id]; if (!it) continue;
    rows.push(cols.map(k => esc(k === 'shelf' ? c.short : it[k])).join(','));
  }
  return rows.join('\n');
}

export function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// The cheapest in-stock tracked price for an item, and whether it just dropped.
export function liveOffer(item, prices) {
  let best = null;
  for (const link of item.links || []) {
    const e = prices?.[link.key];
    if (!e?.price || e.inStock === false) continue;
    if (!best || e.price < best.price) best = { ...e, key: link.key };
  }
  if (!best) return null;
  const h = best.history || [];
  const prev = h.length > 1 ? h[h.length - 2][1] : null;
  const changedAt = h.length ? Date.parse(h[h.length - 1][0]) : 0;
  best.dropped = prev && best.price < prev && Date.now() - changedAt < 7 * 864e5 ? prev : null;
  return best;
}

export function effectivePrice(item, prices) {
  return liveOffer(item, prices)?.price ?? (Number(item.price) || 0);
}

export function ago(iso) {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function looksLikeLink(s) { return /^(https?:\/\/|www\.|amzn\.|a\.co\/)/i.test(s.trim()) || /amazon\.[a-z.]+\//i.test(s); }

export function cleanShopTitle(t = '') {
  return t.replace(/\s*[([](paperback|hardcover|hardback|kindle edition|mass market paperback|graphic novel)[)\]]\s*$/i, '')
    .replace(/\s*[-–:|]\s*(paperback|hardcover)\b.*$/i, '').trim();
}
