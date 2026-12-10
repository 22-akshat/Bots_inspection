'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useBaselines } from './BaselineContext';
import { BotDetailDrawer } from './BotDrawer';
import { distributions } from '@/lib/analysis';
import {
  DEFAULT_VISIBLE_COLUMNS,
  analyzeFleetV2,
  compareIds,
  computeComplianceSummary,
  computeKpisV2,
} from '@/lib/fleet-v2';
import { fmtDate } from '@/lib/useApi';

function badge(text, cls, title = '') {
  return <span className={`v2-badge ${cls}`} title={title || undefined}>{text}</span>;
}

function buildBotsUrl(paramsObj, importId, isLatest) {
  const sp = new URLSearchParams();
  if (importId && !isLatest) sp.set('import', String(importId));
  for (const [k, v] of Object.entries(paramsObj || {})) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  const q = sp.toString();
  return q ? `/bots?${q}` : '/bots';
}

function statusFillClass(status) {
  const low = String(status || '').toLowerCase();
  if (low === 'ready') return 'f-ok';
  if (low === 'dead_bot' || low === 'error' || low === 'dead') return 'f-crit';
  if (low === 'processing' || low === 'charging' || low === 'working') return 'f-ok';
  return 'f-warn';
}

export default function FleetSummaryView({
  records,
  importInfo,
  imports = [],
  selectedImportId = '',
  isLatestSelected = true,
  onSelectImport = null,
  previousId = null,
  model = null,
  baselines = null,
  extraColumns = [],
  onExport = null,
}) {
  const { selectedBaseline } = useBaselines();
  const [typeFilter, setTypeFilter] = useState('HTM');
  const [selectedBotId, setSelectedBotId] = useState(null);

  const fleet = useMemo(
    () => analyzeFleetV2(records || [], {
      baseline: selectedBaseline,
      importCreatedAt: importInfo?.createdAt,
    }),
    [records, selectedBaseline, importInfo?.createdAt]
  );

  const dist = useMemo(
    () => (model && baselines ? distributions(model, baselines, extraColumns) : null),
    [model, baselines, extraColumns]
  );

  const typeCounts = useMemo(() => {
    let htm = 0;
    let vtm = 0;
    for (const b of fleet.bots) {
      if (b.type === 'HTM') htm++;
      else if (b.type === 'VTM') vtm++;
    }
    return { total: fleet.bots.length, htm, vtm };
  }, [fleet.bots]);

  const typeBots = useMemo(
    () => fleet.bots.filter((b) => b.type === typeFilter),
    [fleet.bots, typeFilter]
  );

  const kpis = useMemo(() => computeKpisV2(typeBots), [typeBots]);
  const compSummary = useMemo(() => computeComplianceSummary(typeBots), [typeBots]);
  const alertsCount = useMemo(() => typeBots.filter((b) => b.alert_count > 0).length, [typeBots]);

  // VDA vertical bars strictly from lib/analysis.js distributions(model, ...).vda[typeFilter]
  const vdaBars = useMemo(() => {
    const rows = dist?.vda?.[typeFilter] || [];
    const maxCount = Math.max(1, ...rows.map((r) => r.count));
    const majorityCount = rows[0]?.count || 0;
    return {
      items: rows.map((r) => ({
        version: r.value,
        count: r.count,
        heightPct: Math.max(4, Math.round((r.count / maxCount) * 100)),
        isMajor: r.count === majorityCount && majorityCount > 0,
      })),
      maxCount,
      midTick: Math.round(maxCount / 2),
      totalLive: rows.reduce((s, r) => s + r.count, 0),
    };
  }, [dist, typeFilter]);

  // Status split from lib/analysis.js distributions(model, ...).status[typeFilter]
  const statusRows = useMemo(() => {
    const rows = dist?.status?.[typeFilter] || [];
    const max = Math.max(1, ...rows.map((r) => r.count));
    return rows.map((r) => ({
      status: r.value,
      count: r.count,
      pct: Math.max(4, Math.round((r.count / max) * 100)),
      fillCls: statusFillClass(r.value),
    }));
  }, [dist, typeFilter]);

  // FW wrong components scoped strictly to typeFilter
  const fwBars = useMemo(() => {
    const map = new Map();
    for (const b of typeBots) {
      if (b.no_live_data) continue;
      for (const df of (b.fw_wrong_diffs || [])) {
        if (!map.has(df.component)) {
          map.set(df.component, { count: 0, expectedSet: new Set() });
        }
        const entry = map.get(df.component);
        entry.count++;
        entry.expectedSet.add(df.usual);
      }
    }
    const items = [...map.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
    const max = Math.max(1, ...items.map((x) => x[1].count));
    return items.map(([component, info]) => ({
      component,
      count: info.count,
      pct: Math.max(4, Math.round((info.count / max) * 100)),
      expected: [...info.expectedSet].join(' / '),
    }));
  }, [typeBots]);

  // Compliance donut slices scoped strictly to typeFilter
  const donut = useMemo(() => {
    const noData = typeBots.filter((b) => b.no_live_data).length;
    const match = compSummary.fullyMatching;
    const mismatch = compSummary.withMismatch;
    const unknown = compSummary.withUnknown;
    const total = Math.max(1, typeBots.length);
    const segments = [
      { key: 'match', label: 'Match', count: match, color: 'var(--ok)', href: buildBotsUrl({ type: typeFilter, tab: 'compliance', comp: 'match' }, selectedImportId, isLatestSelected) },
      { key: 'mismatch', label: 'Mismatch', count: mismatch, color: 'var(--crit)', href: buildBotsUrl({ type: typeFilter, tab: 'compliance', comp: 'mismatch' }, selectedImportId, isLatestSelected) },
      { key: 'unknown', label: 'Unknown', count: unknown, color: 'var(--warn)', href: buildBotsUrl({ type: typeFilter, tab: 'compliance', comp: 'unknown' }, selectedImportId, isLatestSelected) },
      { key: 'nodata', label: 'No data', count: noData, color: 'var(--unk)', href: buildBotsUrl({ type: typeFilter, tab: 'compliance', comp: 'nodata' }, selectedImportId, isLatestSelected) },
    ];
    const radius = 42;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const arcs = segments.filter((s) => s.count > 0).map((s) => {
      const len = (s.count / total) * circumference;
      const arc = { ...s, len, offset };
      offset += len;
      return arc;
    });
    const matchPct = typeBots.length ? Math.round((match / typeBots.length) * 100) : 0;
    return { radius, circumference, arcs, segments, matchPct, total: typeBots.length };
  }, [typeBots, compSummary, typeFilter, selectedImportId, isLatestSelected]);

  // Needs attention: dead bots + FW mismatch bots (top 10) for selected type
  const attentionList = useMemo(() => {
    const list = typeBots
      .filter((b) => b.is_dead || b.fw_diff_count > 0)
      .sort((a, b) => {
        if (a.is_dead !== b.is_dead) return a.is_dead ? -1 : 1;
        if (a.fw_diff_count !== b.fw_diff_count) return b.fw_diff_count - a.fw_diff_count;
        return compareIds(a.id, b.id);
      });
    return { total: list.length, top: list.slice(0, 10) };
  }, [typeBots]);

  const selectedBot = useMemo(
    () => (selectedBotId ? fleet.bots.find((b) => b.id === selectedBotId) || null : null),
    [fleet.bots, selectedBotId]
  );

  const exportCols = useMemo(() => {
    const catalog = fleet.getColumnsForType(typeFilter);
    const map = new Map(catalog.map((c) => [c.name, c]));
    const cols = DEFAULT_VISIBLE_COLUMNS.filter((c) => c === 'id' || map.has(c));
    if (!cols.includes('id')) cols.unshift('id');
    return { cols, map };
  }, [fleet, typeFilter]);

  const mkBots = (extra) => buildBotsUrl({ type: typeFilter, ...extra }, selectedImportId, isLatestSelected);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Top bar: HTM/VTM toggle, import selector, Diff, Excel */}
      <section className="v2-filter-bar">
        <div className="v2-seg" role="group" aria-label="Bot type filter">
          <button type="button" className={typeFilter === 'HTM' ? 'active' : ''} onClick={() => setTypeFilter('HTM')}>HTM ({typeCounts.htm})</button>
          <button type="button" className={typeFilter === 'VTM' ? 'active' : ''} onClick={() => setTypeFilter('VTM')}>VTM ({typeCounts.vtm})</button>
        </div>

        <Link className="btn small" href={mkBots({})}>Open {typeFilter} table &rarr;</Link>

        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {imports && onSelectImport ? (
            <select
              value={selectedImportId || ''}
              onChange={(e) => onSelectImport(e.target.value)}
              aria-label="Choose saved import"
              style={{ maxWidth: 240 }}
            >
              {imports.map((i) => <option key={i.id} value={i.id}>#{i.id} · {i.fileName} · {fmtDate(i.createdAt)}</option>)}
            </select>
          ) : (
            <span className="muted">{importInfo.fileName} · {fmtDate(importInfo.createdAt)}</span>
          )}
          {previousId ? <Link className="btn small" href={`/history?from=${previousId}&to=${importInfo.id}`}>Diff</Link> : null}
          {onExport ? (
            <button
              type="button"
              className="small"
              onClick={() => onExport({
                activeType: typeFilter,
                visibleCols: exportCols.cols,
                colLabels: Object.fromEntries(exportCols.cols.map((c) => [c, exportCols.map.get(c)?.label || c])),
                bots: typeBots,
                getCellText: (bot, col) => (col in bot && col !== 'raw_row' ? bot[col] : (bot.raw_row?.[col] ?? '')),
              })}
            >
              Excel
            </button>
          ) : null}
        </div>
      </section>

      {/* 7 Clickable Summary Cards */}
      <section className="sum-kpi-grid" aria-label="Fleet summary cards">
        <Link className="sum-kpi-card" href={mkBots({})}>
          <div className="v2-kpi-label">Total bots</div>
          <div className="v2-kpi-val">{kpis.total}</div>
          <div className="v2-kpi-sub">{typeFilter} fleet</div>
        </Link>

        <Link className="sum-kpi-card" href={mkBots({ reach: 'reachable' })}>
          <div className="v2-kpi-label">Reachable</div>
          <div className="v2-kpi-val" style={{ color: 'var(--ok)' }}>{kpis.reachable}</div>
          <div className="v2-kpi-sub">{kpis.total ? `${Math.round((kpis.reachable / kpis.total) * 100)}% online` : '—'}</div>
        </Link>

        <Link className="sum-kpi-card" href={mkBots({ reach: 'dead' })}>
          <div className="v2-kpi-label">Dead</div>
          <div className="v2-kpi-val" style={{ color: kpis.dead ? 'var(--crit)' : 'var(--ok)' }}>{kpis.dead}</div>
          <div className="v2-kpi-sub">SSH failed</div>
        </Link>

        <Link className="sum-kpi-card" href={mkBots({ fwDiffers: '1' })}>
          <div className="v2-kpi-label">FW differs</div>
          <div className="v2-kpi-val" style={{ color: kpis.fw_wrong ? 'var(--crit)' : 'var(--ok)' }}>{kpis.fw_wrong}</div>
          <div className="v2-kpi-sub">
            {badge(`wrong: ${kpis.fw_wrong}`, kpis.fw_wrong ? 'b-bad' : 'b-ok')}
            {badge(`unk: ${kpis.fw_unknown}`, kpis.fw_unknown ? 'b-warn' : 'b-neu')}
          </div>
        </Link>

        <Link className="sum-kpi-card" href={mkBots({ mapUnusual: '1' })}>
          <div className="v2-kpi-label">Map not usual</div>
          <div className="v2-kpi-val" style={{ color: kpis.map_unusual ? 'var(--crit)' : 'var(--ok)' }}>{kpis.map_unusual}</div>
          <div className="v2-kpi-sub">per-type md5 check</div>
        </Link>

        <Link className="sum-kpi-card" href={mkBots({ plc: 'yes' })}>
          <div className="v2-kpi-label">PLC configured</div>
          <div className="v2-kpi-val" style={{ color: 'var(--ok)' }}>{kpis.plc_yes}</div>
          <div className="v2-kpi-sub">
            {badge(`no: ${kpis.plc_no}`, kpis.plc_no ? 'b-bad' : 'b-ok')}
            {badge(`other: ${kpis.plc_other}`, 'b-unk')}
          </div>
        </Link>

        <Link className="sum-kpi-card" href={mkBots({ alerts: '1', tab: 'alerts' })}>
          <div className="v2-kpi-label">Alerts</div>
          <div className="v2-kpi-val" style={{ color: alertsCount ? 'var(--crit)' : 'var(--ok)' }}>{alertsCount}</div>
          <div className="v2-kpi-sub">bots needing check</div>
        </Link>
      </section>

      {/* VDA Versions VERTICAL Bar Graph (from lib/analysis.js distributions) */}
      <section className="v2-card" aria-label="VDA version distribution">
        <div className="v2-card-head">
          <div className="v2-card-title">
            VDA versions ({typeFilter})
            {badge(`${vdaBars.totalLive} with data`, 'b-neu')}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }} className="muted">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span className="bs-dot bs-dot-green" /> Most common</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span className="bs-dot" style={{ background: 'var(--crit)' }} /> Different</span>
            <span>· Click a bar to filter table</span>
          </div>
        </div>
        {vdaBars.items.length === 0 ? (
          <div className="v2-chart-body muted">No VDA version data for {typeFilter}.</div>
        ) : (
          <div className="vda-vchart">
            <div className="vda-yaxis" aria-hidden="true">
              <span>{vdaBars.maxCount}</span>
              <span>{vdaBars.midTick}</span>
              <span>0</span>
            </div>
            <div className="vda-plot-wrap">
              <div className="vda-plot">
                <div className="vda-grid-line" style={{ top: '24px' }} />
                <div className="vda-grid-line" style={{ top: 'calc(24px + (100% - 58px) / 2)' }} />
                {vdaBars.items.map((bar) => (
                  <Link
                    key={bar.version}
                    href={mkBots({ vda: bar.version })}
                    className="vda-bar-col"
                    title={`${bar.version}: ${bar.count} ${typeFilter} bot(s) — click to view in table`}
                  >
                    <span className="vda-bar-count">{bar.count}</span>
                    <div
                      className={`vda-bar-rect ${bar.isMajor ? 'is-major' : 'is-other'}`}
                      style={{ height: `${bar.heightPct}%` }}
                    />
                    <span className="vda-bar-xlabel mono">{bar.version}</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Smaller charts: Status split | FW wrong components | Compliance donut */}
      <section className="sum-mini-grid">
        <div className="v2-card">
          <div className="v2-card-head">
            <div className="v2-card-title">Status split ({typeFilter})</div>
            {badge(`${kpis.total} total`, 'b-neu')}
          </div>
          <div className="v2-chart-body">
            {statusRows.length === 0 ? (
              <div className="muted">No status data.</div>
            ) : statusRows.map((row) => (
              <Link
                key={row.status}
                href={mkBots({ status: row.status })}
                className="v2-bar-row clickable"
                style={{ textDecoration: 'none' }}
                title={`Filter table by status ${row.status}`}
              >
                <div className="v2-bar-label mono">{row.status}</div>
                <div className="v2-bar-track"><div className={`v2-bar-fill ${row.fillCls}`} style={{ width: `${row.pct}%` }} /></div>
                <div className="v2-bar-val"><strong>{row.count}</strong></div>
              </Link>
            ))}
          </div>
        </div>

        <div className="v2-card">
          <div className="v2-card-head">
            <div className="v2-card-title">FW wrong components ({typeFilter})</div>
            {badge(`${fwBars.length} comp${fwBars.length === 1 ? '' : 's'}`, fwBars.length ? 'b-bad' : 'b-ok')}
          </div>
          <div className="v2-chart-body" style={{ maxHeight: 260, overflowY: 'auto' }}>
            {fwBars.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--ok)', fontWeight: 600 }}>All checked FW components match baseline.</div>
            ) : fwBars.map((bar) => (
              <Link
                key={bar.component}
                href={mkBots({ fwComp: bar.component })}
                className="v2-bar-row clickable"
                style={{ textDecoration: 'none' }}
                title={`Baseline: ${bar.expected} — click to filter table`}
              >
                <div className="v2-bar-label mono">{bar.component}</div>
                <div className="v2-bar-track"><div className="v2-bar-fill f-crit" style={{ width: `${bar.pct}%` }} /></div>
                <div className="v2-bar-val"><strong>{bar.count}</strong></div>
              </Link>
            ))}
          </div>
        </div>

        <div className="v2-card">
          <div className="v2-card-head">
            <div className="v2-card-title">Compliance ({typeFilter})</div>
            {badge(`${donut.matchPct}% match`, compSummary.withMismatch ? 'b-bad' : 'b-ok')}
          </div>
          <div className="sum-donut-wrap">
            <svg width="112" height="112" viewBox="0 0 112 112" role="img" aria-label={`Compliance donut: ${donut.matchPct}% match`}>
              <circle cx="56" cy="56" r={donut.radius} fill="none" stroke="var(--surface-2)" strokeWidth="14" />
              <g transform="rotate(-90 56 56)">
                {donut.arcs.map((a) => (
                  <circle
                    key={a.key}
                    cx="56"
                    cy="56"
                    r={donut.radius}
                    fill="none"
                    stroke={a.color}
                    strokeWidth="14"
                    strokeDasharray={`${a.len} ${donut.circumference}`}
                    strokeDashoffset={-a.offset}
                  />
                ))}
              </g>
              <text x="56" y="53" textAnchor="middle" fill="var(--fg)" fontSize="18" fontWeight="700">{donut.matchPct}%</text>
              <text x="56" y="69" textAnchor="middle" fill="var(--muted)" fontSize="10.5">match</text>
            </svg>

            <div className="sum-donut-legend">
              {donut.segments.map((s) => (
                <Link key={s.key} href={s.href} className="sum-legend-item">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <span className="sum-legend-dot" style={{ background: s.color }} />
                    <span>{s.label}</span>
                  </span>
                  <strong className="mono">{s.count}</strong>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Needs attention: top 10 dead bots & FW mismatch bots */}
      <section className="v2-card" aria-label="Bots needing attention">
        <div className="v2-card-head">
          <div className="v2-card-title">
            Needs attention ({typeFilter})
            {badge(String(attentionList.total), attentionList.total ? 'b-bad' : 'b-ok')}
          </div>
          <Link className="btn small" href={mkBots({ alerts: '1', tab: 'alerts' })}>
            View all ({alertsCount}) &rarr;
          </Link>
        </div>

        {attentionList.top.length === 0 ? (
          <div className="v2-chart-body" style={{ color: 'var(--ok)', fontWeight: 600 }}>
            No dead bots or FW mismatches in {typeFilter}.
          </div>
        ) : (
          <div>
            {attentionList.top.map((b) => (
              <button
                key={b.id}
                type="button"
                className="sum-attn-row"
                onClick={() => setSelectedBotId(b.id)}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                  <strong className="mono">{b.id}</strong>
                  <span className="mono muted" style={{ fontSize: 12 }}>{b.ip}</span>
                  <span className="mono muted" style={{ fontSize: 12 }}>VDA: {b.vda_version}</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  {b.is_dead ? badge(b.has_cached_data ? `dead_bot (cached #${b.stale_from.importId})` : 'dead_bot', 'b-bad') : null}
                  {b.fw_diff_count > 0 ? badge(`FW: ${b.fw_diff_count} differ (${b.fw_diff_components.slice(0, 2).join(', ')})`, 'b-warn') : null}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      <BotDetailDrawer
        bot={selectedBot}
        fleetBots={fleet.bots}
        baselines={fleet.baselines}
        baselineName={selectedBaseline?.name}
        collectionTzOffsetMs={fleet.collection_tz_offset_ms}
        importsCount={imports ? imports.length : 0}
        onClose={() => setSelectedBotId(null)}
      />
    </div>
  );
}
