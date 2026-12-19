import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api, ago, rupees } from '../util.js';

export function Sparkline({ history = [], width = 110, height = 30 }) {
  const pts = history.map(h => h[1]);
  if (pts.length < 2) return null;
  const min = Math.min(...pts); const max = Math.max(...pts); const span = max - min || 1;
  const xy = pts.map((p, i) => [(i / (pts.length - 1)) * (width - 4) + 2, height - 3 - ((p - min) / span) * (height - 6)]);
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const last = xy[xy.length - 1];
  const down = pts[pts.length - 1] <= pts[0];
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-label="Price history">
      <path d={d} fill="none" stroke={down ? 'var(--finished)' : 'var(--wishlist)'} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r="2.6" fill={down ? 'var(--finished)' : 'var(--wishlist)'} />
    </svg>
  );
}

// Shop links for one item, with live prices, history and a target price.
export function PriceCard({ item, entries, online, onChange, onPricesChanged, notify, isNew }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState('');
  const links = item.links || [];

  async function addLink() {
    setBusy('add');
    try {
      const r = await api('/api/prices/check', { method: 'POST', body: { url, itemId: isNew ? undefined : item.id } });
      if (links.some(l => l.key === r.key)) notify('That link is already on this item.');
      else {
        const patch = { links: [...links, { key: r.key, url: r.entry.url, store: r.entry.store }] };
        if (!item.price && r.entry.price) patch.price = r.entry.price;
        onChange(patch);
        notify(r.entry.price ? `Tracking ${r.entry.store}: ${rupees(r.entry.price)} now.` : `Added the ${r.entry.store} link, but no price was showing on the page.`);
      }
      onPricesChanged(); setUrl('');
    } catch (err) { notify(err.message); }
    setBusy('');
  }

  async function recheck(link) {
    setBusy(link.key);
    try { await api('/api/prices/check', { method: 'POST', body: { url: link.url, itemId: isNew ? undefined : item.id } }); onPricesChanged(); }
    catch (err) { notify(err.message); }
    setBusy('');
  }

  return (
    <div className="card prices">
      <div className="row-between"><strong>Prices</strong>{links.length > 0 && <span className="muted">Checked every few hours</span>}</div>
      {links.map(link => {
        const e = entries[link.key] || {};
        const off = e.mrp && e.price ? Math.round(((e.mrp - e.price) / e.mrp) * 100) : 0;
        return (
          <div className="offer" key={link.key}>
            <div className="offer-main">
              <span className="offer-store">{link.store || e.store}</span>
              {e.price ? (
                <span className="offer-price">{rupees(e.price)}{e.mrp && <s>{rupees(e.mrp)}</s>}{off > 0 && <em>{off}% off</em>}</span>
              ) : <span className="offer-price none">{e.checkedAt ? 'No price shown' : 'Checking…'}</span>}
              <span className={`offer-stock ${e.inStock === false ? 'out' : ''}`}>
                {e.error ? `Last check failed: ${e.error}` : e.inStock === false ? 'Out of stock' : e.price ? 'In stock' : ''}
              </span>
              <span className="muted small">
                {e.lowest && e.history?.length > 1 ? `Lowest ${rupees(e.lowest)} · ` : ''}checked {ago(e.checkedAt)}
              </span>
            </div>
            <Sparkline history={e.history} />
            <div className="offer-actions">
              <a className="btn small" href={link.url} target="_blank" rel="noreferrer">Open</a>
              {online && <button className="btn small" disabled={busy === link.key} onClick={() => recheck(link)}>{busy === link.key ? '…' : 'Check'}</button>}
              <button className="btn small ghost" aria-label="Remove link" onClick={() => onChange({ links: links.filter(l => l.key !== link.key) })}>×</button>
            </div>
          </div>
        );
      })}
      {online ? (
        <div className="inline">
          <input value={url} placeholder="Paste an Amazon (or other shop) link" onChange={e => setUrl(e.target.value)} inputMode="url" />
          <button className="btn" disabled={busy === 'add' || url.trim().length < 8} onClick={addLink}>{busy === 'add' ? 'Reading…' : 'Track'}</button>
        </div>
      ) : <p className="muted">Price tracking needs the Bookshelf server.</p>}
      <label className="field">
        <span>Alert me at or below (₹)</span>
        <input inputMode="numeric" value={item.targetPrice ?? ''} placeholder="Any drop"
          onChange={e => onChange({ targetPrice: e.target.value === '' ? null : Number(e.target.value.replace(/[^\d]/g, '')) || null })} />
      </label>
    </div>
  );
}

export function AlertsBell({ alerts, onOpenItem, onRead }) {
  const [open, setOpen] = useState(false);
  const unread = alerts.filter(a => !a.read).length;
  return (
    <div className="menu-wrap bell-wrap">
      <button className="icon-btn bell" aria-label={`Price alerts${unread ? `, ${unread} new` : ''}`}
        onClick={() => { setOpen(o => !o); if (unread) onRead(); }}>
        <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
        {unread > 0 && <span className="badge">{unread}</span>}
      </button>
      <AnimatePresence>
        {open && <div className="pop-scrim" onClick={() => setOpen(false)} />}
        {open && (
          <motion.div className="popover right alerts-pop" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}>
            <p className="pop-head">Price alerts</p>
            {alerts.length === 0 && <p className="muted pad">No alerts yet. Add a shop link to an item and drops will show up here.</p>}
            {alerts.slice(0, 30).map(a => (
              <button key={a.id} className={`alert-row t-${a.type}`} onClick={() => { setOpen(false); onOpenItem(a.itemId); }}>
                <span>{a.message}</span><small>{ago(a.at)}</small>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function PriceSettings({ onClose, status, notify, onRun }) {
  const [s, setS] = useState(null);
  const [testing, setTesting] = useState(false);
  useEffect(() => { api('/api/settings').then(setS).catch(err => notify(err.message)); }, [notify]);
  if (!s) return null;
  const save = async (patch) => { setS({ ...s, ...patch }); try { setS(await api('/api/settings', { method: 'PUT', body: patch })); } catch (err) { notify(err.message); } };
  const makeTopic = () => save({ ntfyTopic: `bookshelf-${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 8)}` });
  const test = async () => {
    setTesting(true);
    try { const { results } = await api('/api/notify/test', { method: 'POST' }); notify(results.length ? `Sent: ${results.join(', ')}.` : 'Turn on phone or tablet alerts first.'); }
    catch (err) { notify(err.message); }
    setTesting(false);
  };
  return (
    <motion.div className="modal-wrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.div className="modal settings" initial={{ scale: 0.96 }} animate={{ scale: 1 }} exit={{ scale: 0.96 }} onClick={e => e.stopPropagation()}>
        <h3>Price alerts</h3>
        <section>
          <h4>On your phone</h4>
          <p className="muted">Install the free <b>ntfy</b> app (Play Store or F-Droid), tap <b>+</b>, and subscribe to this topic name. Anyone who knows the name can read your alerts, so keep it random.</p>
          <div className="inline">
            <input value={s.ntfyTopic} placeholder="Topic name" onChange={e => setS({ ...s, ntfyTopic: e.target.value })} onBlur={e => save({ ntfyTopic: e.target.value })} />
            <button className="btn" onClick={makeTopic}>{s.ntfyTopic ? 'New name' : 'Make one'}</button>
          </div>
        </section>
        <section>
          <label className="switch-row">
            <span><h4>On this tablet</h4><span className="muted">Android notification from Termux. Needs the Termux:API app and <code>pkg install termux-api</code>.</span></span>
            <input type="checkbox" checked={s.tabletNotifications} onChange={e => save({ tabletNotifications: e.target.checked })} />
          </label>
        </section>
        <section className="grid2">
          <label className="field"><span>Check prices every</span>
            <select value={s.intervalHours} onChange={e => save({ intervalHours: Number(e.target.value) })}>
              {[3, 6, 12, 24].map(h => <option key={h} value={h}>{h} hours</option>)}
            </select>
          </label>
          <label className="field"><span>Alert on drops of at least</span>
            <select value={s.minDropPercent} onChange={e => save({ minDropPercent: Number(e.target.value) })}>
              {[0, 1, 5, 10, 20].map(p => <option key={p} value={p}>{p ? `${p}%` : 'Any amount'}</option>)}
            </select>
          </label>
        </section>
        <label className="switch-row">
          <span>Tell me when something comes back in stock</span>
          <input type="checkbox" checked={s.notifyBackInStock} onChange={e => save({ notifyBackInStock: e.target.checked })} />
        </label>
        <p className="muted small">
          {status.running ? `Checking now: ${status.done} of ${status.total}.` : `Last checked ${ago(status.lastRun)}. Next check ${status.nextRun ? new Date(status.nextRun).toLocaleString('en-IN', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' }) : 'soon'}.`}
          {status.lastError ? ` Last problem: ${status.lastError}` : ''}
        </p>
        <div className="row-end wrap">
          <button className="btn" onClick={test} disabled={testing}>{testing ? 'Sending…' : 'Send a test alert'}</button>
          <button className="btn" onClick={onRun} disabled={status.running}>Check all prices now</button>
          <button className="btn accent" onClick={onClose}>Done</button>
        </div>
      </motion.div>
    </motion.div>
  );
}
