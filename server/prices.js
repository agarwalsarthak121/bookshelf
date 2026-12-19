// Tracks shop prices for links saved on items, checks them on a schedule and sends alerts on drops.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readProduct, normalize, BlockedError } from './stores.js';

// All price alerts go to this ntfy topic. Subscribe to it in the ntfy app on your phone.
export const NTFY_SERVER = 'https://ntfy.sh';
export const NTFY_TOPIC = 'bookshelf-rhqx8ucisluu';

const DEFAULT_SETTINGS = {
  intervalHours: 6,
  minDropPercent: 1,
  notifyBackInStock: true,
};
const MAX_HISTORY = 400;
const MAX_ALERTS = 100;
const rupees = n => `₹${Number(n).toLocaleString('en-IN')}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export class PriceTracker {
  constructor(dataDir, getLibrary) {
    this.file = path.join(dataDir, 'prices.json');
    this.settingsFile = path.join(dataDir, 'settings.json');
    this.getLibrary = getLibrary;
    this.entries = {}; // key -> { url, store, title, price, mrp, inStock, image, checkedAt, error, history: [[time, price]] }
    this.alerts = []; // newest first
    this.settings = { ...DEFAULT_SETTINGS };
    this.status = { running: false, done: 0, total: 0, lastRun: null, nextRun: null, lastError: '' };
    this.timer = null;
  }

  async init() {
    try { Object.assign(this, JSON.parse(await fsp.readFile(this.file, 'utf8'))); } catch { /* first run */ }
    try { this.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(await fsp.readFile(this.settingsFile, 'utf8')) }; } catch { /* defaults */ }
    console.log(`  Price alerts go to ntfy topic "${NTFY_TOPIC}" (${NTFY_SERVER}/${NTFY_TOPIC})\n`);
    this.status.running = false;
    this.schedule();
  }

  save() {
    const body = JSON.stringify({ entries: this.entries, alerts: this.alerts, status: { ...this.status, running: false } });
    return fsp.writeFile(this.file + '.tmp', body).then(() => fsp.rename(this.file + '.tmp', this.file)).catch(e => console.error('Could not save prices:', e.message));
  }

  async updateSettings(patch) {
    const next = { ...this.settings };
    if (patch.intervalHours != null) next.intervalHours = Math.min(48, Math.max(1, Number(patch.intervalHours) || 6));
    if (patch.minDropPercent != null) next.minDropPercent = Math.min(90, Math.max(0, Number(patch.minDropPercent) || 0));
    if (typeof patch.notifyBackInStock === 'boolean') next.notifyBackInStock = patch.notifyBackInStock;
    this.settings = next;
    await fsp.writeFile(this.settingsFile, JSON.stringify(next, null, 1));
    this.schedule();
    return next;
  }

  view() { return { entries: this.entries, alerts: this.alerts, status: this.status, settings: { ...this.settings, ntfyTopic: NTFY_TOPIC, ntfyServer: NTFY_SERVER } }; }

  schedule() {
    clearTimeout(this.timer);
    const every = this.settings.intervalHours * 3600e3;
    const last = this.status.lastRun ? Date.parse(this.status.lastRun) : 0;
    const wait = Math.max(60e3, last + every - Date.now()) + Math.round(Math.random() * 10 * 60e3); // jitter up to 10 min
    this.status.nextRun = new Date(Date.now() + wait).toISOString();
    this.timer = setTimeout(() => this.runAll(), wait);
  }

  // Links saved on items, with the item each one belongs to.
  trackedLinks() {
    const lib = this.getLibrary();
    const out = new Map();
    for (const it of Object.values(lib.items)) {
      for (const link of it.links || []) if (link.key && !out.has(link.key)) out.set(link.key, { ...link, item: it });
    }
    return out;
  }

  // Reads one link now. Returns the stored entry; alerts are sent when `notify` is set.
  async check(url, { notify = false, item = null } = {}) {
    const info = await readProduct(url);
    const prev = this.entries[info.key];
    const now = new Date().toISOString();
    const entry = {
      ...(prev || {}), url: info.url, store: info.store, title: info.title || prev?.title || '', image: info.image || prev?.image || '',
      creators: info.creators || prev?.creators || '', format: info.format || prev?.format || '',
      price: info.price, mrp: info.mrp, inStock: info.inStock, checkedAt: now, error: '',
      history: [...(prev?.history || [])],
    };
    const lastPoint = entry.history[entry.history.length - 1];
    if (info.price && (!lastPoint || lastPoint[1] !== info.price || Date.now() - Date.parse(lastPoint[0]) > 24 * 3600e3)) {
      entry.history.push([now, info.price]);
      if (entry.history.length > MAX_HISTORY) entry.history = entry.history.slice(-MAX_HISTORY);
    }
    const prices = entry.history.map(h => h[1]);
    entry.lowest = prices.length ? Math.min(...prices) : null;
    entry.highest = prices.length ? Math.max(...prices) : null;
    this.entries[info.key] = entry;
    if (notify && prev && item) await this.compare(prev, entry, item);
    await this.save();
    return { key: info.key, entry, product: info };
  }

  async compare(prev, entry, item) {
    const { minDropPercent, notifyBackInStock } = this.settings;
    const history = prev.history || [];
    const before = prev.price ?? history[history.length - 1]?.[1] ?? null; // last known price, even if it went out of stock
    const after = entry.price;
    const target = Number(item.targetPrice) || null;
    const base = { itemId: item.id, title: item.title, store: entry.store, url: entry.url, image: entry.image, from: before, to: after };

    if (prev.inStock === false && entry.inStock) {
      if (!notifyBackInStock) return;
      const atTarget = target && after && after <= target;
      return this.alert({ ...base, type: 'stock',
        message: `${item.title} is back in stock on ${entry.store}${after ? ` at ${rupees(after)}` : ''}${atTarget ? `, at or below your ${rupees(target)} target` : ''}.` });
    }
    if (!after || !entry.inStock) return;
    const hitTarget = target && after <= target && (!before || before > target);
    if (before && after < before) {
      const pct = Math.round(((before - after) / before) * 100);
      const lowest = history.length >= 2 && after < (prev.lowest ?? before);
      if (pct >= minDropPercent || hitTarget) {
        const extra = [hitTarget && `at or below your ${rupees(target)} target`, lowest && 'lowest price seen'].filter(Boolean).join(', ');
        return this.alert({ ...base, type: hitTarget ? 'target' : 'drop', pct,
          message: `${item.title}: ${rupees(before)} → ${rupees(after)} (−${pct}%) on ${entry.store}${extra ? `, ${extra}` : ''}.` });
      }
    } else if (hitTarget) {
      return this.alert({ ...base, type: 'target', message: `${item.title} is ${rupees(after)} on ${entry.store}, at or below your ${rupees(target)} target.` });
    }
  }

  async alert(a) {
    const alert = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: new Date().toISOString(), read: false, ...a };
    this.alerts.unshift(alert);
    this.alerts = this.alerts.slice(0, MAX_ALERTS);
    console.log(`Price alert: ${alert.message}`);
    const label = alert.type === 'stock' ? 'Back in stock' : alert.type === 'target' ? 'Target price hit' : 'Price drop';
    const short = alert.title.length > 48 ? `${alert.title.slice(0, 46)}…` : alert.title;
    await this.send(`${label}: ${short}`, alert.message, { url: alert.url, image: alert.image, store: alert.store, type: alert.type });
  }

  // Sends an alert to the ntfy topic above.
  async send(title, message, { url = '', image = '', store = '', type = 'drop' } = {}) {
    const tags = { drop: ['chart_with_downwards_trend'], target: ['dart'], stock: ['package'], test: ['books'] }[type] || ['books'];
    const body = {
      topic: NTFY_TOPIC, title, message, tags,
      priority: type === 'target' ? 5 : type === 'test' ? 3 : 4,
      ...(url ? { click: url, actions: [{ action: 'view', label: `Open on ${store || 'the shop'}`, url, clear: true }] } : {}),
      ...(image ? { attach: image, filename: 'cover.jpg' } : {}),
    };
    try {
      // JSON publishing keeps ₹ signs and non-English titles intact.
      const res = await fetch(process.env.NTFY_URL || NTFY_SERVER, {
        method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
      });
      return [res.ok ? `sent to ntfy topic ${NTFY_TOPIC}` : `ntfy error ${res.status}`];
    } catch (err) { return [`could not reach ntfy (${err.message})`]; }
  }

  async runAll() {
    if (this.status.running) return;
    const links = [...this.trackedLinks().values()];
    this.status = { ...this.status, running: true, done: 0, total: links.length, lastError: '' };
    let blocked = 0;
    for (const link of links) {
      try {
        await this.check(link.url, { notify: true, item: link.item });
        blocked = 0;
      } catch (err) {
        const e = this.entries[link.key] || (this.entries[link.key] = { url: link.url, store: normalizeSafe(link.url).store, history: [] });
        e.error = err.message; e.checkedAt = new Date().toISOString();
        this.status.lastError = err.message;
        if (err instanceof BlockedError && ++blocked >= 2) { console.log('Price check paused: Amazon is blocking requests right now.'); break; }
      }
      this.status.done++;
      await sleep(process.env.PRICE_DELAY_MS ? Number(process.env.PRICE_DELAY_MS) : 8000 + Math.random() * 12000); // spread requests out so shops do not block us
    }
    this.status.running = false;
    this.status.lastRun = new Date().toISOString();
    await this.save();
    this.schedule();
  }

  async markRead() { for (const a of this.alerts) a.read = true; await this.save(); }
}

function normalizeSafe(url) { try { return normalize(url); } catch { return { store: '' }; } }
