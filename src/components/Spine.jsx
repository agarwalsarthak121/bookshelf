import { memo } from 'react';
import { paletteFor, spineSize, publisherMark, shortCreators, rupees, defaultPages } from '../util.js';

// A single book or comic seen edge-on, as it would stand on a shelf.
export const Spine = memo(function Spine({ item, column, lifted, offer }) {
  const { bg, accent, fg } = paletteFor(item);
  const { width, height } = spineSize(item);
  const pages = defaultPages(item);
  const pct = column === 'reading' && pages ? Math.min(100, Math.round(((item.progress || 0) / pages) * 100)) : 0;
  const titleSize = width < 30 ? 10.5 : width < 40 ? 12 : 13.5;
  const mark = publisherMark(item.publisher);
  // Fit the title first; the creator line only shows if there is room left.
  const avail = height - 70 - (column === 'wishlist' && item.price ? 44 : 0);
  const charW = titleSize * (item.kind === 'comic' ? 0.56 : 0.58);
  const titleLen = item.title.length * charW;
  const creatorText = shortCreators(item.creators);
  const showCreator = width >= 34 && creatorText && titleLen + creatorText.length * 7 + 12 < avail;
  const wrap = titleLen > avail && width >= titleSize * 2.3 + 10;
  return (
    <div
      className={`spine kind-${item.kind} col-${column}${lifted ? ' lifted' : ''}`}
      style={{ width, height, '--bg': bg, '--accent': accent, '--fg': fg, '--title-size': `${titleSize}px` }}
    >
      {column === 'reading' && <span className="ribbon" aria-hidden />}
      {column === 'wishlist' && (offer?.price || item.price) ? (
        <span className={`price-tag${offer?.dropped ? ' dropped' : ''}`}>{offer?.dropped ? '↓' : ''}{rupees(offer?.price ?? item.price)}</span>
      ) : null}
      <span className="band band-top" />
      <span className={`spine-title${wrap ? ' wrap' : ''}`}>{item.title}</span>
      {showCreator && <span className="spine-creator">{creatorText}</span>}
      <span className="band band-bottom" />
      {mark ? <span className="spine-mark">{mark}</span> : <span className="spine-mark dot" />}
      {column === 'reading' && <span className="spine-progress"><i style={{ height: `${pct}%` }} /></span>}
      {column === 'finished' && item.rating > 0 && <span className="spine-stars">{'★'.repeat(item.rating)}</span>}
    </div>
  );
});

// The same item face-out, showing its cover (or a generated one).
export const Cover = memo(function Cover({ item, column, lifted, src, offer }) {
  const { bg, accent, fg } = paletteFor(item);
  const pages = defaultPages(item);
  const pct = column === 'reading' && pages ? Math.min(100, Math.round(((item.progress || 0) / pages) * 100)) : 0;
  return (
    <div className={`cover kind-${item.kind} col-${column}${lifted ? ' lifted' : ''}`} style={{ '--bg': bg, '--accent': accent, '--fg': fg }}>
      <div className="cover-art">
        <span className="cover-kind">{item.kind === 'book' ? 'A novel' : item.category || 'Comic'}</span>
        <span className="cover-title">{item.title}</span>
        <span className="cover-creator">{item.creators.split(',')[0]}</span>
      </div>
      {src && <img src={src} alt="" loading="lazy" draggable={false} onError={e => { e.currentTarget.style.display = 'none'; }} />}
      {column === 'wishlist' && (offer?.price || item.price) ? (
        <span className={`price-tag${offer?.dropped ? ' dropped' : ''}`}>{offer?.dropped ? '↓' : ''}{rupees(offer?.price ?? item.price)}</span>
      ) : null}
      {column === 'reading' && <span className="cover-progress"><i style={{ width: `${pct}%` }} /></span>}
      {column === 'finished' && item.rating > 0 && <span className="cover-stars">{'★'.repeat(item.rating)}</span>}
    </div>
  );
});
