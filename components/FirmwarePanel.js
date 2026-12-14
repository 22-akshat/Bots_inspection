'use client';
import { useMemo, useState } from 'react';

function pctLabel(pct) {
  return `${Math.round(pct)}%`;
}

export default function FirmwarePanel({
  typeFilter,
  stats,
  groupsData,
  fwFilters = {},
  fwBulkMode = '',
  selectedGroupIds = [],
  onToggleStatus,
  onToggleWrongVersion,
  onToggleAllWrongForComp,
  onToggleSelectWrongFw,
  onToggleSelectAllFw,
  onToggleGroup,
  onClearGroups,
  onClearAll,
}) {
  const [panelTab, setPanelTab] = useState('components');
  const [query, setQuery] = useState('');
  const [showOnlyMismatched, setShowOnlyMismatched] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);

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

  const hasFilters = Boolean(stats?.hasFilters);
  const totalReachable = stats?.totalReachable ?? 0;
  const matchedCount = stats?.matchedCount ?? totalReachable;
  const mismatchedCount = stats?.mismatchedComponents?.length ?? 0;
  const hasAnyWrong = Boolean((stats?.components || []).some((c) => c.wrongCount > 0));
  const allGroups = groupsData?.allGroups || [];
  const selectedGroupSet = useMemo(() => new Set(selectedGroupIds), [selectedGroupIds]);
  const matchedGroupBotsCount = useMemo(() => {
    if (selectedGroupIds.length === 0) return 0;
    const ids = new Set();
    for (const g of allGroups) {
      if (selectedGroupSet.has(g.id)) {
        for (const id of g.botIds) ids.add(id);
      }
    }
    return ids.size;
  }, [allGroups, selectedGroupIds, selectedGroupSet]);

  return (
    <aside className="v2-card fw-panel" aria-label={`${typeFilter} Firmware`}>
      <div className="fw-panel-head">
        <div className="fw-panel-title-wrap">
          <h2 className="fw-panel-title">{typeFilter} Firmware</h2>
          <span className={`v2-badge ${mismatchedCount > 0 ? 'b-bad' : 'b-ok'}`}>
            {mismatchedCount > 0 ? `${mismatchedCount} mismatched` : '✓ all match'}
          </span>
        </div>

        <button
          type="button"
          className="small fw-panel-collapse-btn"
          onClick={() => setMobileOpen((v) => !v)}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? '▴ Hide' : '▾ Show'}
        </button>
      </div>

      <div className={`fw-panel-collapsible${mobileOpen ? ' is-open' : ''}`}>
        <div className="fw-panel-tabs" role="tablist" aria-label="Firmware panel view">
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'components'}
            className={`fw-panel-tab${panelTab === 'components' ? ' active' : ''}`}
            onClick={() => setPanelTab('components')}
          >
            Components
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'groups'}
            className={`fw-panel-tab${panelTab === 'groups' ? ' active' : ''}`}
            onClick={() => setPanelTab('groups')}
          >
            Groups ({allGroups.length})
          </button>
        </div>

        {panelTab === 'groups' ? (
          <>
            <div className="fw-panel-controls">
              <div className="fw-panel-meta-row">
                <span className="fw-panel-match-text">
                  {selectedGroupIds.length > 0 ? (
                    <><strong>{matchedGroupBotsCount}</strong> {matchedGroupBotsCount === 1 ? 'bot' : 'bots'} match</>
                  ) : (
                    <>{groupsData?.groups?.length || 0} signature {groupsData?.groups?.length === 1 ? 'group' : 'groups'}</>
                  )}
                </span>
                <button
                  type="button"
                  className="small"
                  onClick={onClearGroups}
                  disabled={selectedGroupIds.length === 0}
                >
                  Clear all
                </button>
              </div>
            </div>

            <div className="fw-panel-body">
              <div className="fw-groups-list">
                {allGroups.map((g) => {
                  const isSelected = selectedGroupSet.has(g.id);
                  return (
                    <div
                      key={g.id}
                      role="button"
                      tabIndex={0}
                      className={`fw-group-card${isSelected ? ' selected' : ''}${g.isUnknown ? ' is-unknown' : ''}`}
                      data-fw-group={g.id}
                      onClick={() => onToggleGroup(g)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onToggleGroup(g);
                        }
                      }}
                    >
                      <div className="fw-group-head">
                        <span className="fw-group-title">
                          {isSelected ? <span aria-hidden="true">✓ </span> : null}
                          {g.id === 'group-1'
                            ? `Most common · ${g.count} ${g.count === 1 ? 'bot' : 'bots'}`
                            : `${g.name} · ${g.count} ${g.count === 1 ? 'bot' : 'bots'}`}
                        </span>
                        <div className="fw-group-badges">
                          {g.id === 'group-1' ? <span className="v2-badge b-unk">Group 1</span> : null}
                          {g.isBaseline ? <span className="v2-badge b-ok">Baseline match</span> : null}
                          {g.isUnknown ? <span className="v2-badge b-unk">dead / not reported</span> : null}
                        </div>
                      </div>

                      <div className="fw-group-bots" aria-label={`${g.name} bot IDs`}>
                        {(g.bots || []).map((b) => (
                          <span
                            key={b.id}
                            className={`mono fw-group-bot-pill${b.is_dead && b.has_cached_data ? ' is-cached' : ''}`}
                            title={b.is_dead && b.has_cached_data ? `Bot ${b.id} (cached #${b.stale_from?.importId})` : undefined}
                          >
                            {b.id}
                          </span>
                        ))}
                      </div>

                      {g.isUnknown ? (
                        <div className="fw-group-note muted">
                          {[
                            g.deadCount > 0 ? `${g.deadCount} dead` : null,
                            g.notReportedCount > 0 ? `${g.notReportedCount} not reported` : null,
                          ].filter(Boolean).join(' · ')}
                        </div>
                      ) : g.id === 'group-1' ? (
                        <div className="fw-group-diffs">
                          <div className="fw-group-note muted">
                            Baaki groups isse compare hote hain · Same FW on all {g.count} {g.count === 1 ? 'bot' : 'bots'}
                          </div>
                          {g.nrComponents?.length > 0 ? (
                            <div className="mono fw-group-diff-row fw-group-diff-nr" title={`not reported: ${g.nrComponents.join(', ')}`}>
                              not reported: {g.nrComponents.join(', ')}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <div className="fw-group-diffs">
                          <div className="fw-group-note muted">
                            Differs from Group 1 in {g.diffs.length} {g.diffs.length === 1 ? 'component' : 'components'} · Same FW on all {g.count} {g.count === 1 ? 'bot' : 'bots'}
                          </div>
                          {g.diffs.map((d) => (
                            <div
                              key={d.component}
                              className="mono fw-group-diff-row"
                              title={`${d.component}: ${d.version} (Group 1: ${d.group1Version})`}
                            >
                              <span className="fw-group-diff-comp">{d.component}:</span>{' '}
                              <span className={d.isNotReported ? 'fw-group-diff-nr' : 'fw-group-diff-ver'}>{d.version}</span>{' '}
                              <span className={d.isGroup1NotReported ? 'fw-group-diff-nr' : 'muted'}>(Group 1: {d.group1Version})</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <>
        <div className="fw-panel-controls">
          <input
            type="search"
            className="fw-panel-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search component..."
            aria-label="Search firmware component"
          />

          <div className="fw-panel-meta-row">
            <span className="fw-panel-match-text">
              {hasFilters ? (
                <><strong>{matchedCount}</strong> {matchedCount === 1 ? 'bot' : 'bots'} match</>
              ) : (
                <>{totalReachable} reachable {typeFilter}</>
              )}
            </span>

            <div className="fw-panel-actions">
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
                className={`small${fwBulkMode === 'wrong' && hasFilters ? ' primary' : ''}`}
                aria-pressed={fwBulkMode === 'wrong' && hasFilters}
                onClick={onToggleSelectWrongFw}
                disabled={!hasAnyWrong && fwBulkMode !== 'wrong'}
              >
                Select wrong FW
              </button>
              <button
                type="button"
                className={`small${fwBulkMode === 'all' && hasFilters ? ' primary' : ''}`}
                aria-pressed={fwBulkMode === 'all' && hasFilters}
                onClick={onToggleSelectAllFw}
                disabled={!(stats?.components?.length > 0) && fwBulkMode !== 'all'}
              >
                Select all FW
              </button>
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

        <div className="fw-panel-body">
          {visibleRows.length === 0 && collapsedAllMatch.length === 0 ? (
            <div className="muted" style={{ fontSize: 12.5, padding: '12px 2px' }}>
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

              if (c.isAllMatch && !okSelected) {
                return (
                  <button
                    key={c.component}
                    type="button"
                    className="fw-allmatch-row"
                    data-fw-comp={c.component}
                    onClick={() => onToggleStatus(c.component, 'ok')}
                    title={`${c.component} — exp: ${c.expected} (${c.okCount} ok). Click to filter.`}
                  >
                    <span className="mono fw-allmatch-name">{c.component}</span>
                    <span className="mono fw-allmatch-exp">✓ {c.expected}</span>
                    <span className="fw-allmatch-cnt">{c.okCount} ok</span>
                  </button>
                );
              }

              const countParts = [`${c.okCount} ok`, `${c.wrongCount} wrong`];
              if (c.notReportedCount > 0) countParts.push(`${c.notReportedCount} ?`);

              const showVersionOkSeg = c.versionOkCount > 0;
              const showAbsentOkSeg = c.absentOkCount > 0;
              const showWrongSeg = c.wrongCount > 0;
              const showNrSeg = c.notReportedCount > 0;

              const allWrongSelected =
                c.wrongVersions.length > 0 &&
                (sel.statuses.includes('wrong') || c.wrongVersions.every((vr) => sel.wrongVersions.includes(vr.version)));

              return (
                <div key={c.component} className="fw-comp-row" data-fw-comp={c.component}>
                  <div className="fw-comp-top">
                    <span className="mono fw-comp-name">{c.component}</span>
                    <span className="fw-comp-right">
                      <span className="fw-comp-counts">{countParts.join(' · ')}</span>
                      {c.wrongVersions.length > 0 ? (
                        <button
                          type="button"
                          className={`fw-comp-all-link${allWrongSelected ? ' active' : ''}`}
                          onClick={() => onToggleAllWrongForComp(c.component, c.wrongVersions)}
                          title={allWrongSelected ? `Unselect all wrong versions for ${c.component}` : `Select all wrong versions for ${c.component}`}
                        >
                          all
                        </button>
                      ) : null}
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
                          title={`${c.component}: ${c.wrongCount} bots wrong version (${pctLabel(c.wrongPct)}). Click to filter.`}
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

                  {c.totalCount > 0 ? (
                    <div className="fw-ver-list">
                      <button
                        type="button"
                        className={`fw-ver-line fw-ver-ok${okSelected ? ' selected' : ''}`}
                        onClick={() => onToggleStatus(c.component, 'ok')}
                        title={`Expected: ${c.expected} — ${c.okCount} ${c.okCount === 1 ? 'bot' : 'bots'}`}
                      >
                        <span className="mono fw-ver-text">✓ exp: {c.expected}</span>
                        <span className="fw-ver-cnt">{c.okCount} {c.okCount === 1 ? 'bot' : 'bots'}</span>
                      </button>

                      {c.wrongVersions.map((vr) => {
                        const verSelected = sel.wrongVersions.includes(vr.version);
                        return (
                          <button
                            key={vr.version}
                            type="button"
                            className={`fw-ver-line fw-ver-wrong${verSelected ? ' selected' : ''}`}
                            onClick={() => onToggleWrongVersion(c.component, vr.version)}
                            title={`${vr.version} — ${vr.count} ${vr.count === 1 ? 'bot' : 'bots'}`}
                          >
                            <span className="mono fw-ver-text">✕ {vr.version}</span>
                            <span className="fw-ver-cnt">— {vr.count} {vr.count === 1 ? 'bot' : 'bots'}</span>
                          </button>
                        );
                      })}

                      {c.notReportedCount > 0 ? (
                        <button
                          type="button"
                          className={`fw-ver-line fw-ver-nr${nrSelected ? ' selected' : ''}`}
                          onClick={() => onToggleStatus(c.component, 'notReported')}
                          title={`not reported — ${c.notReportedCount} ${c.notReportedCount === 1 ? 'bot' : 'bots'}`}
                        >
                          <span className="mono fw-ver-text">? not reported</span>
                          <span className="fw-ver-cnt">— {c.notReportedCount} {c.notReportedCount === 1 ? 'bot' : 'bots'}</span>
                        </button>
                      ) : null}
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
          </>
        )}
      </div>
    </aside>
  );
}
