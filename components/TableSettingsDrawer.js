'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CATEGORY_ORDER,
  DEFAULT_LOCAL_THRESHOLDS,
  FW_SUBSECTION_ORDER,
} from '@/lib/column-meta';

function HighlightText({ text, query }) {
  const str = String(text ?? '');
  const q = query.trim();
  if (!q) return str;
  const lower = str.toLowerCase();
  const qLow = q.toLowerCase();
  const idx = lower.indexOf(qLow);
  if (idx === -1) return str;

  const parts = [];
  let cursor = 0;
  let matchIdx = idx;
  while (matchIdx !== -1) {
    if (matchIdx > cursor) parts.push(str.slice(cursor, matchIdx));
    parts.push(
      <mark key={`${matchIdx}-${cursor}`} className="ts-hl">
        {str.slice(matchIdx, matchIdx + q.length)}
      </mark>
    );
    cursor = matchIdx + q.length;
    matchIdx = lower.indexOf(qLow, cursor);
  }
  if (cursor < str.length) parts.push(str.slice(cursor));
  return parts;
}

function TriCheckbox({ checked, indeterminate, onChange, ariaLabel, disabled, title }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = Boolean(indeterminate);
    }
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      onChange={onChange}
    />
  );
}

function sameColSet(a, b) {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  if (sa.size !== b.length) return false;
  return b.every((x) => sa.has(x));
}

function ResetIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 6.5A5 5 0 1 1 3.9 10.5M3.5 3v3.5H7"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ThresholdField({
  id,
  label,
  unit,
  value,
  defaultVal,
  min,
  max,
  step = 1,
  onChange,
  onReset,
}) {
  const isModified = Number(value) !== Number(defaultVal);
  return (
    <div className={`ts-thresh-field${isModified ? ' is-modified' : ''}`}>
      <div className="ts-thresh-field-top">
        <label htmlFor={id} className="ts-thresh-field-label">{label}</label>
        <span className="ts-thresh-default">Default: {defaultVal} {unit}</span>
      </div>
      <div className="ts-thresh-input-row">
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="ts-thresh-input"
        />
        <span className="ts-thresh-unit">{unit}</span>
        <button
          type="button"
          className="ts-reset-icon-btn"
          onClick={onReset}
          disabled={!isModified}
          title={`Reset ${label} to default (${defaultVal} ${unit})`}
          aria-label={`Reset ${label} to default (${defaultVal} ${unit})`}
        >
          <ResetIcon />
        </button>
      </div>
    </div>
  );
}

export default function TableSettingsDrawer({
  open,
  onClose,
  activeType = 'HTM',
  thresholds,
  defaultThresholds = DEFAULT_LOCAL_THRESHOLDS,
  onChangeThresholds,
  onResetThresholds,
  catalog,
  visibleCols,
  defaultCols,
  onChangeVisibleCols,
  baselineCheckedFw = [],
}) {
  const [q, setQ] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [onlyBaselineFw, setOnlyBaselineFw] = useState(false);
  const [dragCol, setDragCol] = useState(null);
  const [dragOverCol, setDragOverCol] = useState(null);

  // Local draft strings for smooth typing in threshold number inputs
  const [drafts, setDrafts] = useState(() => ({
    cpuTempWarn: String(thresholds.cpuTempWarn),
    cpuTempCrit: String(thresholds.cpuTempCrit),
    ramWarn: String(thresholds.ramWarn),
    ramCrit: String(thresholds.ramCrit),
    diskWarn: String(thresholds.diskWarn),
    diskCrit: String(thresholds.diskCrit),
    clockDriftWarn: String(thresholds.clockDriftWarn),
  }));

  const searchInputRef = useRef(null);
  const bodyRef = useRef(null);
  const sectionRefs = useRef({});

  useEffect(() => {
    setDrafts({
      cpuTempWarn: String(thresholds.cpuTempWarn),
      cpuTempCrit: String(thresholds.cpuTempCrit),
      ramWarn: String(thresholds.ramWarn),
      ramCrit: String(thresholds.ramCrit),
      diskWarn: String(thresholds.diskWarn),
      diskCrit: String(thresholds.diskCrit),
      clockDriftWarn: String(thresholds.clockDriftWarn),
    });
  }, [thresholds, open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const id = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      cancelAnimationFrame(id);
    };
  }, [open, onClose]);

  const enrichedCatalog = useMemo(() => catalog || [], [catalog]);

  const metaByName = useMemo(() => {
    const map = new Map();
    for (const c of enrichedCatalog) map.set(c.name, c);
    return map;
  }, [enrichedCatalog]);

  const baselineFwSet = useMemo(() => new Set(baselineCheckedFw || []), [baselineCheckedFw]);

  const allGroupedCols = useMemo(() => {
    const map = new Map();
    for (const c of enrichedCatalog) {
      if (!map.has(c.group)) map.set(c.group, []);
      map.get(c.group).push(c);
    }
    const ordered = [];
    for (const grp of CATEGORY_ORDER) {
      if (map.has(grp)) {
        ordered.push([grp, map.get(grp)]);
        map.delete(grp);
      }
    }
    for (const [grp, cols] of map.entries()) {
      ordered.push([grp, cols]);
    }
    return ordered;
  }, [enrichedCatalog]);

  const query = q.trim().toLowerCase();
  const isSearching = query.length > 0;

  const filteredGroups = useMemo(() => {
    let totalMatches = 0;
    const groups = [];
    for (const [grp, cols] of allGroupedCols) {
      const matched = isSearching
        ? cols.filter(
            (c) =>
              c.label.toLowerCase().includes(query) ||
              c.name.toLowerCase().includes(query) ||
              (c.description && c.description.toLowerCase().includes(query)) ||
              grp.toLowerCase().includes(query)
          )
        : cols;
      if (matched.length > 0) {
        totalMatches += matched.length;
        groups.push([grp, matched, cols]);
      }
    }
    return { groups, totalMatches };
  }, [allGroupedCols, isSearching, query]);

  const presets = useMemo(() => {
    const allNames = new Set(enrichedCatalog.map((c) => c.name));
    const pickAvailable = (list) => list.filter((x) => x === 'id' || allNames.has(x));

    const compact = pickAvailable(['id', 'type', 'ip', 'vda_version', 'fw_differs', 'disk_use']);

    const fwFocusList = ['id', 'type', 'vda_version', 'fw_differs'];
    for (const c of enrichedCatalog) {
      if (c.group === 'Firmware versions' && c.name !== 'fw_differs') {
        if (c.subsection === 'Core navigation (key check)' || baselineFwSet.has(c.fwComponent)) {
          if (c.subsection === 'Core navigation (key check)') fwFocusList.push(c.name);
        }
      }
    }
    const fwFocus = pickAvailable(fwFocusList);

    const cfgFocusList = ['id', 'type', 'forward_top_speed', 'plc_status', 'plc_ab_master_ip', 'map_group', 'map_md5'];
    for (const c of enrichedCatalog) {
      if (c.group === 'Config') cfgFocusList.push(c.name);
    }
    const configFocus = pickAvailable(cfgFocusList);

    const everything = ['id'];
    for (const [, cols] of allGroupedCols) {
      for (const c of cols) {
        if (c.name !== 'id') everything.push(c.name);
      }
    }

    return [
      { id: 'compact', label: 'Compact', cols: compact },
      { id: 'fw', label: 'Firmware focus', cols: fwFocus },
      { id: 'config', label: 'Config focus', cols: configFocus },
      { id: 'everything', label: 'Everything', cols: everything },
    ];
  }, [enrichedCatalog, allGroupedCols, baselineFwSet]);

  if (!open) return null;

  const orderedSelected = visibleCols.filter((col) => col === 'id' || metaByName.has(col));
  const selectedSet = new Set(orderedSelected);

  const isDefaultActive = sameColSet(orderedSelected, defaultCols);
  const isHideAllActive = orderedSelected.length === 1 && orderedSelected[0] === 'id';

  function updateColSelection(nextCols) {
    const deduped = [];
    const seen = new Set();
    for (const c of nextCols) {
      if (!seen.has(c)) {
        seen.add(c);
        deduped.push(c);
      }
    }
    if (!seen.has('id')) deduped.unshift('id');
    else if (deduped[0] !== 'id') {
      const withoutId = deduped.filter((c) => c !== 'id');
      deduped.splice(0, deduped.length, 'id', ...withoutId);
    }
    onChangeVisibleCols(deduped);
  }

  function toggleCol(name) {
    if (name === 'id') return;
    if (selectedSet.has(name)) {
      updateColSelection(orderedSelected.filter((c) => c !== name));
    } else {
      updateColSelection([...orderedSelected, name]);
    }
  }

  function toggleGroup(cols, shouldSelect) {
    if (shouldSelect) {
      const additions = cols.map((c) => c.name).filter((n) => !selectedSet.has(n));
      updateColSelection([...orderedSelected, ...additions]);
    } else {
      const toRemove = new Set(cols.map((c) => c.name).filter((n) => n !== 'id'));
      updateColSelection(orderedSelected.filter((c) => !toRemove.has(c)));
    }
  }

  function removeSelectedCol(name) {
    if (name === 'id') return;
    updateColSelection(orderedSelected.filter((c) => c !== name));
  }

  function moveSelectedCol(fromCol, toCol) {
    if (!fromCol || !toCol || fromCol === toCol || fromCol === 'id' || toCol === 'id') return;
    const list = [...orderedSelected];
    const fromIdx = list.indexOf(fromCol);
    const toIdx = list.indexOf(toCol);
    if (fromIdx === -1 || toIdx === -1) return;
    list.splice(fromIdx, 1);
    list.splice(toIdx, 0, fromCol);
    updateColSelection(list);
  }

  function stepSelectedCol(col, dir) {
    if (col === 'id') return;
    const list = [...orderedSelected];
    const idx = list.indexOf(col);
    const nextIdx = idx + dir;
    if (idx <= 0 || nextIdx <= 0 || nextIdx >= list.length) return;
    list.splice(idx, 1);
    list.splice(nextIdx, 0, col);
    updateColSelection(list);
  }

  function toggleGroupCollapsed(grp) {
    setCollapsedGroups((prev) => ({ ...prev, [grp]: !prev[grp] }));
  }

  function scrollToSection(key, isColumnGroup = true) {
    if (isColumnGroup) {
      setCollapsedGroups((prev) => ({ ...prev, [key]: false }));
    }
    requestAnimationFrame(() => {
      const el = sectionRefs.current[key];
      const container = bodyRef.current;
      if (el && container) {
        const cRect = container.getBoundingClientRect();
        const eRect = el.getBoundingClientRect();
        const targetTop = container.scrollTop + (eRect.top - cRect.top) - 8;
        container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
      }
    });
  }

  function handleDrawerWheel(e) {
    const body = bodyRef.current;
    if (!body) return;
    // If wheel originates in the body itself, native scrolling handles it directly.
    if (body.contains(e.target)) return;
    if (Math.abs(e.deltaY) >= Math.abs(e.deltaX) && e.deltaY !== 0) {
      body.scrollTop += e.deltaY;
    }
  }

  function handleThreshInput(key, rawStr, min, max) {
    setDrafts((prev) => ({ ...prev, [key]: rawStr }));
    const num = Number(rawStr);
    if (rawStr.trim() !== '' && Number.isFinite(num) && num >= min && num <= max) {
      onChangeThresholds({ ...thresholds, [key]: num });
    }
  }

  function resetSingleThresh(key) {
    const defVal = defaultThresholds[key];
    setDrafts((prev) => ({ ...prev, [key]: String(defVal) }));
    onChangeThresholds({ ...thresholds, [key]: defVal });
  }

  const modifiedThreshCount = Object.keys(defaultThresholds).filter(
    (k) => Number(thresholds[k]) !== Number(defaultThresholds[k])
  ).length;

  return (
    <>
      <div className="v2-backdrop" onClick={onClose} />
      <aside
        className="v2-drawer ts-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`Display & Columns · ${activeType}`}
        onWheel={handleDrawerWheel}
      >
        {/* 1. Sticky Header */}
        <div className="ts-header">
          <div className="ts-header-text">
            <h2 className="ts-title">Display &amp; Columns &middot; {activeType}</h2>
            <div className="ts-subtitle">Choose {activeType} table columns, column order, and local thresholds (saved per type)</div>
          </div>
          <div className="ts-header-actions">
            <Link className="btn small" href="/settings">Baselines &amp; Extra Cols</Link>
            <button type="button" className="small" onClick={onClose}>Close (Esc)</button>
          </div>
        </div>

        {/* 2. Sticky Search Box */}
        <div className="ts-search-bar">
          <div className="ts-search-input-wrap">
            <input
              ref={searchInputRef}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search labels or raw keys (e.g. nav, disk_use, sys.uptime)..."
              aria-label="Search columns by label or raw key"
              className="ts-search-input"
            />
            {isSearching ? (
              <span className="ts-match-badge" role="status">
                {filteredGroups.totalMatches} {filteredGroups.totalMatches === 1 ? 'match' : 'matches'}
              </span>
            ) : null}
            {isSearching ? (
              <button
                type="button"
                className="small ts-clear-btn"
                onClick={() => {
                  setQ('');
                  searchInputRef.current?.focus();
                }}
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>

        {/* ONE Scrollable Body */}
        <div ref={bodyRef} className="ts-body">
          {/* 3. Preset Row */}
          <section className="ts-section" aria-label="Column presets">
            <div className="ts-preset-row">
              {presets.map((p) => {
                const active = sameColSet(visibleCols, p.cols);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`ts-chip-btn${active ? ' active' : ''}`}
                    aria-pressed={active}
                    onClick={() => updateColSelection(p.cols)}
                  >
                    {p.label}
                  </button>
                );
              })}
              <span className="ts-preset-divider" aria-hidden="true" />
              <button
                type="button"
                className={`ts-chip-btn ts-chip-subtle${isDefaultActive ? ' active' : ''}`}
                onClick={() => updateColSelection([...defaultCols])}
              >
                Reset default
              </button>
              <button
                type="button"
                className={`ts-chip-btn ts-chip-subtle${isHideAllActive ? ' active' : ''}`}
                onClick={() => updateColSelection(['id'])}
              >
                Hide all
              </button>
            </div>
          </section>

          {/* 4. Selected (N) Strip */}
          <section className="ts-selected-box" aria-label="Selected columns order">
            <div className="ts-selected-head">
              <strong>Selected ({orderedSelected.length})</strong>
              <span className="ts-hint">Drag chips to reorder table columns (or use ← / → keys)</span>
            </div>
            <div className="ts-selected-chips">
              {orderedSelected.map((col) => {
                const meta = metaByName.get(col) || { name: col, label: col };
                const isPinned = col === 'id';
                const isDragging = dragCol === col;
                const isOver = dragOverCol === col && dragCol !== col;
                return (
                  <div
                    key={col}
                    className={`ts-sel-chip${isPinned ? ' is-pinned' : ''}${isDragging ? ' is-dragging' : ''}${isOver ? ' is-drag-over' : ''}`}
                    draggable={!isPinned}
                    tabIndex={isPinned ? undefined : 0}
                    title={isPinned ? `${meta.label} (${col}) — always pinned first` : `${meta.label} (${col}) — drag or press ← / → to reorder`}
                    onKeyDown={(e) => {
                      if (isPinned) return;
                      if (e.key === 'ArrowLeft') {
                        e.preventDefault();
                        stepSelectedCol(col, -1);
                      } else if (e.key === 'ArrowRight') {
                        e.preventDefault();
                        stepSelectedCol(col, 1);
                      } else if (e.key === 'Backspace' || e.key === 'Delete') {
                        e.preventDefault();
                        removeSelectedCol(col);
                      }
                    }}
                    onDragStart={(e) => {
                      if (isPinned) return;
                      setDragCol(col);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', col);
                    }}
                    onDragOver={(e) => {
                      if (isPinned || !dragCol || dragCol === col) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverCol !== col) setDragOverCol(col);
                    }}
                    onDragLeave={() => {
                      if (dragOverCol === col) setDragOverCol(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const src = dragCol || e.dataTransfer.getData('text/plain');
                      moveSelectedCol(src, col);
                      setDragCol(null);
                      setDragOverCol(null);
                    }}
                    onDragEnd={() => {
                      setDragCol(null);
                      setDragOverCol(null);
                    }}
                  >
                    {!isPinned ? <span className="ts-grip" aria-hidden="true">⋮⋮</span> : <span className="ts-pin" aria-hidden="true">📌</span>}
                    <span className="ts-sel-chip-label">{meta.label}</span>
                    {!isPinned ? (
                      <button
                        type="button"
                        className="ts-sel-chip-rm"
                        onClick={() => removeSelectedCol(col)}
                        aria-label={`Remove ${meta.label}`}
                        title={`Hide ${meta.label}`}
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>

          {/* 5. Category Quick-Nav */}
          <nav className="ts-quicknav" aria-label="Jump to category">
            {allGroupedCols.map(([grp, cols]) => {
              const selCnt = cols.filter((c) => selectedSet.has(c.name)).length;
              const hasMatch = !isSearching || filteredGroups.groups.some(([g]) => g === grp);
              return (
                <button
                  key={grp}
                  type="button"
                  className={`ts-nav-chip${!hasMatch ? ' is-dim' : ''}`}
                  disabled={!hasMatch}
                  onClick={() => scrollToSection(grp, true)}
                >
                  <span>{grp}</span>
                  <span className="ts-nav-count">{selCnt}/{cols.length}</span>
                </button>
              );
            })}
            <button
              type="button"
              className="ts-nav-chip"
              onClick={() => scrollToSection('Thresholds', false)}
            >
              <span>Thresholds</span>
              {modifiedThreshCount > 0 ? <span className="ts-nav-count">{modifiedThreshCount} edited</span> : null}
            </button>
          </nav>

          {/* 6. Category Groups */}
          {filteredGroups.groups.length === 0 ? (
            <div className="ts-empty">
              <div>No columns match &ldquo;{q}&rdquo;.</div>
              <button type="button" className="small" onClick={() => setQ('')}>Clear search</button>
            </div>
          ) : (
            <div className="ts-groups-list">
              {filteredGroups.groups.map(([grp, matchedCols, allCols]) => {
                const isCollapsed = isSearching ? false : Boolean(collapsedGroups[grp]);
                const selInAll = allCols.filter((c) => selectedSet.has(c.name)).length;
                const togglePool = isSearching ? matchedCols : allCols;
                const selInPool = togglePool.filter((c) => selectedSet.has(c.name)).length;
                const allPoolSelected = togglePool.length > 0 && selInPool === togglePool.length;
                const somePoolSelected = selInPool > 0 && !allPoolSelected;
                const isFwGroup = grp === 'Firmware versions';

                // Special handling for Firmware versions group
                let fwSummaryRow = null;
                let fwSubsections = null;
                let fwVisibleCount = matchedCols.length;
                if (isFwGroup) {
                  fwSummaryRow = matchedCols.find((c) => c.name === 'fw_differs') || null;
                  const componentCols = matchedCols.filter((c) => {
                    if (c.name === 'fw_differs') return false;
                    if (onlyBaselineFw && baselineFwSet.size > 0) {
                      return baselineFwSet.has(c.fwComponent);
                    }
                    return true;
                  });
                  fwVisibleCount = (fwSummaryRow ? 1 : 0) + componentCols.length;

                  const subMap = new Map(FW_SUBSECTION_ORDER.map((s) => [s, []]));
                  for (const c of componentCols) {
                    const sub = c.subsection || 'Other';
                    if (!subMap.has(sub)) subMap.set(sub, []);
                    subMap.get(sub).push(c);
                  }
                  fwSubsections = [...subMap.entries()].filter(([, list]) => list.length > 0);
                }

                return (
                  <section
                    key={grp}
                    ref={(el) => { sectionRefs.current[grp] = el; }}
                    className="ts-group-card"
                    aria-labelledby={`ts-grp-${grp}`}
                  >
                    <div className="ts-group-head">
                      <div className="ts-group-head-left">
                        <TriCheckbox
                          checked={allPoolSelected}
                          indeterminate={somePoolSelected}
                          ariaLabel={`Toggle all columns in ${grp}`}
                          onChange={() => toggleGroup(togglePool, !allPoolSelected)}
                        />
                        <h3 id={`ts-grp-${grp}`} className="ts-group-title">{grp}</h3>
                        <span className="ts-group-count">
                          {isSearching ? `${selInPool}/${matchedCols.length} shown · ` : ''}
                          {selInAll}/{allCols.length}
                        </span>
                      </div>
                      <div className="ts-group-head-right">
                        <button
                          type="button"
                          className="ts-link-btn"
                          onClick={() => toggleGroup(togglePool, !allPoolSelected)}
                        >
                          {allPoolSelected ? 'None' : 'Select all'}
                        </button>
                        {!isSearching ? (
                          <button
                            type="button"
                            className="ts-chev-btn"
                            aria-expanded={!isCollapsed}
                            aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${grp}`}
                            onClick={() => toggleGroupCollapsed(grp)}
                          >
                            <span className={`ts-chev${isCollapsed ? ' is-collapsed' : ''}`} aria-hidden="true">▾</span>
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {!isCollapsed ? (
                      <div className="ts-group-body">
                        {isFwGroup ? (
                          <div className="ts-fw-wrap">
                            <div className="ts-fw-toolbar">
                              <label className="v2-chk ts-fw-filter-chk">
                                <input
                                  type="checkbox"
                                  checked={onlyBaselineFw}
                                  onChange={(e) => setOnlyBaselineFw(e.target.checked)}
                                  disabled={baselineFwSet.size === 0}
                                />
                                <span>
                                  Only baseline-checked
                                  {baselineFwSet.size > 0 ? ` (${baselineFwSet.size})` : ' (none set)'}
                                </span>
                              </label>
                              {onlyBaselineFw ? (
                                <span className="muted" style={{ fontSize: 11.5 }}>
                                  Showing {fwVisibleCount} of {matchedCols.length}
                                </span>
                              ) : null}
                            </div>

                            {fwSummaryRow ? (
                              <label
                                className={`ts-col-row ts-col-row-special${selectedSet.has(fwSummaryRow.name) ? ' is-checked' : ''}`}
                                title={fwSummaryRow.description || fwSummaryRow.label}
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedSet.has(fwSummaryRow.name)}
                                  onChange={() => toggleCol(fwSummaryRow.name)}
                                />
                                <span className="ts-col-text">
                                  <span className="ts-col-label-line">
                                    <span className="ts-col-label">
                                      <HighlightText text={fwSummaryRow.label} query={q} />
                                    </span>
                                    <span className="ts-special-tag">Summary check</span>
                                  </span>
                                  <span className="ts-col-raw">
                                    <HighlightText text={fwSummaryRow.name} query={q} />
                                  </span>
                                </span>
                              </label>
                            ) : null}

                            {fwSubsections && fwSubsections.length > 0 ? (
                              fwSubsections.map(([subTitle, subCols]) => (
                                <div key={subTitle} className="ts-fw-subsec">
                                  <div className="ts-fw-subhead">
                                    <span>{subTitle}</span>
                                    <span className="ts-fw-subcnt">
                                      {subCols.filter((c) => selectedSet.has(c.name)).length}/{subCols.length}
                                    </span>
                                  </div>
                                  <div className="ts-col-grid">
                                    {subCols.map((c) => {
                                      const isChecked = selectedSet.has(c.name);
                                      const isCheckedInBase = baselineFwSet.has(c.fwComponent);
                                      return (
                                        <label
                                          key={c.name}
                                          className={`ts-col-row${isChecked ? ' is-checked' : ''}`}
                                          title={c.description || c.label}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={isChecked}
                                            onChange={() => toggleCol(c.name)}
                                          />
                                          <span className="ts-col-text">
                                            <span className="ts-col-label-line">
                                              <span className="ts-col-label">
                                                <HighlightText text={c.label} query={q} />
                                              </span>
                                              {isCheckedInBase ? <span className="ts-base-dot" title="Checked in active baseline" /> : null}
                                            </span>
                                            <span className="ts-col-raw">
                                              <HighlightText text={c.name} query={q} />
                                            </span>
                                          </span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))
                            ) : !fwSummaryRow ? (
                              <div className="muted" style={{ fontSize: 12 }}>No baseline-checked firmware components match.</div>
                            ) : null}
                          </div>
                        ) : (
                          <div className="ts-col-grid">
                            {matchedCols.map((c) => {
                              const isPinned = c.name === 'id';
                              const isChecked = isPinned || selectedSet.has(c.name);
                              return (
                                <label
                                  key={c.name}
                                  className={`ts-col-row${isChecked ? ' is-checked' : ''}${isPinned ? ' is-pinned-row' : ''}`}
                                  title={c.description || c.label}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    disabled={isPinned}
                                    onChange={() => toggleCol(c.name)}
                                  />
                                  <span className="ts-col-text">
                                    <span className="ts-col-label-line">
                                      <span className="ts-col-label">
                                        <HighlightText text={c.label} query={q} />
                                      </span>
                                      {isPinned ? <span className="ts-special-tag">Pinned</span> : null}
                                    </span>
                                    <span className="ts-col-raw">
                                      <HighlightText text={c.name} query={q} />
                                    </span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}

          {/* 7. LOCAL OVERRIDE THRESHOLDS */}
          <section
            ref={(el) => { sectionRefs.current.Thresholds = el; }}
            className="ts-group-card ts-thresh-card"
            aria-labelledby="ts-thresh-heading"
          >
            <div className="ts-group-head">
              <div className="ts-group-head-left">
                <h3 id="ts-thresh-heading" className="ts-group-title ts-thresh-title">LOCAL OVERRIDE THRESHOLDS</h3>
                {modifiedThreshCount > 0 ? (
                  <span className="ts-group-count">{modifiedThreshCount} customized</span>
                ) : (
                  <span className="ts-group-count">Using defaults</span>
                )}
              </div>
              <div className="ts-group-head-right">
                <button
                  type="button"
                  className="ts-link-btn"
                  disabled={modifiedThreshCount === 0}
                  onClick={onResetThresholds}
                >
                  Reset all defaults
                </button>
              </div>
            </div>

            <div className="ts-thresh-body">
              <div className="ts-thresh-rows">
                <div className="ts-thresh-pair">
                  <div className="ts-thresh-pair-title">CPU temperature</div>
                  <div className="ts-thresh-pair-inputs">
                    <ThresholdField
                      id="ts-cpu-warn"
                      label="Warning"
                      unit="°C"
                      value={drafts.cpuTempWarn}
                      defaultVal={defaultThresholds.cpuTempWarn}
                      min={1}
                      max={150}
                      onChange={(v) => handleThreshInput('cpuTempWarn', v, 1, 150)}
                      onReset={() => resetSingleThresh('cpuTempWarn')}
                    />
                    <ThresholdField
                      id="ts-cpu-crit"
                      label="Critical"
                      unit="°C"
                      value={drafts.cpuTempCrit}
                      defaultVal={defaultThresholds.cpuTempCrit}
                      min={1}
                      max={150}
                      onChange={(v) => handleThreshInput('cpuTempCrit', v, 1, 150)}
                      onReset={() => resetSingleThresh('cpuTempCrit')}
                    />
                  </div>
                </div>

                <div className="ts-thresh-pair">
                  <div className="ts-thresh-pair-title">RAM use</div>
                  <div className="ts-thresh-pair-inputs">
                    <ThresholdField
                      id="ts-ram-warn"
                      label="Warning"
                      unit="%"
                      value={drafts.ramWarn}
                      defaultVal={defaultThresholds.ramWarn}
                      min={1}
                      max={100}
                      onChange={(v) => handleThreshInput('ramWarn', v, 1, 100)}
                      onReset={() => resetSingleThresh('ramWarn')}
                    />
                    <ThresholdField
                      id="ts-ram-crit"
                      label="Critical"
                      unit="%"
                      value={drafts.ramCrit}
                      defaultVal={defaultThresholds.ramCrit}
                      min={1}
                      max={100}
                      onChange={(v) => handleThreshInput('ramCrit', v, 1, 100)}
                      onReset={() => resetSingleThresh('ramCrit')}
                    />
                  </div>
                </div>

                <div className="ts-thresh-pair">
                  <div className="ts-thresh-pair-title">Disk use</div>
                  <div className="ts-thresh-pair-inputs">
                    <ThresholdField
                      id="ts-disk-warn"
                      label="Warning"
                      unit="%"
                      value={drafts.diskWarn}
                      defaultVal={defaultThresholds.diskWarn}
                      min={1}
                      max={100}
                      onChange={(v) => handleThreshInput('diskWarn', v, 1, 100)}
                      onReset={() => resetSingleThresh('diskWarn')}
                    />
                    <ThresholdField
                      id="ts-disk-crit"
                      label="Critical"
                      unit="%"
                      value={drafts.diskCrit}
                      defaultVal={defaultThresholds.diskCrit}
                      min={1}
                      max={100}
                      onChange={(v) => handleThreshInput('diskCrit', v, 1, 100)}
                      onReset={() => resetSingleThresh('diskCrit')}
                    />
                  </div>
                </div>

                <div className="ts-thresh-pair">
                  <div className="ts-thresh-pair-title">Clock drift</div>
                  <div className="ts-thresh-pair-inputs ts-thresh-single">
                    <ThresholdField
                      id="ts-drift-warn"
                      label="Warning"
                      unit="seconds"
                      value={drafts.clockDriftWarn}
                      defaultVal={defaultThresholds.clockDriftWarn}
                      min={1}
                      max={86400}
                      onChange={(v) => handleThreshInput('clockDriftWarn', v, 1, 86400)}
                      onReset={() => resetSingleThresh('clockDriftWarn')}
                    />
                  </div>
                </div>
              </div>

              <div className="ts-thresh-preview" role="status">
                <span className="ts-preview-dot" aria-hidden="true" />
                <span>
                  Bots above <strong>{thresholds.cpuTempCrit} °C</strong> CPU temp, <strong>{thresholds.ramCrit}%</strong> RAM, or <strong>{thresholds.diskCrit}%</strong> disk will be marked red
                  {' '}(amber above <strong>{thresholds.cpuTempWarn} °C</strong> CPU, <strong>{thresholds.ramWarn}%</strong> RAM, <strong>{thresholds.diskWarn}%</strong> disk, or <strong>±{thresholds.clockDriftWarn} s</strong> clock drift).
                </span>
              </div>
            </div>
          </section>
        </div>

        {/* 8. Sticky Footer */}
        <div className="ts-footer">
          <div className="ts-footer-count">
            <strong>{orderedSelected.length}</strong> {orderedSelected.length === 1 ? 'column' : 'columns'} selected
          </div>
          <div className="ts-footer-actions">
            <button type="button" className="small" onClick={() => updateColSelection([...defaultCols])}>
              Reset default
            </button>
            <button type="button" className="primary small" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
