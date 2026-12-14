'use client';
import { healthCardDomId } from '@/lib/health-rules';

function CornerArrowIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17 17 7" />
      <path d="M8 7h9v9" />
    </svg>
  );
}

export default function HealthStrip({
  health,
  activeHealthFilterKey = '',
  activeChartIds = new Set(),
  onClickCheckChip,
  onSelectBot,
  onFilterReachableInTable = null,
  onFilterDeadInTable = null,
  onFilterNotReportedInTable = null,
  onClearHealthFilter = null,
}) {
  if (!health) return null;

  const { typeFilter, totalCount, reachableCount, deadBots, deadCount, checks } = health;

  const notReportedBotsSet = new Set();
  for (const chk of checks || []) {
    for (const id of chk.notReportedBotIds || []) {
      notReportedBotsSet.add(id);
    }
  }
  const notReportedCount = notReportedBotsSet.size;

  const statCards = [
    {
      key: 'stat-reachable',
      label: 'Reachable',
      value: reachableCount,
      sub: `of ${totalCount} ${typeFilter}`,
      tone: reachableCount > 0 ? 'tone-ok' : 'tone-unk',
      active: activeHealthFilterKey === 'stat-reachable',
      onClick: onFilterReachableInTable,
      title: `Filter table to ${reachableCount} reachable ${typeFilter} bots`,
    },
    {
      key: 'dead-only',
      label: 'Dead',
      value: deadCount,
      sub: deadCount > 0 ? 'offline / SSH fail' : 'none offline',
      tone: 'tone-unk',
      active: activeChartIds.has('dead-only'),
      onClick: onFilterDeadInTable,
      title: `Filter table to ${deadCount} dead ${typeFilter} bots`,
    },
    {
      key: 'stat-not-reported',
      label: 'Not reported',
      value: notReportedCount,
      sub: notReportedCount > 0 ? '? missing fields' : '✓ complete',
      tone: notReportedCount > 0 ? 'tone-warn' : 'tone-ok',
      active: activeHealthFilterKey === 'stat-not-reported',
      onClick: onFilterNotReportedInTable,
      title: `Filter table to ${notReportedCount} bots with not-reported checks`,
    },
  ];

  return (
    <section className="hs-shell" aria-label={`${typeFilter} Fleet overview`}>
      {/* 1. HERO OVERVIEW CARD + 3 STAT CARDS */}
      <div className="hs-hero-grid">
        <div className="hs-hero-card">
          <div className="hs-hero-top">
            <span className="hs-hero-eyebrow">
              <span>{typeFilter} · Fleet overview</span>
            </span>

            {activeHealthFilterKey && onClearHealthFilter ? (
              <button type="button" className="hs-hero-clear-btn" onClick={onClearHealthFilter}>
                Clear check filter
              </button>
            ) : null}
          </div>

          <div className="hs-hero-body">
            <h2 className="hs-hero-headline">{reachableCount} / {totalCount} reachable</h2>
            <div className="hs-hero-meta">
              <span>{deadCount} dead</span>
            </div>
          </div>
        </div>

        <div className="hs-stat-grid">
          {statCards.map((sc) => (
            <button
              key={sc.key}
              type="button"
              className={`hs-stat-card${sc.active ? ' active' : ''}`}
              onClick={sc.onClick || undefined}
              title={sc.title}
            >
              <div className="hs-stat-top">
                <span className="hs-stat-label">{sc.label}</span>
                <span className="hs-stat-arrow" aria-hidden="true">
                  <CornerArrowIcon />
                </span>
              </div>
              <div className="hs-stat-val-row">
                <strong className={`hs-stat-val ${sc.tone}`}>{sc.value}</strong>
              </div>
              <span className="hs-stat-sub">{sc.sub}</span>
            </button>
          ))}
        </div>
      </div>

      {/* 2. CHECK CHIPS PILL ROW */}
      <div className="hs-chips-bar">
        <div className="hs-chips-row" role="list" aria-label={`${typeFilter} health checks`}>
          {checks.map((chk) => {
            const isFail = chk.state === 'fail';
            const isNr = chk.state === 'not_reported';
            const chipCls = isFail ? 'hs-chip-bad' : (isNr ? 'hs-chip-warn' : 'hs-chip-ok');
            const filterStatus = isFail ? 'fail' : (isNr ? 'not_reported' : 'ok');
            const filterKey = `health-${chk.key}-${filterStatus}`;
            const isSelected = activeHealthFilterKey === filterKey;

            const statusBadge = isFail
              ? `✕ ${chk.failCount}`
              : (isNr ? `? ${chk.notReportedCount}` : '✓');

            const tipParts = [`${chk.label}: ${chk.passCount} pass`];
            if (chk.failCount > 0) tipParts.push(`${chk.failCount} fail`);
            if (chk.notReportedCount > 0) tipParts.push(`${chk.notReportedCount} not reported`);
            tipParts.push('click to scroll to chart & spotlight columns in table');

            return (
              <button
                key={chk.key}
                type="button"
                role="listitem"
                className={`hs-chip ${chipCls}${isSelected ? ' selected' : ''}`}
                title={tipParts.join(' · ')}
                onClick={() => onClickCheckChip({
                  check: chk,
                  filterStatus,
                  filterKey,
                  chartDomId: healthCardDomId(typeFilter, chk.cardKey),
                })}
              >
                <span className="hs-chip-label">{chk.label}</span>
                <span className="hs-chip-stat">{statusBadge}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. DEAD BOTS CARD */}
      <div className="hs-dead-card" role="region" aria-label={`Dead ${typeFilter} bots`}>
        <div className="hs-dead-head">
          <div className="hs-dead-title-wrap">
            <span className="hs-dead-title">Dead bots</span>
            <span className="v2-badge b-unk">— {deadCount}</span>
          </div>
          {deadCount > 0 && onFilterDeadInTable ? (
            <button type="button" className="small" onClick={onFilterDeadInTable}>
              Filter in table
            </button>
          ) : null}
        </div>

        <div className="hs-dead-body">
          {deadCount === 0 ? (
            <div className="muted" style={{ fontSize: 12.5 }}>No dead {typeFilter} bots in this snapshot.</div>
          ) : (
            <>
              <div className="muted" style={{ fontSize: 12 }}>
                Excluded from reachable telemetry checks
              </div>
              <div className="hs-dead-grid">
                {deadBots.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className="hs-dead-bot-btn"
                    onClick={() => onSelectBot(b.id)}
                    title={`Open bot ${b.id} details`}
                  >
                    <span className="mono bold">Bot {b.id}</span>
                    <span className="mono muted" style={{ fontSize: 11 }}>{b.ip || 'unknown'}</span>
                    <span className="v2-badge b-unk" style={{ fontSize: 10.5, padding: '1px 6px' }}>
                      {b.has_cached_data ? `cached #${b.stale_from.importId}` : 'dead_bot'}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
