import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Cover } from './Spine.jsx';
import { COLUMNS, CATEGORIES, BUY_STATUSES, PRIORITIES, defaultPages, rupees, api, matchPatch, looksLikeLink, cleanShopTitle, liveOffer } from '../util.js';
import { PriceCard } from './Prices.jsx';

const FORMATS = ['Paperback', 'Hardcover', 'Omnibus', 'Compendium', 'Deluxe', 'Digital', 'Kindle'];

function Field({ label, children, wide }) {
  return <label className={`field${wide ? ' wide' : ''}`}><span>{label}</span>{children}</label>;
}

function MatchList({ state, onPick, title }) {
  if (!state) return null;
  if (state === 'loading') return <div className="matches"><p className="muted"><i className="mini-loader" /> Searching Google Books and Open Library…</p></div>;
  if (state.error) return <div className="matches"><p className="muted">{state.error}</p></div>;
  if (!state.length) return <div className="matches"><p className="muted">Nothing found online. Fill the details in yourself below.</p></div>;
  return (
    <div className="matches">
      <p className="matches-head">{title}</p>
      {state.slice(0, 8).map((m, i) => (
        <button key={`${m.sourceId}-${i}`} className="match" onClick={() => onPick(m)}>
          <span className="match-cover">{m.cover ? <img src={m.cover.thumb} alt="" loading="lazy" /> : <i>{m.kind === 'comic' ? 'Comic' : 'Book'}</i>}</span>
          <span className="match-text">
            <b>{m.title}</b>
            <span>{m.creators || 'Unknown author'}</span>
            <small>{[m.year, m.pages && `${m.pages} pages`, m.publisher, m.category].filter(Boolean).join(' · ')}</small>
          </span>
          <span className={`match-src ${m.source === 'Google Books' ? 'gb' : 'ol'}`}>{m.source === 'Google Books' ? 'Google' : 'Open Library'}</span>
        </button>
      ))}
    </div>
  );
}

function num(v) { return v === '' || v == null ? null : Number(v); }

export function DetailPanel({ item, column, isNew, onChange, onMove, onDelete, onClose, onCreate, narrow, notify, cover, online, onCoversChanged, priceEntries = {}, onPricesChanged }) {
  const [draft, setDraft] = useState(item);
  const [targetCol, setTargetCol] = useState(column);
  const [picker, setPicker] = useState(null); // null | 'loading' | [] of candidates
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState(null);
  const [picked, setPicked] = useState(null); // the match chosen while adding
  const searchSeq = useRef(0);
  useEffect(() => { setDraft(item); }, [item]);

  // While adding, search the internet as the title is typed.
  const typed = isNew ? `${draft.title} ${draft.creators}`.trim() : '';
  useEffect(() => {
    if (!isNew || !online || picked || draft.title.trim().length < 3) { if (!picked) setMatches(null); return undefined; }
    const seq = ++searchSeq.current;
    if (looksLikeLink(draft.title)) {
      // A shop link was pasted: read the product page, then search for details with its real title.
      const link = draft.title.trim();
      setMatches('loading');
      api('/api/prices/check', { method: 'POST', body: { url: link } }).then(r => {
        if (seq !== searchSeq.current) return;
        const e = r.entry;
        setDraft(d => ({
          ...d, title: cleanShopTitle(e.title) || d.title, creators: d.creators || e.creators || '',
          price: d.price || e.price || null, links: [...(d.links || []).filter(l => l.key !== r.key), { key: r.key, url: e.url, store: e.store }],
          _shopImage: e.image || d._shopImage,
        }));
        setTargetCol(c => (c === 'unread' ? 'wishlist' : c));
        onPricesChanged?.();
        notify(e.price ? `Read ${e.store}: ${rupees(e.price)}. It will be tracked once you add it.` : `Read the ${e.store} page. No price was showing.`);
      }).catch(err => { if (seq === searchSeq.current) setMatches({ error: err.message }); });
      return undefined;
    }
    const t = setTimeout(async () => {
      setMatches('loading');
      try {
        const { results } = await api(`/api/lookup?${new URLSearchParams({ q: typed })}`);
        if (seq === searchSeq.current) setMatches(results);
      } catch (err) { if (seq === searchSeq.current) setMatches({ error: err.message }); }
    }, 550);
    return () => clearTimeout(t);
  }, [typed, isNew, online, picked]); // eslint-disable-line react-hooks/exhaustive-deps

  const it = isNew ? draft : item;
  const set = (patch) => (isNew ? setDraft(d => ({ ...d, ...patch })) : onChange(patch));
  const col = isNew ? targetCol : column;
  const move = (c) => (isNew ? setTargetCol(c) : onMove(c));
  const pages = defaultPages(it);
  const est = it.price && it.ppMin ? Math.round(it.price / ((Number(it.ppMin) + Number(it.ppMax || it.ppMin)) / 2)) : null;

  async function openPicker() {
    setPicker('loading');
    try {
      const q = new URLSearchParams({ title: it.title, creators: it.creators, kind: it.kind });
      const { results } = await api(`/api/covers/search?${q}`);
      setPicker(results);
    } catch (err) { setPicker(null); notify(err.message); }
  }

  async function useCover(url, fallback) {
    setBusy(true);
    try {
      const status = await api(`/api/covers/${encodeURIComponent(it.id)}`, { method: 'PUT', body: { url, fallback } });
      if (it.cover) set({ cover: '' });
      onCoversChanged(status); setPicker(null); setLink('');
    } catch (err) { notify(err.message); }
    setBusy(false);
  }

  async function removeCover() {
    try {
      const status = await api(`/api/covers/${encodeURIComponent(it.id)}`, { method: 'DELETE' });
      if (it.cover) set({ cover: '' });
      onCoversChanged(status);
    } catch (err) { notify(err.message); }
  }

  function pickForNew(m) {
    const { patch } = matchPatch(draft, m, 'replace', { withPrice: true });
    setDraft(d => ({ ...d, ...patch }));
    setPicked(m); setMatches(null);
  }

  async function lookUpDetails() {
    setMatches('loading');
    try {
      const { results } = await api(`/api/lookup?${new URLSearchParams({ title: it.title, creators: it.creators })}`);
      setMatches(results);
    } catch (err) { setMatches({ error: err.message }); }
  }

  async function pickForExisting(m) {
    const { patch, labels } = matchPatch(it, m, 'fill', { withPrice: col === 'wishlist' });
    if (Object.keys(patch).length) onChange(patch);
    setMatches(null);
    if (!cover && m.cover) await useCover(m.cover.url, m.cover.fallback);
    notify(labels.length || (!cover && m.cover)
      ? `Filled in ${[...labels, ...(!cover && m.cover ? ['cover'] : [])].join(', ')} from ${m.source}.`
      : 'Nothing new to fill in. Edit the fields directly to replace them.');
  }

  const motionProps = narrow
    ? { initial: { y: '100%' }, animate: { y: 0 }, exit: { y: '100%' } }
    : { initial: { x: '100%' }, animate: { x: 0 }, exit: { x: '100%' } };

  return (
    <>
      <motion.div className="scrim" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.aside className={`panel${narrow ? ' sheet' : ''}`} {...motionProps} transition={{ type: 'spring', damping: 30, stiffness: 300 }}
        role="dialog" aria-label={it.title || 'New item'}>
        <div className="panel-top">
          <div className="panel-cover"><Cover item={it} column={col} offer={liveOffer(it, priceEntries)} src={cover || (isNew && (picked?.cover?.thumb || draft._shopImage)) || ''} /></div>
          <div className="panel-heading">
            <div className="seg small">
              {['comic', 'book'].map(k => (
                <button key={k} className={it.kind === k ? 'on' : ''}
                  onClick={() => set({ kind: k, category: CATEGORIES[k].includes(it.category) ? it.category : CATEGORIES[k][0] })}>
                  {k === 'comic' ? 'Comic' : 'Book'}
                </button>
              ))}
            </div>
            <textarea className="title-input" rows={2} placeholder={isNew ? 'Type a title, or paste an Amazon link' : 'Title'} value={it.title} autoFocus={isNew}
              onChange={e => { setPicked(null); set({ title: e.target.value }); }} />
            <input className="creator-input" placeholder={it.kind === 'book' ? 'Author' : 'Writer, artist'} value={it.creators}
              onChange={e => set({ creators: e.target.value })} />
          </div>
          <button className="close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="panel-scroll">
          {isNew && picked && (
            <div className="picked">
              {picked.cover && <img src={picked.cover.thumb} alt="" />}
              <span>Filled in from <b>{picked.source}</b>. Check the details, then add it.</span>
              <button className="ghost-btn" onClick={() => setPicked(null)}>Change</button>
            </div>
          )}
          {isNew && <MatchList state={matches} onPick={pickForNew} title="Tap the right one to fill everything in" />}
          {isNew && !online && <p className="muted">Online lookup needs the Bookshelf server. Fill the details in yourself.</p>}
          <div className="seg status-seg">
            {COLUMNS.map(c => (
              <button key={c.key} className={col === c.key ? `on s-${c.key}` : ''} onClick={() => move(c.key)}>{c.short}</button>
            ))}
          </div>

          {col === 'reading' && (
            <div className="card">
              <div className="row-between">
                <strong>Progress</strong>
                <span className="muted">{it.progress || 0} of {pages} pages · {Math.round(((it.progress || 0) / pages) * 100)}%</span>
              </div>
              <input type="range" min={0} max={pages} value={it.progress || 0} onChange={e => set({ progress: Number(e.target.value) })} />
              {!isNew && <button className="btn" onClick={() => onMove('finished')}>Mark as finished</button>}
            </div>
          )}

          {col === 'finished' && (
            <div className="card">
              <strong>Your rating</strong>
              <div className="stars">
                {[1, 2, 3, 4, 5].map(n => (
                  <button key={n} className={n <= (it.rating || 0) ? 'on' : ''} onClick={() => set({ rating: it.rating === n ? 0 : n })}
                    aria-label={`${n} star${n > 1 ? 's' : ''}`}>★</button>
                ))}
              </div>
            </div>
          )}

          {col === 'wishlist' && (
            <div className="card grid2">
              <Field label="Price (₹)"><input inputMode="numeric" value={it.price ?? ''} onChange={e => set({ price: num(e.target.value) })} /></Field>
              <Field label="Buy status">
                <select value={it.buyStatus} onChange={e => set({ buyStatus: e.target.value })}>
                  <option value="">None</option>{BUY_STATUSES.map(s => <option key={s}>{s}</option>)}
                </select>
              </Field>
              <Field label="₹/page low"><input inputMode="decimal" value={it.ppMin ?? ''} onChange={e => set({ ppMin: num(e.target.value) })} /></Field>
              <Field label="₹/page high"><input inputMode="decimal" value={it.ppMax ?? ''} onChange={e => set({ ppMax: num(e.target.value) })} /></Field>
              <Field label="Where to buy"><input value={it.whereToBuy} onChange={e => set({ whereToBuy: e.target.value })} /></Field>
              <Field label="Priority">
                <select value={it.priority} onChange={e => set({ priority: e.target.value })}>
                  <option value="">None</option>{PRIORITIES.map(s => <option key={s}>{s}</option>)}
                </select>
              </Field>
              {est ? <p className="muted wide">About {est} pages at that rate ({rupees(it.price)}).</p> : null}
              {!isNew && <button className="btn accent wide" onClick={() => onMove('unread')}>I bought it, put it on the shelf</button>}
            </div>
          )}

          {(col === 'wishlist' || (it.links || []).length > 0) && (
            <PriceCard item={it} entries={priceEntries} online={online} isNew={isNew} notify={notify}
              onChange={set} onPricesChanged={() => onPricesChanged?.()} />
          )}

          <div className="card grid2">
            <Field label="Category">
              <input list={`cats-${it.kind}`} value={it.category} onChange={e => set({ category: e.target.value })} />
              <datalist id={`cats-${it.kind}`}>{CATEGORIES[it.kind].map(c => <option key={c} value={c} />)}</datalist>
            </Field>
            <Field label="Publisher"><input value={it.publisher} onChange={e => set({ publisher: e.target.value })} /></Field>
            <Field label="Format">
              <select value={it.format} onChange={e => set({ format: e.target.value })}>
                <option value="">Not set</option>{FORMATS.map(f => <option key={f}>{f}</option>)}
              </select>
            </Field>
            <Field label="Pages"><input inputMode="numeric" value={it.pages ?? ''} placeholder={String(pages)}
              onChange={e => set({ pages: num(e.target.value) })} /></Field>
            <Field label="Year"><input inputMode="numeric" value={it.year || ''} onChange={e => set({ year: e.target.value })} /></Field>
            <Field label="ISBN"><input value={it.isbn || ''} onChange={e => set({ isbn: e.target.value })} /></Field>
            <Field label="About" wide><textarea className="about" rows={4} value={it.description || ''} placeholder="Description"
              onChange={e => set({ description: e.target.value })} /></Field>
            <Field label="Notes" wide><textarea rows={3} value={it.notes} onChange={e => set({ notes: e.target.value })} /></Field>
          </div>

          {!isNew && online && (
            <div className="card">
              <div className="row-between">
                <strong>Details from the internet</strong>
                {matches && matches !== 'loading' && <button className="ghost-btn" onClick={() => setMatches(null)}>Hide</button>}
              </div>
              {!matches && <button className="btn" onClick={lookUpDetails}>Look up details</button>}
              <MatchList state={matches} onPick={pickForExisting} title="Pick the right edition. Only empty fields are filled." />
            </div>
          )}

          <div className="card">
            <div className="row-between">
              <strong>Cover</strong>
              {!isNew && online && cover && <button className="ghost-btn" onClick={removeCover}>Remove cover</button>}
            </div>
            {isNew ? (
              <p className="muted">{picked?.cover ? 'The cover from the match you picked will be used.' : 'A cover is looked up automatically once you add it.'}</p>
            ) : !online ? (
              <p className="muted">Covers need the Bookshelf server. Open the app from your tablet's address.</p>
            ) : (
              <>
                <button className="btn" onClick={openPicker} disabled={picker === 'loading'}>
                  {picker === 'loading' ? 'Searching Google Books and Open Library…' : cover ? 'Choose a different cover' : 'Find a cover'}
                </button>
                {Array.isArray(picker) && (
                  picker.length ? (
                    <div className="picker">
                      {picker.map(c => (
                        <button key={c.url} className="pick" disabled={busy} onClick={() => useCover(c.url, c.fallback)} title={`${c.title} · ${c.author}`}>
                          <img src={c.thumb} alt="" loading="lazy" />
                          <span>{c.title}</span>
                          <small>{[c.source, c.year].filter(Boolean).join(' · ')}</small>
                        </button>
                      ))}
                    </div>
                  ) : <p className="muted">No covers found. Paste an image link below instead.</p>
                )}
                <div className="inline">
                  <input value={link} placeholder="Or paste an image link (https://…)" onChange={e => setLink(e.target.value)} />
                  <button className="btn" disabled={busy || !/^https?:\/\//.test(link)} onClick={() => useCover(link)}>Use</button>
                </div>
              </>
            )}
          </div>
        </div>

        <footer className="panel-foot">
          {isNew ? (
            <>
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn accent" disabled={!draft.title.trim()} onClick={() => onCreate(draft, targetCol, picked)}>
                {{ reading: 'Add to reading', unread: 'Add to shelf', finished: 'Add to finished', wishlist: 'Add to wishlist' }[targetCol]}
              </button>
            </>
          ) : (
            <>
              <button className="btn danger" onClick={onDelete}>Remove</button>
              <button className="btn accent" onClick={onClose}>Done</button>
            </>
          )}
        </footer>
      </motion.aside>
    </>
  );
}
