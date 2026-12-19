import { memo, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, rectSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AnimatePresence, motion } from 'framer-motion';
import { Spine, Cover } from './Spine.jsx';
import { rupees, coverSrc, liveOffer, effectivePrice } from '../util.js';

const SortableBook = memo(function SortableBook({ item, column, view, onOpen, cover, offer }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, data: { column } });
  return (
    <div
      ref={setNodeRef}
      className={`slot${isDragging ? ' is-dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(item.id)}
      title={`${item.title}${item.creators ? ` · ${item.creators}` : ''}`}
    >
      {view === 'covers' ? <Cover item={item} column={column} src={cover} offer={offer} /> : <Spine item={item} column={column} offer={offer} />}
    </div>
  );
});

const SORTS = [
  ['title', 'Title'], ['creators', 'Creator'], ['category', 'Category'], ['publisher', 'Publisher'], ['pages', 'Thickness'], ['price', 'Price'],
];

export function Shelf({ column, items, view, onOpen, onSort, collapsed, onToggle, footnote, dragging, covers, prices }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.key });
  const [menu, setMenu] = useState(false);
  const ids = items.map(i => i.id);
  const total = column.key === 'wishlist' ? items.reduce((s, i) => s + effectivePrice(i, prices), 0) : 0;

  return (
    <section ref={setNodeRef} id={`shelf-${column.key}`} className={`bookcase col-${column.key}${isOver ? ' over' : ''}${collapsed ? ' collapsed' : ''}`}>
      <header className="case-head">
        <button className="case-title" onClick={onToggle} aria-expanded={!collapsed}>
          <span className="chev">{collapsed ? '▸' : '▾'}</span>
          <h2>{column.label}</h2>
          <span className="count">{items.length}</span>
        </button>
        {total > 0 && <span className="case-meta">{rupees(total)} priced</span>}
        {footnote && <span className="case-meta">{footnote}</span>}
        <div className="case-actions">
          <button className="ghost-btn" onClick={() => setMenu(m => !m)}>Sort</button>
          <AnimatePresence>
            {menu && (
              <motion.div className="popover" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
                onMouseLeave={() => setMenu(false)}>
                {SORTS.map(([k, label]) => (
                  <button key={k} onClick={() => { onSort(column.key, k); setMenu(false); }}>By {label.toLowerCase()}</button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>
      {!collapsed && (
        <SortableContext items={ids} strategy={rectSortingStrategy}>
          <div className={`case-body view-${view}${items.length ? '' : ' empty'}`}>
            {items.map(item => (
              <SortableBook key={item.id} item={item} column={column.key} view={view} onOpen={onOpen} cover={coverSrc(item, covers)} offer={column.key === 'wishlist' ? liveOffer(item, prices) : null} />
            ))}
            {items.length === 0 && <div className="slot empty-slot"><p>{dragging ? 'Drop it here' : column.empty}</p></div>}
          </div>
        </SortableContext>
      )}
      {collapsed && dragging && <div className="collapsed-drop">Drop here to move to {column.short.toLowerCase()}</div>}
    </section>
  );
}
