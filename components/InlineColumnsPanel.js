'use client';
import { useMemo, useState } from 'react';

/**
 * Inline table column selector & order editor rendered directly under the table header.
 * Keeps column visibility, ordering, and reset right next to the table (no far-away drawer).
 */
export default function InlineColumnsPanel({
  activeType,
  catalog = [],
  visibleCols = [],
  defaultCols = [],
  spotlightCols = [],
  onChangeVisibleCols,
  onResetCols = null,
  onClose,
}) {
  const [q, setQ] = useState('');

  const selectedSet = useMemo(() => new Set(visibleCols), [visibleCols]);
  const spotlightSet = useMemo(() => new Set(spotlightCols), [spotlightCols]);
  const labelMap = useMemo(() => new Map(catalog.map((c) => [c.name, c.label || c.name])), [catalog]);

  const filteredCatalog = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return catalog;
    return catalog.filter(
      (c) => c.name.toLowerCase().includes(query) || (c.label || '').toLowerCase().includes(query)
    );
  }, [catalog, q]);

  function toggleCol(name) {
    if (name === 'id' || name === 'type') return;
    if (selectedSet.has(name)) {
      onChangeVisibleCols(visibleCols.filter((c) => c !== name));
    } else {
      onChangeVisibleCols([...visibleCols, name]);
    }
  }

  function moveCol(index, delta) {
    const target = index + delta;
    if (index <= 1 || target <= 1 || target >= visibleCols.length) return;
    const next = [...visibleCols];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    onChangeVisibleCols(next);
  }

  return (
    <div className="inline-cols-panel" role="region" aria-label={`${activeType} table columns`}>
      <div className="inline-cols-top">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <strong style={{ fontSize: 12.5 }}>{activeType} Table Columns ({visibleCols.length} shown)</strong>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter columns by name..."
            style={{ width: 220, minWidth: 160, padding: '4px 8px', fontSize: 12 }}
            aria-label="Filter columns"
          />
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            type="button"
            className="small"
            onClick={() => (onResetCols ? onResetCols() : onChangeVisibleCols([...defaultCols]))}
          >
            Reset default
          </button>
          <button type="button" className="small primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>

      {/* Column order strip */}
      <div className="inline-cols-order">
        <span className="muted" style={{ fontSize: 11.5, fontWeight: 600 }}>Order:</span>
        {visibleCols.map((col, idx) => {
          const isPinned = col === 'id' || col === 'type';
          const isSpot = spotlightSet.has(col);
          return (
            <span
              key={col}
              className="inline-col-pill"
              style={isSpot ? { borderColor: 'var(--accent)', background: 'color-mix(in srgb, var(--warn) 14%, var(--panel))' } : undefined}
            >
              <span className="mono">{labelMap.get(col) || col}</span>
              {!isPinned ? (
                <>
                  <button type="button" disabled={idx <= 2} onClick={() => moveCol(idx, -1)} title="Move left" aria-label={`Move ${col} left`}>&larr;</button>
                  <button type="button" disabled={idx >= visibleCols.length - 1} onClick={() => moveCol(idx, 1)} title="Move right" aria-label={`Move ${col} right`}>&rarr;</button>
                  <button type="button" onClick={() => toggleCol(col)} title="Hide column" aria-label={`Hide ${col}`}>&times;</button>
                </>
              ) : (
                <span className="muted" style={{ fontSize: 10.5 }}>(pinned)</span>
              )}
            </span>
          );
        })}
      </div>

      {/* Column checkboxes */}
      <div className="inline-cols-grid">
        {filteredCatalog.map((c) => {
          const isPinned = c.name === 'id' || c.name === 'type';
          const checked = isPinned || selectedSet.has(c.name);
          return (
            <label key={c.name} className={`inline-col-chk${checked ? ' is-on' : ''}`} title={c.name}>
              <input
                type="checkbox"
                checked={checked}
                disabled={isPinned}
                onChange={() => toggleCol(c.name)}
              />
              <span className="inline-col-chk-label">{c.label || c.name}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
