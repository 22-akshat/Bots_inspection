'use client';
import { useEffect, useMemo, useRef, useState } from 'react';

function pctLabel(pct) {
  const rounded = Math.round(pct);
  return `${rounded}%`;
}

export default function FirmwareDrawer({
  open,
  typeFilter,
  stats,
  fwFilters = {},
  onToggleStatus,
  onToggleWrongVersion,
  onClearAll,
  onClose,
}) {
  const [query, setQuery] = useState('');
  const [showOnlyMismatched, setShowOnlyMismatched] = useState(true);
  const drawerRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    drawerRef.current?.focus();
    function onKey(e) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const q = query.trim().toLowerCase();

  const { visibleRows, collapsedAllMatch } = useMemo(() => {
    const all = stats?.components || [];
    const filteredByQuery = q
      ? all.filter((c) => c.component.toLowerCase().includes(q) || String(c.expected).toLowerCase().includes(q))
      : all;

    const visible = [];
    const collapsed = [];

    for (const c of filteredByQuery) {
      const sel = fwFilters[c.component];
      const hasActiveSel = Boolean(
        sel && ((sel.statuses && sel.statuses.length > 0) || (sel.wrongVersions && sel.wrongVersions.length > 0))
      );
      if (showOnlyMismatched && c.isAllMatch && !hasActiveSel) {
        collapsed.push(c);
      } else {
        visible.push(c);
      }
    }

    return { visibleRows: visible, collapsedAllMatch: collapsed };
  }, [stats, q, showOnlyMismatched, fwFilters]);

  if (!open) return null;

  const hasFilters = Boolean(stats?.hasFilters);
  const totalReachable = stats?.totalReachable ?? 0;
  const matchedCount = stats?.matchedCount ?? totalReachable;

  return (
    <>
      <div className="v2-backdrop" onClick={onClose} aria-hidden="true" />
      <aside
        ref={drawerRef}
        className="v2-drawer fw-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`${typeFilter} Firmware components`}
        tabIndex={-1}
      >
        <div className="fw-drawer-head">
          <div className="fw-drawer-title-wrap">
            <h2 className="fw-drawer-title">{typeFilter} Firmware</h2>
            <span className="v2-badge b-neu">{stats?.components?.length || 0} components</span>
          </div>
          <button
            type="button"
            className="small fw-drawer-close"
            onClick={onClose}
            aria-label="Close Firmware panel"
          >
            ✕
          </button>
        </div>

        <div className="fw-drawer-controls">
          <input
            type="search"
            className="fw-drawer-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search component..."
            aria-label="Search firmware component"
          />

          <div className="fw-drawer-meta-row">
            <span className="fw-drawer-match-text">
              {hasFilters ? (
                <><strong>{matchedCount}</strong> {matchedCount === 1 ? 'bot' : 'bots'} match</>
              ) : (
                <>{totalReachable} reachable {typeFilter} bots</>
              )}
            </span>

            <div className="fw-drawer-actions">
              <label className="v2-chk fw-mismatch-toggle">
                <input
                  type="checkbox"
                  checked={showOnlyMismatched}
                  onChange={(e) => setShowOnlyMismatched(e.target.checked)}
                />
                <span>Show only mismatched</span>
              </label>
              <button
                type="button"
                className="small"
                onClick={onClearAll}
                disabled={!hasFilters}
              >
                Clear all
              </button>
            </div>
          </div>
        </div>

        <div className="fw-drawer-body">
          {visibleRows.length === 0 && collapsedAllMatch.length === 0 ? (
            <div className="muted" style={{ fontSize: 13, padding: '16px 4px' }}>
              No firmware components match &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : null}

          {visibleRows.length === 0 && collapsedAllMatch.length > 0 ? (
            <div className="fw-all-ok-banner">
              <span aria-hidden="true">✓</span>
              <span>All {collapsedAllMatch.length} components match expected versions.</span>
            </div>
          ) : null}

          <div className="fw-comp-list">
            {visibleRows.map((c) => {
              const sel = fwFilters[c.component] || { statuses: [], wrongVersions: [] };
              const okSelected = sel.statuses.includes('ok');
              const wrongSelected = sel.statuses.includes('wrong') || sel.wrongVersions.length > 0;
              const nrSelected = sel.statuses.includes('notReported');

              const countParts = [`${c.okCount} ok`, `${c.wrongCount} wrong`];
              if (c.notReportedCount > 0) countParts.push(`${c.notReportedCount} ?`);

              const showVersionOkSeg = c.versionOkCount > 0;
              const showAbsentOkSeg = c.absentOkCount > 0;
              const showWrongSeg = c.wrongCount > 0;
              const showNrSeg = c.notReportedCount > 0;

              return (
                <div key={c.component} className="fw-comp-row" data-fw-comp={c.component}>
                  <div className="fw-comp-top">
                    <div className="fw-comp-name-wrap">
                      <span className="mono fw-comp-name">{c.component}</span>
                      <span className="mono muted fw-comp-exp" title={`Expected: ${c.expected}`}>
                        exp: {c.expected}
                      </span>
                    </div>
                    <span className="fw-comp-counts">
                      {c.isAllMatch ? (
                        <span className="fw-all-match-tag">✓ all match ({c.okCount})</span>
                      ) : (
                        countParts.join(' · ')
                      )}
                    </span>
                  </div>

                  {c.totalCount === 0 ? (
                    <div className="fw-bar-empty muted">No bots in current cross-filter</div>
                  ) : (
                    <div className="fw-bar-track" role="group" aria-label={`${c.component} version breakdown`}>
                      {showVersionOkSeg ? (
                        <button
                          type="button"
                          className={`fw-bar-seg fw-seg-ok${okSelected ? ' selected' : ''}`}
                          style={{ flexGrow: c.versionOkCount }}
                          onClick={() => onToggleStatus(c.component, 'ok')}
                          title={`${c.component}: ${c.versionOkCount} bots matching (${pctLabel(c.versionOkPct)}). Click to filter.`}
                        >
                          {c.versionOkPct >= 9 ? (
                            <span className="fw-seg-label">{okSelected ? '✓ ' : ''}{pctLabel(c.versionOkPct)}</span>
                          ) : (okSelected ? <span className="fw-seg-label">✓</span> : null)}
                        </button>
                      ) : null}

                      {showAbsentOkSeg ? (
                        <button
                          type="button"
                          className={`fw-bar-seg fw-seg-absent${okSelected ? ' selected' : ''}`}
                          style={{ flexGrow: c.absentOkCount }}
                          onClick={() => onToggleStatus(c.component, 'ok')}
                          title={`${c.component}: ${c.absentOkCount} bots absent as expected (${pctLabel(c.absentOkPct)}). Click to filter.`}
                        >
                          {c.absentOkPct >= 9 ? (
                            <span className="fw-seg-label">{okSelected ? '✓ ' : ''}{pctLabel(c.absentOkPct)}</span>
                          ) : (okSelected ? <span className="fw-seg-label">✓</span> : null)}
                        </button>
                      ) : null}

                      {showWrongSeg ? (
                        <button
                          type="button"
                          className={`fw-bar-seg fw-seg-wrong${wrongSelected ? ' selected' : ''}`}
                          style={{ flexGrow: c.wrongCount }}
                          onClick={() => onToggleStatus(c.component, 'wrong')}
                          title={`${c.component}: ${c.wrongCount} bots wrong version (${pctLabel(c.wrongPct)}). Click to filter & see versions.`}
                        >
                          {c.wrongPct >= 9 ? (
                            <span className="fw-seg-label">{wrongSelected ? '✓ ' : ''}{pctLabel(c.wrongPct)}</span>
                          ) : (wrongSelected ? <span className="fw-seg-label">✓</span> : null)}
                        </button>
                      ) : null}

                      {showNrSeg ? (
                        <button
                          type="button"
                          className={`fw-bar-seg fw-seg-nr${nrSelected ? ' selected' : ''}`}
                          style={{ flexGrow: c.notReportedCount }}
                          onClick={() => onToggleStatus(c.component, 'notReported')}
                          title={`${c.component}: ${c.notReportedCount} bots not reported (${pctLabel(c.notReportedPct)}). Click to filter.`}
                        >
                          {c.notReportedPct >= 9 ? (
                            <span className="fw-seg-label">{nrSelected ? '✓ ' : ''}{pctLabel(c.notReportedPct)}</span>
                          ) : (nrSelected ? <span className="fw-seg-label">✓</span> : null)}
                        </button>
                      ) : null}
                    </div>
                  )}

                  {wrongSelected && c.wrongVersions.length > 0 ? (
                    <div className="fw-wrong-sublist" role="list" aria-label={`${c.component} wrong versions`}>
                      {c.wrongVersions.map((vr) => {
                        const verSelected = sel.wrongVersions.includes(vr.version);
                        return (
                          <button
                            key={vr.version}
                            type="button"
                            role="listitem"
                            className={`fw-wrong-ver-btn${verSelected ? ' selected' : ''}`}
                            onClick={() => onToggleWrongVersion(c.component, vr.version)}
                            title={`${vr.version} — ${vr.count} ${vr.count === 1 ? 'bot' : 'bots'}. Click to filter.`}
                          >
                            <span className="mono fw-wrong-ver-str">
                              {verSelected ? '✓ ' : ''}{vr.version}
                            </span>
                            <span className="fw-wrong-ver-cnt">
                              {vr.count} {vr.count === 1 ? 'bot' : 'bots'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {collapsedAllMatch.length > 0 ? (
            <button
              type="button"
              className="fw-collapsed-bar"
              onClick={() => setShowOnlyMismatched(false)}
              title="Click to expand all matching components"
            >
              <span>✓ {collapsedAllMatch.length} components — all match</span>
              <span className="fw-collapsed-action">Show all</span>
            </button>
          ) : null}
        </div>
      </aside>
    </>
  );
}
