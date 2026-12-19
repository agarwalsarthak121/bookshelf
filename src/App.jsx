import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, KeyboardSensor, useSensor, useSensors,
  pointerWithin, rectIntersection, closestCenter, MeasuringStrategy,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { AnimatePresence, motion } from 'framer-motion';
import { useLibrary } from './useLibrary.js';
import { Shelf } from './components/Shelf.jsx';
import { Spine, Cover } from './components/Spine.jsx';
import { DetailPanel } from './components/DetailPanel.jsx';
import { AlertsBell, PriceSettings } from './components/Prices.jsx';
import { COLUMNS, CATEGORIES, matches, rupees, defaultPages, blankItem, newId, toCSV, download, coverSrc, api, matchPatch, needsDetails, effectivePrice } from './util.js';

const COL_KEYS = COLUMNS.map(c => c.key);
const LABEL = Object.fromEntries(COLUMNS.map(c => [c.key, c.short]));

function usePref(key, initial) {
  const [v, setV] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) ?? initial; } catch { return initial; } });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* ignore */ } }, [key, v]);
  return [v, setV];
}

function useNarrow() {
  const q = '(max-width: 760px)';
  const [n, setN] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q); const h = () => setN(m.matches);
    m.addEventListener('change', h); return () => m.removeEventListener('change', h);
  }, []);
  return n;
}

export default function App() {
  const [toasts, setToasts] = useState([]);
  const notify = useCallback((text, action) => {
    const id = Math.random().toString(36).slice(2);
    setToasts(t => [...t.slice(-2), { id, text, action }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), action ? 6000 : 3200);
  }, []);
  const { lib, sync, update, pause, replaceAll, seed } = useLibrary({ onNotice: notify });

  const [kind, setKind] = usePref('bookshelf.kind', 'all');
  const [view, setView] = usePref('bookshelf.view', 'covers');
  const [coverState, setCoverState] = useState({ covers: {}, running: false, done: 0, total: 0 });
  const online = sync !== 'offline' && sync !== 'loading';
  const [collapsed, setCollapsed] = usePref('bookshelf.collapsed', {});
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [openId, setOpenId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const originCol = useRef(null);
  const lastOver = useRef(null);
  const fileInput = useRef(null);
  const narrow = useNarrow();

  useEffect(() => { setCategory(''); }, [kind]);

  // Cover files are fetched by the server; keep the list fresh, faster while a lookup is running.
  useEffect(() => {
    if (!online) return undefined;
    let stop = false; let timer;
    const tick = async () => {
      try { const st = await api('/api/covers'); if (!stop) setCoverState(st); timer = setTimeout(tick, st.running ? 2500 : 15000); }
      catch { timer = setTimeout(tick, 15000); }
    };
    tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [online]);
  const covers = coverState.covers;

  const [priceState, setPriceState] = useState({ entries: {}, alerts: [], status: {} });
  const [showPriceSettings, setShowPriceSettings] = useState(false);
  const [ntfyHintDone, setNtfyHintDone] = usePref('bookshelf.ntfyHintDone', false);
  const priceRunning = useRef(false);
  priceRunning.current = !!priceState.status?.running;
  const refreshPrices = useCallback(async () => {
    try { setPriceState(await api('/api/prices')); } catch { /* server not reachable */ }
  }, []);
  useEffect(() => {
    if (!online) return undefined;
    let timer; let stop = false;
    const tick = async () => {
      await refreshPrices();
      if (!stop) timer = setTimeout(tick, priceRunning.current ? 4000 : 20000);
    };
    tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [online, refreshPrices]);
  const prices = priceState.entries;
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') { setOpenId(null); setDraft(null); setMenu(false); } };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);

  const filter = useMemo(() => ({ kind, query: query.trim(), category }), [kind, query, category]);

  const visible = useMemo(() => {
    if (!lib) return {};
    const out = {};
    for (const k of COL_KEYS) out[k] = lib.columns[k].map(id => lib.items[id]).filter(it => it && matches(it, filter));
    return out;
  }, [lib, filter]);

  const visibleIds = useMemo(() => Object.fromEntries(COL_KEYS.map(k => [k, (visible[k] || []).map(i => i.id)])), [visible]);

  const stats = useMemo(() => {
    if (!lib) return null;
    const of = k => lib.columns[k].map(id => lib.items[id]).filter(it => it && (kind === 'all' || it.kind === kind));
    const wish = of('wishlist');
    const ready = wish.filter(i => i.buyStatus === 'Ready to buy');
    return {
      reading: of('reading').length, unread: of('unread').length, finished: of('finished').length, wishlist: wish.length,
      readyCount: ready.length, readyTotal: ready.reduce((s, i) => s + effectivePrice(i, prices), 0),
      owned: of('reading').length + of('unread').length + of('finished').length,
    };
  }, [lib, kind, prices]);

  const categories = useMemo(() => {
    if (!lib) return [];
    const set = new Set(kind === 'all' ? [] : CATEGORIES[kind]);
    for (const it of Object.values(lib.items)) if ((kind === 'all' || it.kind === kind) && it.category) set.add(it.category);
    return [...set];
  }, [lib, kind]);

  const findCol = useCallback((id) => {
    if (!lib || id == null) return null;
    if (COL_KEYS.includes(id)) return id;
    return COL_KEYS.find(k => lib.columns[k].includes(id)) || null;
  }, [lib]);

  // Moving an item between shelves also updates what that shelf implies.
  const applyArrival = useCallback((l, id, from, to) => {
    const it = l.items[id];
    if (to === 'finished') { it.progress = defaultPages(it); it.finishedAt = new Date().toISOString().slice(0, 10); }
    if (to === 'reading' && from !== 'reading') it.startedAt = new Date().toISOString().slice(0, 10);
    if (from === 'finished' && to !== 'finished') it.progress = to === 'reading' ? it.progress : 0;
    if (from === 'wishlist' && to !== 'wishlist') { it.boughtAt = new Date().toISOString().slice(0, 10); it.buyStatus = ''; }
    return l;
  }, []);

  const arrivalMessage = (title, from, to) => {
    if (from === 'wishlist') return `Bought "${title}". It's on your shelf now.`;
    if (to === 'finished') return `Finished "${title}". Tap it to rate it.`;
    if (to === 'reading') return `Started reading "${title}".`;
    if (to === 'wishlist') return `Moved "${title}" to the wishlist.`;
    return `Moved "${title}" to ${LABEL[to].toLowerCase()}.`;
  };

  const moveTo = useCallback((id, to, { index } = {}) => {
    const from = findCol(id);
    if (!from) return;
    update(l => {
      l.columns[from] = l.columns[from].filter(x => x !== id);
      const arr = l.columns[to];
      arr.splice(index ?? (to === 'reading' || to === 'unread' ? 0 : arr.length), 0, id);
      return from === to ? l : applyArrival(l, id, from, to);
    });
    if (from !== to) notify(arrivalMessage(lib.items[id].title, from, to));
  }, [findCol, update, applyArrival, notify, lib]);

  // ---- Drag and drop ----
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Press and hold briefly on touch screens, so a normal swipe still scrolls the page.
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const collision = useCallback((args) => {
    const hits = pointerWithin(args);
    const pool = hits.length ? hits : rectIntersection(args);
    const itemHit = pool.find(h => !COL_KEYS.includes(h.id) && h.id !== args.active.id);
    if (itemHit) { lastOver.current = itemHit.id; return [itemHit]; }
    const colHit = pool.find(h => COL_KEYS.includes(h.id));
    if (colHit) {
      const ids = visibleIds[colHit.id] || [];
      if (ids.length && !collapsed[colHit.id]) {
        const inner = closestCenter({ ...args, droppableContainers: args.droppableContainers.filter(c => ids.includes(c.id)) });
        if (inner.length) { lastOver.current = inner[0].id; return [inner[0]]; }
      }
      lastOver.current = colHit.id; return [colHit];
    }
    return lastOver.current ? [{ id: lastOver.current }] : [];
  }, [visibleIds, collapsed]);

  const onDragStart = ({ active }) => {
    setActiveId(active.id);
    originCol.current = findCol(active.id);
    pause(true);
    navigator.vibrate?.(12);
  };

  const onDragOver = ({ active, over }) => {
    if (!over) return;
    const from = findCol(active.id); const to = findCol(over.id);
    if (!from || !to || from === to) return;
    update(l => {
      l.columns[from] = l.columns[from].filter(x => x !== active.id);
      const arr = l.columns[to];
      const overIdx = COL_KEYS.includes(over.id) ? arr.length : arr.indexOf(over.id);
      const after = active.rect.current.translated && over.rect &&
        active.rect.current.translated.left > over.rect.left + over.rect.width / 2;
      arr.splice(overIdx < 0 ? arr.length : overIdx + (after && !COL_KEYS.includes(over.id) ? 1 : 0), 0, active.id);
      return l;
    }, { persist: false });
  };

  const finishDrag = ({ active, over }) => {
    const origin = originCol.current;
    const col = findCol(active.id);
    setActiveId(null);
    update(l => {
      if (over && col && !COL_KEYS.includes(over.id) && over.id !== active.id && l.columns[col].includes(over.id)) {
        const arr = l.columns[col];
        l.columns[col] = arrayMove(arr, arr.indexOf(active.id), arr.indexOf(over.id));
      }
      return origin && col && origin !== col ? applyArrival(l, active.id, origin, col) : l;
    });
    pause(false);
    if (origin && col && origin !== col) notify(arrivalMessage(lib.items[active.id].title, origin, col));
  };

  // ---- Item actions ----
  const patchItem = useCallback((id, patch) => update(l => { Object.assign(l.items[id], patch); return l; }), [update]);

  const removeItem = (id) => {
    const col = findCol(id); const index = lib.columns[col].indexOf(id); const saved = lib.items[id];
    setOpenId(null);
    update(l => { l.columns[col] = l.columns[col].filter(x => x !== id); delete l.items[id]; return l; });
    notify(`Removed "${saved.title}".`, {
      label: 'Undo', run: () => update(l => { l.items[id] = saved; l.columns[col].splice(index, 0, id); return l; }),
    });
  };

  // Best online match for an item, if it is a confident one.
  const bestMatch = async (it) => {
    const { results } = await api(`/api/lookup?${new URLSearchParams({ title: it.title, creators: it.creators })}`);
    const top = results[0];
    return top && top.score >= 0.75 ? top : null;
  };

  const createItem = async (item, col, picked) => {
    const id = newId(item.kind, item.title);
    const title = item.title.trim();
    const { _shopImage, ...clean } = item;
    update(l => { l.items[id] = { ...clean, id, title }; l.columns[col].unshift(id); return l; });
    setDraft(null);
    notify(`Added "${title}" to ${LABEL[col].toLowerCase()}.`);
    if (!online) return;
    try {
      const coverPick = picked?.cover || (_shopImage ? { url: _shopImage } : null);
      if (coverPick) setCoverState(await api(`/api/covers/${encodeURIComponent(id)}`, { method: 'PUT', body: { url: coverPick.url, fallback: coverPick.fallback } }));
      if (item.links?.length) refreshPrices();
      if (!picked) {
        // Nothing was picked: fill whatever we can from the closest confident match.
        const m = await bestMatch({ title, creators: item.creators });
        if (m) {
          const { patch, labels } = matchPatch(item, m, 'fill', { withPrice: col === 'wishlist' });
          if (labels.length) { patchItem(id, patch); notify(`Filled in ${labels.join(', ')} for "${title}" from ${m.source}.`); }
        }
      }
    } catch { /* offline lookups are optional */ }
  };

  const [enrich, setEnrich] = useState(null);
  const fillAllDetails = async () => {
    setMenu(false);
    if (!online) return notify('Looking things up needs the Bookshelf server.');
    const todo = Object.values(lib.items).filter(it => needsDetails(it) && (kind === 'all' || it.kind === kind));
    if (!todo.length) return notify('Everything already has its details filled in.');
    let filled = 0;
    setEnrich({ done: 0, total: todo.length });
    for (let i = 0; i < todo.length; i++) {
      try {
        const m = await bestMatch(todo[i]);
        if (m) {
          const { patch, labels } = matchPatch(todo[i], m, 'fill', { withPrice: lib.columns.wishlist.includes(todo[i].id) });
          if (labels.length) { patchItem(todo[i].id, patch); filled++; }
        }
      } catch (err) { if (i === 0) { setEnrich(null); return notify(err.message); } }
      setEnrich({ done: i + 1, total: todo.length });
      await new Promise(r => setTimeout(r, 300));
    }
    setEnrich(null);
    notify(`Filled in details for ${filled} of ${todo.length} items. Anything left had no confident match.`);
  };

  const sortShelf = (key, by) => {
    update(l => {
      const val = (it) => (by === 'pages' ? -defaultPages(it) : by === 'price' ? -(Number(it.price) || 0) : String(it[by] || '').toLowerCase());
      l.columns[key] = [...l.columns[key]].sort((a, b) => {
        const x = val(l.items[a]); const y = val(l.items[b]);
        return x < y ? -1 : x > y ? 1 : 0;
      });
      return l;
    });
  };

  const jumpTo = (key) => {
    if (collapsed[key]) setCollapsed(s => ({ ...s, [key]: false }));
    requestAnimationFrame(() => document.getElementById(`shelf-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const fetchCovers = async () => {
    setMenu(false);
    if (!online) return notify('Covers need the Bookshelf server. Open the app from your tablet\'s address.');
    try {
      const st = await api('/api/covers/fill', { method: 'POST', body: { retry: true } });
      setCoverState(st);
      notify(st.running ? `Looking up ${st.total} missing covers…` : 'Every item already has a cover.');
      setView('covers');
    } catch (err) { notify(err.message); }
  };

  const importFile = async (e) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data.items || !data.columns) throw new Error('bad');
      setConfirm({
        title: 'Replace your library?', body: `This replaces everything with the ${Object.keys(data.items).length} items in ${file.name}.`,
        ok: 'Replace', run: () => { replaceAll(data); notify('Library imported.'); },
      });
    } catch { notify('That file is not a Bookshelf export.'); }
  };

  if (!lib) return <div className="loading"><div className="loader" /> Opening your shelves…</div>;

  const openItem = openId ? lib.items[openId] : null;
  const activeItem = activeId ? lib.items[activeId] : null;

  return (
    <div className={`app view-${view}`}>
      <header className="topbar">
        <div className="brand">
          <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden>
            <rect x="4" y="6" width="5" height="20" rx="1" fill="#d9b36c" /><rect x="10" y="9" width="4" height="17" rx="1" fill="#a44a24" />
            <rect x="15" y="5" width="6" height="21" rx="1" fill="#2f6b6a" /><rect x="22" y="8" width="5" height="18" rx="1" transform="rotate(8 24 17)" fill="#e8dcc2" />
            <rect x="2" y="26" width="28" height="3" rx="1" fill="#6b4220" />
          </svg>
          <span>Bookshelf</span>
        </div>
        <div className="mobile-only spacer" />
        <div className="seg" role="tablist">
          {[['all', 'All'], ['comic', 'Comics'], ['book', 'Books']].map(([k, l]) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{l}</button>
          ))}
        </div>
        <div className="search">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          <input placeholder="Search title, creator, publisher" value={query} onChange={e => setQuery(e.target.value)} />
          {query && <button onClick={() => setQuery('')} aria-label="Clear search">×</button>}
        </div>
        <div className="seg view-toggle">
          <button className={view === 'spines' ? 'on' : ''} onClick={() => setView('spines')}>Spines</button>
          <button className={view === 'covers' ? 'on' : ''} onClick={() => setView('covers')}>Covers</button>
        </div>
        <button className="btn accent add-btn" onClick={() => { setOpenId(null); setDraft({ item: blankItem(kind === 'book' ? 'book' : 'comic'), col: 'unread' }); }}>+ Add</button>
        <div className="top-actions">
        {online && <AlertsBell alerts={priceState.alerts || []} onOpenItem={id => { if (lib.items[id]) { setDraft(null); setOpenId(id); } }}
          onRead={async () => { try { setPriceState(await api('/api/prices/read', { method: 'POST' })); } catch { /* ignore */ } }} />}
        <div className="menu-wrap">
          <button className="icon-btn" onClick={() => setMenu(m => !m)} aria-label="More">⋯</button>
          {menu && <div className="pop-scrim" onClick={() => setMenu(false)} />}
          <AnimatePresence>
            {menu && (
              <motion.div className="popover right" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}>
                <button onClick={() => { setMenu(false); setShowPriceSettings(true); }}>Price alerts…</button>
                <button onClick={fillAllDetails} disabled={!!enrich}>Fill in missing details from the internet</button>
                <button onClick={fetchCovers}>Look up missing covers again</button>
                <button onClick={() => { download(`bookshelf-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(lib, null, 1)); setMenu(false); }}>Export backup (JSON)</button>
                <button onClick={() => { download('bookshelf.csv', toCSV(lib), 'text/csv'); setMenu(false); }}>Export spreadsheet (CSV)</button>
                <button onClick={() => { fileInput.current.click(); setMenu(false); }}>Import backup…</button>
                <button className="danger" onClick={() => {
                  setMenu(false);
                  setConfirm({ title: 'Reset to the starter collection?', body: 'Everything you changed will be replaced with the original list from your Google Sheet.', ok: 'Reset', run: () => replaceAll(structuredClone(seed)) });
                }}>Reset to starter collection</button>
              </motion.div>
            )}
          </AnimatePresence>
          <input ref={fileInput} type="file" accept="application/json" hidden onChange={importFile} />
        </div>
        </div>
      </header>

      <div className="stats">
        <div className="tiles">
          {[['reading', 'Reading', stats.reading], ['unread', 'To read', stats.unread], ['finished', 'Finished', stats.finished], ['wishlist', 'Wanted', stats.wishlist]].map(([k, label, n]) => (
            <button key={k} className={`tile s-${k}`} onClick={() => jumpTo(k)}>
              <b>{n}</b><span>{label}</span>
            </button>
          ))}
        </div>
        <div className="meta">
          <span><b>{stats.owned}</b> owned</span>
          {stats.readyCount ? <span><b className="money">{rupees(stats.readyTotal)}</b> for {stats.readyCount} ready to buy</span> : null}
          {priceState.status?.running && <span className="covers-stat"><i className="mini-loader" />Prices {priceState.status.done}/{priceState.status.total}</span>}
          {enrich && <span className="covers-stat"><i className="mini-loader" />Details {enrich.done}/{enrich.total}</span>}
          {coverState.running && <span className="covers-stat"><i className="mini-loader" />Covers {coverState.done}/{coverState.total}</span>}
          <span className={`sync sync-${sync}`} title={sync === 'offline' ? 'Saved on this device only. Will sync when the server is reachable.' : ''}>
            <i />{sync === 'synced' ? 'Saved' : sync === 'saving' ? 'Saving…' : sync === 'offline' ? 'Offline' : '…'}
          </span>
        </div>
      </div>

      {online && !ntfyHintDone && priceState.settings?.ntfyTopic && (
        <div className="hint">
          <span>Get price-drop alerts on your phone with the free <b>ntfy</b> app.</span>
          <button className="btn small accent" onClick={() => { setShowPriceSettings(true); setNtfyHintDone(true); }}>Set up</button>
          <button className="btn small ghost" aria-label="Dismiss" onClick={() => setNtfyHintDone(true)}>×</button>
        </div>
      )}

      {categories.length > 1 && (
        <div className="chips">
          <button className={!category ? 'on' : ''} onClick={() => setCategory('')}>Everything</button>
          {categories.map(c => <button key={c} className={category === c ? 'on' : ''} onClick={() => setCategory(category === c ? '' : c)}>{c}</button>)}
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={finishDrag}
        onDragCancel={finishDrag}
      >
        <main className="cases">
          {COLUMNS.map(c => (
            <Shelf
              key={c.key}
              column={c}
              items={visible[c.key]}
              view={view}
              onOpen={id => { setDraft(null); setOpenId(id); }}
              onSort={sortShelf}
              collapsed={!!collapsed[c.key]}
              onToggle={() => setCollapsed(s => ({ ...s, [c.key]: !s[c.key] }))}
              dragging={!!activeId}
              covers={covers}
              prices={prices}
              footnote={c.key === 'reading' && visible.reading.length ? 'Tap a book to update your page' : ''}
            />
          ))}
        </main>
        <DragOverlay dropAnimation={{ duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }}>
          {activeItem ? (
            <div className="overlay-item">
              {view === 'covers'
                ? <Cover item={activeItem} column={findCol(activeItem.id)} src={coverSrc(activeItem, covers)} lifted />
                : <Spine item={activeItem} column={findCol(activeItem.id)} lifted />}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      <AnimatePresence>
        {openItem && (
          <DetailPanel
            key={openItem.id}
            item={openItem}
            column={findCol(openItem.id)}
            narrow={narrow}
            notify={notify}
            cover={coverSrc(openItem, covers)}
            online={online}
            onCoversChanged={setCoverState}
            priceEntries={prices}
            onPricesChanged={refreshPrices}
            onClose={() => setOpenId(null)}
            onChange={patch => patchItem(openItem.id, patch)}
            onMove={to => moveTo(openItem.id, to)}
            onDelete={() => setConfirm({ title: `Remove "${openItem.title}"?`, body: 'You can undo this for a few seconds afterwards.', ok: 'Remove', run: () => removeItem(openItem.id) })}
          />
        )}
        {draft && (
          <DetailPanel
            key="new"
            isNew
            item={draft.item}
            column={draft.col}
            narrow={narrow}
            notify={notify}
            cover=""
            online={online}
            onCoversChanged={setCoverState}
            priceEntries={prices}
            onPricesChanged={refreshPrices}
            onClose={() => setDraft(null)}
            onCreate={createItem}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showPriceSettings && (
          <PriceSettings onClose={() => setShowPriceSettings(false)} status={priceState.status || {}} notify={notify}
            onRun={async () => { try { setPriceState(await api('/api/prices/run', { method: 'POST' })); notify('Checking every tracked link. This takes a few minutes.'); } catch (err) { notify(err.message); } }} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {confirm && (
          <motion.div className="modal-wrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setConfirm(null)}>
            <motion.div className="modal" initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }} onClick={e => e.stopPropagation()}>
              <h3>{confirm.title}</h3>
              <p>{confirm.body}</p>
              <div className="row-end">
                <button className="btn" onClick={() => setConfirm(null)}>Cancel</button>
                <button className="btn danger solid" onClick={() => { confirm.run(); setConfirm(null); }}>{confirm.ok}</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <button className="fab" aria-label="Add a comic or book"
        onClick={() => { setOpenId(null); setDraft({ item: blankItem(kind === 'book' ? 'book' : 'comic'), col: 'unread' }); }}>
        <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>
      </button>

      <div className="toasts">
        <AnimatePresence>
          {toasts.map(t => (
            <motion.div key={t.id} className="toast" layout initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}>
              <span>{t.text}</span>
              {t.action && <button onClick={() => { t.action.run(); setToasts(x => x.filter(y => y.id !== t.id)); }}>{t.action.label}</button>}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
