'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import BotTable from './BotTable';
import { Bars, Msg } from './ui';
import { fmtDate } from '@/lib/useApi';

const EMPTY_FILTERS = {
  vda: null,
  status: null,
  model: null,
  mapGroup: null,
  onlyOffBaseline: false,
};

const FACETS = [
  { key: 'vda', title: 'VDA version', get: (b) => b.vdaKey },
  { key: 'status', title: 'Bot status', get: (b) => b.statusKey },
  { key: 'model', title: 'Model', get: (b) => b.model },
  { key: 'mapGroup', title: 'Map group', get: (b) => b.mapGroupKey },
];

function toneFor(facetKey, val, vdaMode) {
  if (facetKey === 'vda') {
    if (val === 'No response') return 'warn';
    if (vdaMode && val !== vdaMode && val !== '(blank)') return 'info';
    return 'accent';
  }
  if (facetKey === 'status') {
    if (val === 'ready') return 'accent';
    if (val === 'processing') return 'info';
    if (val === 'dead_bot') return 'warn';
    if (val === 'error' || val === 'dead') return 'bad';
    return 'muted';
  }
  if (facetKey === 'model') {
    if (val.toUpperCase().startsWith('HTM')) return 'accent';
    if (val.toUpperCase().startsWith('VTM')) return 'info';
    return 'muted';
  }
  if (facetKey === 'mapGroup') {
    return val === 'none' ? 'warn' : 'accent';
  }
  return 'accent';
}

function badgeFor(facetKey, val, vdaMode) {
  if (facetKey !== 'vda') return null;
  if (val === 'No response') return null;
  if (vdaMode && val === vdaMode) return 'main';
  if (vdaMode && val !== '(blank)') return 'outlier';
  return null;
}

function matchesSearch(b, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [b.id, b.ip, b.model, b.vdaKey, b.statusKey, b.mapGroupKey, b.rec.map_status]
    .some((v) => v && String(v).toLowerCase().includes(q));
}

function matchesFilters(b, filters, skipKey = null) {
  for (const f of FACETS) {
    if (f.key !== skipKey && filters[f.key] !== null && f.get(b) !== filters[f.key]) return false;
  }
  if (filters.onlyOffBaseline && !(b.bad && b.bad.length > 0)) return false;
  return true;
}

function countBy(list, getter) {
  const m = new Map();
  for (const item of list) {
    const k = getter(item);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

function sortFacetKeys(facetKey, totals) {
  return [...totals.keys()].sort((a, b) => {
    const aTail = a === 'No response' || a === 'none' || a === '(blank)';
    const bTail = b === 'No response' || b === 'none' || b === '(blank)';
    if (aTail !== bTail) return aTail ? 1 : -1;
    return (totals.get(b) - totals.get(a)) || a.localeCompare(b, undefined, { numeric: true });
  });
}

export default function DashboardView({
  model,
  baselines,
  importInfo,
  imports = null,
  selectedImportId = '',
  onSelectImport = null,
  previousId,
  onExport,
}) {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [q, setQ] = useState('');
  const [showMismatches, setShowMismatches] = useState(false);

  const c = model.counts;
  const nHtm = Object.keys(baselines.htm).length;
  const nVtm = Object.keys(baselines.vtm).length;

  const baseOrder = useMemo(() => {
    const out = {};
    for (const f of FACETS) {
      const totals = countBy(model.bots, f.get);
      out[f.key] = { totals, keys: sortFacetKeys(f.key, totals) };
    }
    return out;
  }, [model.bots]);

  const searchedBots = useMemo(
    () => model.bots.filter((b) => matchesSearch(b, q)),
    [model.bots, q]
  );

  const visibleBots = useMemo(
    () => searchedBots.filter((b) => matchesFilters(b, filters)),
    [searchedBots, filters]
  );

  const facetRows = useMemo(() => {
    const out = {};
    for (const f of FACETS) {
      const pool = searchedBots.filter((b) => matchesFilters(b, filters, f.key));
      const counts = countBy(pool, f.get);
      const { totals, keys } = baseOrder[f.key];
      out[f.key] = keys.map((val) => ({
        value: val,
        count: counts.get(val) || 0,
        total: totals.get(val) || 0,
        tone: toneFor(f.key, val, model.vdaMode),
        badge: badgeFor(f.key, val, model.vdaMode),
      }));
    }
    return out;
  }, [searchedBots, filters, baseOrder, model.vdaMode]);

  function toggleFacet(key, value) {
    setFilters((prev) => ({ ...prev, [key]: prev[key] === value ? null : value }));
  }

  function clearAll() {
    setFilters(EMPTY_FILTERS);
    setQ('');
  }

  const activeChips = [];
  for (const f of FACETS) {
    if (filters[f.key] !== null) {
      activeChips.push({ key: f.key, label: `${f.title}: ${filters[f.key]}`, clear: () => toggleFacet(f.key, filters[f.key]) });
    }
  }
  if (filters.onlyOffBaseline) {
    activeChips.push({
      key: 'onlyOffBaseline',
      label: 'Off baseline only',
      clear: () => setFilters((p) => ({ ...p, onlyOffBaseline: false })),
    });
  }
  if (q.trim()) {
    activeChips.push({ key: 'q', label: `Search: "${q.trim()}"`, clear: () => setQ('') });
  }

  return (
    <div className="dash-screen">
      <header className="dash-top">
        <div className="dash-title">
          <h1>Fleet Health</h1>
          {imports && onSelectImport ? (
            <select
              className="dash-import-select"
              value={selectedImportId || ''}
              onChange={(e) => onSelectImport(e.target.value)}
              aria-label="Choose import"
            >
              {imports.map((i) => <option key={i.id} value={i.id}>#{i.id} · {i.fileName} · {fmtDate(i.createdAt)}</option>)}
            </select>
          ) : (
            <span className="muted">{importInfo.fileName} · {fmtDate(importInfo.createdAt)}{importInfo.note ? ' · ' + importInfo.note : ''}</span>
          )}
        </div>

        <div className="dash-kpis" aria-label="Fleet summary">
          <div className="kpi"><b>{c.total}</b><span>Total</span></div>
          <div className="kpi ok"><b>{c.withData}</b><span>Live</span></div>
          <button
            type="button"
            className={'kpi warn' + (filters.status === 'dead_bot' ? ' active' : '')}
            onClick={() => toggleFacet('status', 'dead_bot')}
            title="Click to filter dead_bot"
          >
            <b>{c.dead}</b><span>No response</span>
          </button>
          <button
            type="button"
            className={'kpi' + (c.offBaseline > 0 ? ' bad' : ' ok') + (filters.onlyOffBaseline ? ' active' : '')}
            onClick={() => setFilters((p) => ({ ...p, onlyOffBaseline: !p.onlyOffBaseline }))}
            title="Click to filter bots off Baseline 1.0"
          >
            <b>{c.offBaseline}</b><span>Off baseline</span>
          </button>
          {model.mismatches.length > 0 ? (
            <button
              type="button"
              className={'btn small' + (showMismatches ? ' primary' : '')}
              onClick={() => setShowMismatches((s) => !s)}
            >
              {showMismatches ? 'Hide mismatches' : `Mismatches (${model.mismatches.length})`}
            </button>
          ) : null}
        </div>

        <div className="actions">
          {previousId ? <Link className="btn small" href={'/history?from=' + previousId + '&to=' + importInfo.id}>Diff vs prev</Link> : null}
          <button type="button" className="small" onClick={onExport}>Download Excel</button>
        </div>
      </header>

      {c.unknown ? <Msg kind="err">{c.unknown} bots have an unknown type (api_version is not HTM or VTM).</Msg> : null}

      <div className="dash-split">
        <aside className="dash-bars" aria-label="Faceted fleet graphs">
          {FACETS.map((f) => (
            <div key={f.key} className="card bar-card">
              <Bars
                title={f.title}
                rows={facetRows[f.key]}
                selected={filters[f.key]}
                onSelect={(val) => toggleFacet(f.key, val)}
                compact
              />
            </div>
          ))}
        </aside>

        <section className="dash-main" aria-label="Bot list">
          <div className="dash-toolbar">
            <div className="dash-search-row">
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search ID, IP, model, VDA, map group…"
                aria-label="Search bots"
              />
              <span className="dash-count" aria-live="polite">
                <b>{visibleBots.length}</b> {visibleBots.length === 1 ? 'bot' : 'bots'} shown of <b>{model.bots.length}</b>
              </span>
              {activeChips.length > 0 ? (
                <button type="button" className="small" onClick={clearAll}>Clear filters</button>
              ) : null}
            </div>
            {activeChips.length > 0 ? (
              <div className="chips" aria-label="Active filters">
                {activeChips.map((ch) => (
                  <button key={ch.key} type="button" className="chip active-chip" onClick={ch.clear} title="Remove filter">
                    <span>{ch.label}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {showMismatches && model.mismatches.length > 0 ? (
            <div className="mismatch-drawer">
              <div className="mismatch-head">
                <b>App versions differing from baseline (HTM {nHtm} apps · VTM {nVtm} apps)</b>
                <button type="button" className="small" onClick={() => setShowMismatches(false)}>Close</button>
              </div>
              <div className="tablewrap mismatch-wrap">
                <table>
                  <thead><tr>{['Bot', 'Type', 'IP', 'Status', 'App', 'Baseline', 'Running'].map((l) => <th key={l}>{l}</th>)}</tr></thead>
                  <tbody>
                    {model.mismatches.map((m) => (
                      <tr key={m.type + m.id + m.app}>
                        <td className="bold"><Link href={'/bots/' + encodeURIComponent(m.id)}>{m.id}</Link></td>
                        <td>{m.type}</td><td>{m.ip}</td><td>{m.status}</td><td>{m.app}</td>
                        <td className="mono">{m.expected}</td><td className="bad mono">{m.found}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <BotTable bots={visibleBots} vdaMode={model.vdaMode} />
        </section>
      </div>
    </div>
  );
}
