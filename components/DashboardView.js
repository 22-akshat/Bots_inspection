'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useBaselines } from './BaselineContext';
import { BotDetailDrawer } from './BotDrawer';
import FleetSummarySection from './FleetSummarySection';
import InlineColumnsPanel from './InlineColumnsPanel';
import { distributions } from '@/lib/analysis';
import { FW_VERSIONS_PREFIX } from '@/lib/constants';
import { DEFAULT_LOCAL_THRESHOLDS } from '@/lib/column-meta';
import {
  CHECK_META,
  DEFAULT_VISIBLE_COLUMNS,
  analyzeFleetV2,
  compareIds,
  computeComplianceSummary,
} from '@/lib/fleet-v2';
import { downloadBlob } from '@/lib/download';
import { fmtDate } from '@/lib/useApi';

const LS_COLS_PREFIX = 'visibleColumns_v2.';
const LEGACY_COLS_KEYS = ['bfc_next_visible_cols_v2', 'visibleColumns.HTM', 'visibleColumns.VTM'];
const LS_DISK_KEY = 'bfc_disk_thresh_v2';
const LS_RAM_KEY = 'bfc_ram_thresh_v2';
const LS_THRESH_KEY = 'bfc_thresholds_v2';
const LS_THRESH_PREFIX = 'bfc_thresholds_v2.';

function badge(text, cls, title = '') {
  return <span className={`v2-badge ${cls}`} title={title || undefined}>{text}</span>;
}

function complianceCellBadge(check) {
  if (!check) return badge('— No data', 'b-unk');
  if (check.status === 'match') {
    return (
      <span className="v2-badge b-ok" title={check.detail}>
        <span aria-hidden="true">✓</span> {check.shortText}
      </span>
    );
  }
  if (check.status === 'mismatch') {
    return (
      <span className="v2-badge b-bad" title={check.detail}>
        <span aria-hidden="true">✕</span> {check.shortText}
      </span>
    );
  }
  if (check.status === 'unknown') {
    return (
      <span className="v2-badge b-warn" title={check.detail}>
        <span aria-hidden="true">?</span> {check.shortText}
      </span>
    );
  }
  return (
    <span className="v2-badge b-unk" title={check.detail}>
      <span aria-hidden="true">—</span> {check.shortText}
    </span>
  );
}

function getCellValue(bot, col) {
  if (col === 'fw_differs') return bot.fw_differs;
  if (col in bot && col !== 'raw_row') return bot[col];
  return bot.raw_row?.[col] ?? '';
}

function compareSortVal(av, bv, sortCol, dir) {
  const mul = dir === 'asc' ? 1 : -1;
  if (sortCol === 'id') return compareIds(av, bv) * mul;
  const aEmpty = av === null || av === undefined || av === '' || av === 'unknown' || av === 'n/a';
  const bEmpty = bv === null || bv === undefined || bv === '' || bv === 'unknown' || bv === 'n/a';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * mul;
  const an = Number(av);
  const bn = Number(bv);
  if (Number.isFinite(an) && Number.isFinite(bn) && /^[-+]?\d+(?:\.\d+)?$/.test(String(av).trim()) && /^[-+]?\d+(?:\.\d+)?$/.test(String(bv).trim())) {
    return (an - bn) * mul;
  }
  return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * mul;
}

export default function DashboardView({
  records,
  importInfo,
  imports = null,
  selectedImportId = '',
  onSelectImport = null,
  previousId = null,
  model = null,
  baselines = null,
  extraColumns = [],
  onExport = null,
}) {
  const { selectedBaseline } = useBaselines();

  const [typeFilter, setTypeFilter] = useState('HTM');
  const [vdaFilter, setVdaFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [onlyVda, setOnlyVda] = useState(false);
  const [onlyFw, setOnlyFw] = useState(false);
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [fwComp, setFwComp] = useState('');
  const [chartFilter, setChartFilter] = useState(null);
  const [activeTab, setActiveTab] = useState('all');
  const [showAllFwComps, setShowAllFwComps] = useState(false);
  const [onlyMismatches, setOnlyMismatches] = useState(false);
  const [failCheckFilter, setFailCheckFilter] = useState('');
  const [sort, setSort] = useState({ col: 'id', dir: 'asc' });

  const [thresholdOverridesByType, setThresholdOverridesByType] = useState({ HTM: {}, VTM: {} });
  const [visibleColsByType, setVisibleColsByType] = useState({
    HTM: DEFAULT_VISIBLE_COLUMNS,
    VTM: DEFAULT_VISIBLE_COLUMNS,
  });
  const [selectedBotId, setSelectedBotId] = useState(null);
  const [columnsOpen, setColumnsOpen] = useState(false);

  const tableCardRef = useRef(null);
  const topScrollRef = useRef(null);
  const tableWrapRef = useRef(null);
  const tableRef = useRef(null);
  const syncingRef = useRef(false);
  const dragRef = useRef(null);

  useEffect(() => {
    try {
      const tParam = new URLSearchParams(window.location.search).get('type');
      if (tParam === 'VTM' || tParam === 'HTM') setTypeFilter(tParam);
      const tabParam = new URLSearchParams(window.location.search).get('tab');
      if (tabParam && ['all', 'compliance', 'fw-vda', 'map', 'alerts'].includes(tabParam)) {
        setActiveTab(tabParam);
      }

      for (const oldKey of LEGACY_COLS_KEYS) {
        localStorage.removeItem(oldKey);
      }
      const nextColsByType = { HTM: DEFAULT_VISIBLE_COLUMNS, VTM: DEFAULT_VISIBLE_COLUMNS };
      for (const typ of ['HTM', 'VTM']) {
        const saved = JSON.parse(localStorage.getItem(`${LS_COLS_PREFIX}${typ}`) || 'null');
        if (Array.isArray(saved) && saved.length) {
          const cleaned = saved.filter((c) => c !== 'bot_status');
          if (cleaned.length) nextColsByType[typ] = cleaned.includes('id') ? cleaned : ['id', ...cleaned];
        }
      }
      setVisibleColsByType(nextColsByType);

      const parseThreshObj = (raw) => {
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        for (const k of Object.keys(DEFAULT_LOCAL_THRESHOLDS)) {
          const v = Number(raw[k]);
          if (Number.isFinite(v) && v > 0) out[k] = v;
        }
        return out;
      };

      const legacyThresh = JSON.parse(localStorage.getItem(LS_THRESH_KEY) || 'null');
      const legacyParsed = parseThreshObj(legacyThresh);
      if (Object.keys(legacyParsed).length === 0) {
        const d = Number(localStorage.getItem(LS_DISK_KEY));
        const r = Number(localStorage.getItem(LS_RAM_KEY));
        if (Number.isFinite(d) && d > 0) legacyParsed.diskWarn = d;
        if (Number.isFinite(r) && r > 0) legacyParsed.ramWarn = r;
      }

      const nextThreshByType = { HTM: {}, VTM: {} };
      for (const typ of ['HTM', 'VTM']) {
        const raw = JSON.parse(localStorage.getItem(`${LS_THRESH_PREFIX}${typ}`) || 'null');
        nextThreshByType[typ] = raw ? parseThreshObj(raw) : { ...legacyParsed };
      }
      setThresholdOverridesByType(nextThreshByType);
    } catch {
      // ignore localStorage/URL errors
    }
  }, []);

  const baselineDefaultThresholds = useMemo(() => {
    const cfg = selectedBaseline?.[typeFilter.toLowerCase()] || {};
    return {
      cpuTempWarn: DEFAULT_LOCAL_THRESHOLDS.cpuTempWarn,
      cpuTempCrit: DEFAULT_LOCAL_THRESHOLDS.cpuTempCrit,
      ramWarn: Number(cfg.thresholds?.ramPct) || DEFAULT_LOCAL_THRESHOLDS.ramWarn,
      ramCrit: DEFAULT_LOCAL_THRESHOLDS.ramCrit,
      diskWarn: Number(cfg.thresholds?.diskPct) || DEFAULT_LOCAL_THRESHOLDS.diskWarn,
      diskCrit: DEFAULT_LOCAL_THRESHOLDS.diskCrit,
      clockDriftWarn: Number.isFinite(Number(cfg.time?.toleranceSec))
        ? Number(cfg.time.toleranceSec)
        : DEFAULT_LOCAL_THRESHOLDS.clockDriftWarn,
    };
  }, [selectedBaseline, typeFilter]);

  const activeThresholdOverrides = thresholdOverridesByType[typeFilter] || {};
  const effectiveThresholds = useMemo(
    () => ({ ...baselineDefaultThresholds, ...activeThresholdOverrides }),
    [baselineDefaultThresholds, activeThresholdOverrides]
  );

  const fleet = useMemo(
    () => analyzeFleetV2(records || [], {
      baseline: selectedBaseline,
      importCreatedAt: importInfo?.createdAt,
      diskThresh: {
        HTM: thresholdOverridesByType.HTM?.diskWarn,
        VTM: thresholdOverridesByType.VTM?.diskWarn,
      },
      ramThresh: {
        HTM: thresholdOverridesByType.HTM?.ramWarn,
        VTM: thresholdOverridesByType.VTM?.ramWarn,
      },
      timeToleranceSec: {
        HTM: thresholdOverridesByType.HTM?.clockDriftWarn,
        VTM: thresholdOverridesByType.VTM?.clockDriftWarn,
      },
    }),
    [records, selectedBaseline, importInfo?.createdAt, thresholdOverridesByType]
  );

  const catalogForType = useMemo(
    () => fleet.getColumnsForType(typeFilter),
    [fleet, typeFilter]
  );

  const catalogForTypeMap = useMemo(() => {
    const map = new Map();
    for (const c of catalogForType) map.set(c.name, c);
    return map;
  }, [catalogForType]);

  const visibleCols = useMemo(() => {
    const raw = visibleColsByType[typeFilter] || DEFAULT_VISIBLE_COLUMNS;
    const filtered = raw.filter((col) => col === 'id' || catalogForTypeMap.has(col));
    if (!filtered.includes('id')) filtered.unshift('id');
    return filtered;
  }, [visibleColsByType, typeFilter, catalogForTypeMap]);

  const defaultColsForType = useMemo(
    () => DEFAULT_VISIBLE_COLUMNS.filter((col) => col === 'id' || catalogForTypeMap.has(col)),
    [catalogForTypeMap]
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

  const vdaOptions = useMemo(() => {
    const scope = fleet.bots.filter((b) => typeFilter === 'all' || b.type === typeFilter);
    const counts = new Map();
    for (const b of scope) counts.set(b.vda_version, (counts.get(b.vda_version) || 0) + 1);
    return {
      total: scope.length,
      items: [...counts.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [fleet.bots, typeFilter]);

  useEffect(() => {
    if (vdaFilter !== 'all' && vdaFilter !== '(blank)' && !vdaOptions.items.some(([v]) => v === vdaFilter)) {
      setVdaFilter('all');
    }
  }, [vdaOptions, vdaFilter]);

  useEffect(() => {
    if (sort.col !== 'id' && !catalogForTypeMap.has(sort.col)) {
      setSort({ col: 'id', dir: 'asc' });
    }
  }, [catalogForTypeMap, sort.col]);

  const dist = useMemo(
    () => (model && baselines ? distributions(model, baselines, extraColumns) : null),
    [model, baselines, extraColumns]
  );

  function handleSelectType(nextType) {
    setTypeFilter(nextType);
    setFwComp('');
    setChartFilter(null);
  }

  function handleSelectTableFilter(patch) {
    if (!patch) return;
    if (patch.kind === 'vda') {
      setVdaFilter((prev) => (prev === patch.vda ? 'all' : patch.vda));
      setActiveTab('all');
    } else if (patch.kind === 'fwComp') {
      setFwComp((prev) => (prev === patch.fwComp ? '' : patch.fwComp));
      setActiveTab('all');
    } else if (patch.kind === 'chart') {
      setChartFilter((prev) => (prev && prev.key === patch.key ? null : patch));
      setActiveTab('all');
    }
    if (tableCardRef.current) {
      tableCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  // Single source of truth for KPIs + Compliance summary + downstream filtering
  const scopedBots = useMemo(
    () => fleet.bots.filter((b) => {
      if (typeFilter !== 'all' && b.type !== typeFilter) return false;
      if (vdaFilter !== 'all') {
        if (vdaFilter === '(blank)') {
          if (b.vda_version && b.vda_version !== 'unknown') return false;
        } else if (b.vda_version !== vdaFilter) {
          return false;
        }
      }
      return true;
    }),
    [fleet.bots, typeFilter, vdaFilter]
  );

  const compSummary = useMemo(() => computeComplianceSummary(scopedBots), [scopedBots]);

  const filteredBots = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedBots.filter((b) => {
      if (chartFilter && chartFilter.predicate && !chartFilter.predicate(b)) return false;
      if (onlyAlerts && b.alert_count === 0) return false;
      if (onlyFw && b.fw_diff_count === 0) return false;
      if (onlyVda && !b.vda_unusual) return false;
      if (fwComp && !b.fw_diff_components.includes(fwComp)) return false;
      if (q && !b.id.toLowerCase().includes(q) && !b.ip.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [scopedBots, search, chartFilter, onlyAlerts, onlyFw, onlyVda, fwComp]);

  const complianceBots = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedBots.filter((b) => {
      if (chartFilter && chartFilter.predicate && !chartFilter.predicate(b)) return false;
      if (onlyMismatches && !b.hasMismatch) return false;
      if (failCheckFilter && b.checks?.[failCheckFilter]?.status !== 'mismatch') return false;
      if (q && !b.id.toLowerCase().includes(q) && !b.ip.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [scopedBots, chartFilter, onlyMismatches, failCheckFilter, search]);

  const sortedBots = useMemo(
    () => [...filteredBots].sort((a, b) => compareSortVal(getCellValue(a, sort.col), getCellValue(b, sort.col), sort.col, sort.dir)),
    [filteredBots, sort]
  );

  const alertBots = useMemo(() => {
    return filteredBots
      .filter((b) => b.alert_count > 0)
      .sort((a, b) => (a.has_critical !== b.has_critical ? (a.has_critical ? -1 : 1) : b.alert_count - a.alert_count));
  }, [filteredBots]);

  const activeTypes = typeFilter === 'all' ? ['HTM', 'VTM'] : [typeFilter];
  const fwVdaIssuesCount = activeTypes.reduce((acc, typ) => {
    const r = fleet.fw_vda_report[typ];
    return acc + r.vda.wrong_count + r.fw.differs_count + r.fw.unreadable_count;
  }, 0);

  const selectedBot = useMemo(
    () => (selectedBotId ? fleet.bots.find((b) => b.id === selectedBotId && b.type === typeFilter) || null : null),
    [fleet.bots, selectedBotId, typeFilter]
  );

  // Keep synced horizontal scrollbar width updated
  useEffect(() => {
    if (activeTab !== 'all') return;
    const tbl = tableRef.current;
    const topInner = topScrollRef.current?.firstElementChild;
    if (tbl && topInner) topInner.style.width = `${tbl.scrollWidth}px`;
  }, [sortedBots, visibleCols, activeTab]);

  function toggleSort(col) {
    setSort((prev) => (prev.col === col ? { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));
  }

  function handleSaveCols(cols) {
    const cleaned = cols.filter((c) => c === 'id' || catalogForTypeMap.has(c));
    const next = cleaned.includes('id') ? cleaned : ['id', ...cleaned];
    setVisibleColsByType((prev) => ({ ...prev, [typeFilter]: next }));
    try { localStorage.setItem(`${LS_COLS_PREFIX}${typeFilter}`, JSON.stringify(next)); } catch {}
  }

  function colHeaderLabel(col) {
    return catalogForTypeMap.get(col)?.label || col;
  }

  function exportCsv() {
    const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [visibleCols.map((c) => csvEsc(colHeaderLabel(c))).join(',')];
    for (const b of sortedBots) {
      lines.push(visibleCols.map((c) => csvEsc(getCellValue(b, c))).join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `${typeFilter}_bot_fleet_check_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`);
  }

  function exportComplianceCsv() {
    const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['bot', 'type', 'check', 'actual', 'expected'].map(csvEsc).join(',')];
    for (const b of complianceBots) {
      for (const cm of CHECK_META) {
        const chk = b.checks?.[cm.key];
        if (chk && chk.status === 'mismatch') {
          lines.push([b.id, b.type, cm.label, chk.actual, chk.expected].map(csvEsc).join(','));
        }
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `${typeFilter}_compliance_mismatches_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`);
  }

  function formatCell(bot, col) {
    const val = getCellValue(bot, col);
    if (col === 'id') {
      if (bot.has_cached_data) {
        const from = bot.stale_from;
        return (
          <span
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            title={`dead_bot in this snapshot — showing last known data from import #${from.importId} (${fmtDate(from.createdAt)})`}
          >
            <strong className="mono">{val}</strong>
            <span className="v2-badge b-unk" style={{ fontSize: 10.5, padding: '1px 6px' }}>cached #{from.importId}</span>
          </span>
        );
      }
      return <strong className="mono">{val}</strong>;
    }
    if (col === 'vda_version') {
      if (bot.vda_status === 'match') return badge(`✓ ${val}`, 'b-ok');
      if (bot.vda_status === 'differs') return badge(`✕ ${val}`, 'b-bad', `Wrong VDA — expected for ${bot.type}: ${bot.usual_vda || 'unknown'}`);
      return badge(`— ${val || 'unknown'}`, 'b-unk');
    }
    if (col === 'fw_differs') {
      if (bot.no_live_data || val === 'n/a') return badge('— n/a', 'b-unk');
      const wrongList = bot.fw_wrong_diffs || [];
      const unknownList = bot.fw_unknown_diffs || [];
      const allIssues = [...wrongList, ...unknownList];
      const tooltip = allIssues.length
        ? allIssues.map((d) => `${d.component}, ${d.value}, ${d.usual}`).join('\n')
        : (bot.fw_status === 'unreadable' ? `firmware_configs_error, ${bot.fw_error || 'unreadable'}, readable FW` : undefined);

      if (wrongList.length > 0) {
        const first = wrongList[0];
        const extra = allIssues.length - 1;
        const summaryText = `${first.component}: has ${first.value}, expected ${first.usual}${extra > 0 ? ` +${extra} more` : ''}`;
        return (
          <span title={tooltip} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className="v2-badge b-bad"><span aria-hidden="true">✕</span> Mismatch</span>
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--crit)' }}>{summaryText}</span>
          </span>
        );
      }
      if (bot.fw_status === 'unreadable' || unknownList.length > 0) {
        const first = unknownList[0];
        const extra = unknownList.length - 1;
        const detailTxt = first
          ? `${first.component}: missing, expected ${first.usual}${extra > 0 ? ` +${extra} more` : ''}`
          : 'firmware unreadable';
        return (
          <span title={tooltip} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className="v2-badge b-warn"><span aria-hidden="true">?</span> unknown</span>
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--warn)' }}>{detailTxt}</span>
          </span>
        );
      }
      return badge('✓ all match', 'b-ok');
    }
    if (col.startsWith(FW_VERSIONS_PREFIX)) {
      const comp = col.slice(FW_VERSIONS_PREFIX.length);
      const item = (bot.fw_items || []).find((it) => it.component === comp);
      if (item) {
        if (item.result === 'match') return badge(`✓ ${val || item.actual}`, 'b-ok');
        if (item.result === 'mismatch') return badge(`✕ ${val || item.actual}`, 'b-bad', `Expected: ${item.expected}`);
        if (item.result === 'unknown') return badge('? missing', 'b-warn', `Expected: ${item.expected}`);
      }
      if (!val) return <span style={{ color: 'var(--soft)' }}>—</span>;
      return <span className="mono">{String(val)}</span>;
    }
    if (col === 'bot_time_local') {
      const tChk = bot.checks?.time;
      const tip = tChk ? tChk.detail : undefined;
      if (bot.no_live_data) return badge('— n/a', 'b-unk');
      if (tChk?.status === 'mismatch') return <span className="mono" style={{ color: 'var(--crit)', fontWeight: 600 }} title={tip}>{val}</span>;
      return <span className="mono" title={tip}>{val}</span>;
    }
    if (col === 'plc_status') {
      const cls = val === 'yes' ? 'b-ok' : (val === 'no' ? 'b-bad' : (val === 'unknown' ? 'b-warn' : 'b-unk'));
      const icon = val === 'yes' ? '✓' : (val === 'no' ? '✕' : (val === 'unknown' ? '?' : '—'));
      return badge(`${icon} ${val}`, cls);
    }
    if (col === 'map_group') {
      if (bot.no_live_data) return badge(`— ${val || 'n/a'}`, 'b-unk');
      return badge(`${bot.map_unusual ? '✕' : '✓'} ${val || 'unknown'}`, bot.map_unusual ? 'b-bad' : 'b-ok');
    }
    if (col === 'ram_use') {
      if (val === null || val === undefined || val === '') return <span style={{ color: 'var(--soft)' }}>unknown</span>;
      const n = Number(val);
      const style = n >= effectiveThresholds.ramCrit
        ? { color: 'var(--crit)', fontWeight: 700 }
        : (n > effectiveThresholds.ramWarn ? { color: 'var(--warn)', fontWeight: 700 } : undefined);
      return <span className="mono" style={style}>{n.toFixed(1)}%</span>;
    }
    if (col === 'disk_use') {
      if (val === null || val === undefined || val === '') return <span style={{ color: 'var(--soft)' }}>unknown</span>;
      const n = Number(val);
      const style = n >= effectiveThresholds.diskCrit
        ? { color: 'var(--crit)', fontWeight: 700 }
        : (n > effectiveThresholds.diskWarn ? { color: 'var(--warn)', fontWeight: 700 } : undefined);
      return <span className="mono" style={style}>{n.toFixed(0)}%</span>;
    }
    if (col === 'sys.cpu_temp_c') {
      if (val === null || val === undefined || val === '' || val === 'dead_bot' || val === 'unknown') {
        return <span style={{ color: 'var(--soft)' }}>{val ? String(val) : '—'}</span>;
      }
      const n = Number(val);
      if (Number.isFinite(n)) {
        const style = n > effectiveThresholds.cpuTempCrit
          ? { color: 'var(--crit)', fontWeight: 700 }
          : (n >= effectiveThresholds.cpuTempWarn ? { color: 'var(--warn)', fontWeight: 700 } : undefined);
        return <span className="mono" style={style}>{n} °C</span>;
      }
    }
    if (col === 'time_drift_sec') {
      if (val === null || val === undefined || val === '') return <span style={{ color: 'var(--soft)' }}>—</span>;
      const n = Number(val);
      if (Number.isFinite(n)) {
        const style = Math.abs(n) > effectiveThresholds.clockDriftWarn ? { color: 'var(--warn)', fontWeight: 700 } : undefined;
        return <span className="mono" style={style}>{n > 0 ? `+${n}` : n} s</span>;
      }
    }
    if (col === 'forward_top_speed') {
      if (val === null || val === undefined || val === '') return <span style={{ color: 'var(--soft)' }}>unknown</span>;
      const sChk = bot.checks?.speed;
      return <span className="mono" style={sChk?.status === 'mismatch' ? { color: 'var(--crit)', fontWeight: 700 } : undefined} title={sChk?.detail}>{Number(val)} m/s</span>;
    }
    if (val === null || val === undefined || val === '') return <span style={{ color: 'var(--soft)' }}>—</span>;
    return <span className="mono">{String(val)}</span>;
  }

  const activeFilterChips = [];
  if (vdaFilter !== 'all') activeFilterChips.push({ key: 'vda', label: `VDA: ${vdaFilter}`, clear: () => setVdaFilter('all') });
  if (chartFilter) activeFilterChips.push({ key: 'chart', label: chartFilter.label, clear: () => setChartFilter(null) });
  if (onlyVda) activeFilterChips.push({ key: 'vdaDiffers', label: 'VDA differs', clear: () => setOnlyVda(false) });
  if (onlyFw) activeFilterChips.push({ key: 'fwDiffers', label: 'FW differs', clear: () => setOnlyFw(false) });
  if (onlyAlerts) activeFilterChips.push({ key: 'alerts', label: 'Alerts only', clear: () => setOnlyAlerts(false) });
  if (fwComp) activeFilterChips.push({ key: 'fwComp', label: `FW: ${fwComp}`, clear: () => setFwComp('') });
  if (search.trim()) activeFilterChips.push({ key: 'q', label: `Search: ${search.trim()}`, clear: () => setSearch('') });

  function clearAllFilters() {
    setVdaFilter('all');
    setSearch('');
    setOnlyVda(false);
    setOnlyFw(false);
    setOnlyAlerts(false);
    setFwComp('');
    setChartFilter(null);
    setOnlyMismatches(false);
    setFailCheckFilter('');
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 1. TOP BAR */}
      <section className="v2-filter-bar">
        <div className="v2-seg" role="group" aria-label="Bot type filter">
          <button type="button" className={typeFilter === 'HTM' ? 'active' : ''} onClick={() => handleSelectType('HTM')}>HTM ({typeCounts.htm})</button>
          <button type="button" className={typeFilter === 'VTM' ? 'active' : ''} onClick={() => handleSelectType('VTM')}>VTM ({typeCounts.vtm})</button>
        </div>

        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {imports && onSelectImport ? (
            <select
              value={selectedImportId || ''}
              onChange={(e) => onSelectImport(e.target.value)}
              aria-label="Choose saved import"
              style={{ maxWidth: 230 }}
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
                visibleCols,
                colLabels: Object.fromEntries(visibleCols.map((c) => [c, colHeaderLabel(c)])),
                bots: sortedBots,
                getCellText: getCellValue,
              })}
            >
              Excel
            </button>
          ) : null}
        </div>
      </section>

      {/* 2. TYPE-SPECIFIC SUMMARY SECTION */}
      <FleetSummarySection
        typeFilter={typeFilter}
        fleetBots={fleet.bots}
        vdaDistRows={dist?.vda?.[typeFilter] || []}
        expectedByType={fleet.baselines?.expected_by_type}
        activeVda={vdaFilter}
        onSelectTableFilter={handleSelectTableFilter}
      />

      {/* 3. MAIN TABLE (full width below summary) */}
      <section ref={tableCardRef} className="v2-card" aria-label="Main fleet table">
        <div className="v2-card-head">
          <div className="v2-subtabs">
            <button type="button" className={`v2-subtab${activeTab === 'all' ? ' active' : ''}`} onClick={() => setActiveTab('all')}>
              All bots {badge(String(sortedBots.length), 'b-neu')}
            </button>
            <button type="button" className={`v2-subtab${activeTab === 'compliance' ? ' active' : ''}`} onClick={() => setActiveTab('compliance')}>
              Compliance {badge(
                compSummary.withMismatch ? `${compSummary.withMismatch} mismatch` : 'all match',
                compSummary.withMismatch ? 'b-bad' : 'b-ok'
              )}
            </button>
            <button type="button" className={`v2-subtab${activeTab === 'fw-vda' ? ' active' : ''}`} onClick={() => setActiveTab('fw-vda')}>
              FW &amp; VDA {badge(fwVdaIssuesCount ? `${fwVdaIssuesCount} issue${fwVdaIssuesCount === 1 ? '' : 's'}` : 'all OK', fwVdaIssuesCount ? 'b-bad' : 'b-ok')}
            </button>
            <button type="button" className={`v2-subtab${activeTab === 'map' ? ' active' : ''}`} onClick={() => setActiveTab('map')}>
              Map
            </button>
            <button type="button" className={`v2-subtab${activeTab === 'alerts' ? ' active' : ''}`} onClick={() => setActiveTab('alerts')}>
              Alerts {badge(String(alertBots.length), 'b-neu')}
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {activeTab === 'all' ? (
              <>
                <button type="button" className="small" onClick={() => { if (tableWrapRef.current) tableWrapRef.current.scrollLeft = 0; }}>Start</button>
                <button type="button" className="small" onClick={() => { if (tableWrapRef.current) tableWrapRef.current.scrollLeft -= 320; }}>&larr; Left</button>
                <button type="button" className="small" onClick={() => { if (tableWrapRef.current) tableWrapRef.current.scrollLeft += 320; }}>Right &rarr;</button>
                <button type="button" className="small" onClick={exportCsv}>Export CSV</button>
              </>
            ) : null}

            {activeTab === 'compliance' ? (
              <>
                <label className="v2-chk">
                  <input type="checkbox" checked={onlyMismatches} onChange={(e) => setOnlyMismatches(e.target.checked)} />
                  Show only mismatches
                </label>
                <button type="button" className="small" onClick={exportComplianceCsv}>Export Compliance CSV</button>
              </>
            ) : null}

            <button
              type="button"
              className={`small${columnsOpen ? ' primary' : ''}`}
              onClick={() => setColumnsOpen((v) => !v)}
              aria-expanded={columnsOpen}
            >
              Columns
            </button>
          </div>
        </div>

        {/* Table Filter Toolbar */}
        <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--line)', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', background: 'var(--panel)' }}>
          <select value={vdaFilter} onChange={(e) => setVdaFilter(e.target.value)} aria-label="Filter by VDA version">
            <option value="all">All VDA ({vdaOptions.total})</option>
            {vdaFilter === '(blank)' ? <option value="(blank)">(blank)</option> : null}
            {vdaOptions.items.map(([ver, cnt]) => (
              <option key={ver} value={ver}>{ver} ({cnt})</option>
            ))}
          </select>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search bot ID or IP..."
            style={{ width: 175, minWidth: 140 }}
            aria-label="Search bots"
          />

          <label className="v2-chk">
            <input type="checkbox" checked={onlyVda} onChange={(e) => setOnlyVda(e.target.checked)} />
            VDA differs
          </label>
          <label className="v2-chk">
            <input type="checkbox" checked={onlyFw} onChange={(e) => setOnlyFw(e.target.checked)} />
            FW differs
          </label>
          <label className="v2-chk">
            <input type="checkbox" checked={onlyAlerts} onChange={(e) => setOnlyAlerts(e.target.checked)} />
            Alerts
          </label>

          {activeFilterChips.map((ch) => (
            <span key={ch.key} className="bots-filter-chip">
              <span>{ch.label}</span>
              <button type="button" onClick={ch.clear} aria-label={`Remove ${ch.label} filter`}>&times;</button>
            </span>
          ))}
          {activeFilterChips.length > 0 ? (
            <button type="button" className="small" onClick={clearAllFilters}>Clear all</button>
          ) : null}
        </div>

        {/* 4. INLINE COLUMNS SETTINGS (right under table header) */}
        {columnsOpen ? (
          <InlineColumnsPanel
            activeType={typeFilter}
            catalog={catalogForType}
            visibleCols={visibleCols}
            defaultCols={defaultColsForType}
            onChangeVisibleCols={handleSaveCols}
            onClose={() => setColumnsOpen(false)}
          />
        ) : null}

          {/* Tab: All bots */}
          {activeTab === 'all' ? (
            <div>
              <div
                ref={topScrollRef}
                className="v2-top-scroll"
                onScroll={() => {
                  if (syncingRef.current) return;
                  syncingRef.current = true;
                  if (tableWrapRef.current && topScrollRef.current) {
                    tableWrapRef.current.scrollLeft = topScrollRef.current.scrollLeft;
                  }
                  syncingRef.current = false;
                }}
              >
                <div className="v2-top-scroll-inner" />
              </div>
              <div
                ref={tableWrapRef}
                className="v2-table-wrap"
                onScroll={() => {
                  if (syncingRef.current) return;
                  syncingRef.current = true;
                  if (topScrollRef.current && tableWrapRef.current) {
                    topScrollRef.current.scrollLeft = tableWrapRef.current.scrollLeft;
                  }
                  syncingRef.current = false;
                }}
                onWheel={(e) => {
                  if (e.shiftKey && Math.abs(e.deltaY) > 0 && tableWrapRef.current) {
                    e.preventDefault();
                    tableWrapRef.current.scrollLeft += e.deltaY;
                  }
                }}
                onMouseDown={(e) => {
                  if (e.button !== 0 || e.target.closest('th') || !tableWrapRef.current) return;
                  dragRef.current = { startX: e.clientX, startScroll: tableWrapRef.current.scrollLeft, moved: false };
                }}
                onMouseMove={(e) => {
                  if (!dragRef.current || !tableWrapRef.current) return;
                  const dx = e.clientX - dragRef.current.startX;
                  if (Math.abs(dx) > 5) {
                    dragRef.current.moved = true;
                    tableWrapRef.current.classList.add('dragging');
                    tableWrapRef.current.scrollLeft = dragRef.current.startScroll - dx;
                  }
                }}
                onMouseUp={() => {
                  if (tableWrapRef.current) tableWrapRef.current.classList.remove('dragging');
                  setTimeout(() => { dragRef.current = null; }, 0);
                }}
              >
                <table ref={tableRef}>
                  <thead>
                    <tr>
                      {visibleCols.map((col, idx) => {
                        const label = colHeaderLabel(col);
                        const ind = sort.col === col ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '';
                        return (
                          <th
                            key={col}
                            className={idx === 0 ? 'sticky-col' : undefined}
                            onClick={() => toggleSort(col)}
                            title={`${label} (${col})`}
                          >
                            {label}{ind}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedBots.length === 0 ? (
                      <tr><td colSpan={visibleCols.length} className="empty">No matching bots.</td></tr>
                    ) : sortedBots.map((bot) => (
                      <tr
                        key={bot.id}
                        tabIndex={0}
                        onClick={() => {
                          if (!(dragRef.current && dragRef.current.moved)) setSelectedBotId(bot.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedBotId(bot.id);
                          }
                        }}
                      >
                        {visibleCols.map((col, idx) => (
                          <td key={col} className={idx === 0 ? 'sticky-col' : 'trunc'}>
                            {formatCell(bot, col)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* Tab: Compliance Matrix */}
          {activeTab === 'compliance' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="v2-comp-strip">
                <button
                  type="button"
                  className={`v2-comp-pill${!onlyMismatches && !failCheckFilter ? ' active' : ''}`}
                  onClick={() => { setOnlyMismatches(false); setFailCheckFilter(''); }}
                >
                  <span className="muted">Fully matching</span>
                  <strong style={{ color: 'var(--ok)' }}>{compSummary.fullyMatching}</strong>
                </button>
                <button
                  type="button"
                  className={`v2-comp-pill${onlyMismatches && !failCheckFilter ? ' active' : ''}`}
                  onClick={() => { setOnlyMismatches((v) => !v); setFailCheckFilter(''); }}
                >
                  <span className="muted">With mismatch</span>
                  <strong style={{ color: compSummary.withMismatch ? 'var(--crit)' : 'var(--ok)' }}>{compSummary.withMismatch}</strong>
                </button>
                {CHECK_META.map((cm) => {
                  const cnt = compSummary.perCheck[cm.key] || 0;
                  const active = failCheckFilter === cm.key;
                  return (
                    <button
                      key={cm.key}
                      type="button"
                      className={`v2-comp-pill${active ? ' active' : ''}`}
                      onClick={() => setFailCheckFilter((prev) => (prev === cm.key ? '' : cm.key))}
                      title={`Filter bots failing ${cm.label}`}
                    >
                      <span className="muted">{cm.label}</span>
                      <strong style={{ color: cnt ? 'var(--crit)' : 'var(--ok)' }}>{cnt}</strong>
                    </button>
                  );
                })}
              </div>

              <div style={{ padding: '0 12px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  Baseline: <strong>{selectedBaseline?.name}</strong> · Showing <strong>{complianceBots.length}</strong> bot(s). Click any cell to compare actual vs expected.
                </span>
                {failCheckFilter ? (
                  <button type="button" className="small" onClick={() => setFailCheckFilter('')}>
                    Clear check filter
                  </button>
                ) : null}
              </div>

              <div className="v2-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th className="sticky-col">Bot</th>
                      <th>Type</th>
                      {CHECK_META.map((cm) => (
                        <th key={cm.key}>{cm.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {complianceBots.length === 0 ? (
                      <tr><td colSpan={2 + CHECK_META.length} className="empty">No matching bots.</td></tr>
                    ) : complianceBots.map((bot) => (
                      <tr
                        key={bot.id}
                        tabIndex={0}
                        onClick={() => setSelectedBotId(bot.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedBotId(bot.id);
                          }
                        }}
                      >
                        <td className="sticky-col mono"><strong>{bot.id}</strong></td>
                        <td>{bot.type}</td>
                        {CHECK_META.map((cm) => (
                          <td key={cm.key}>{complianceCellBadge(bot.checks?.[cm.key])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* Tab: FW & VDA */}
          {activeTab === 'fw-vda' ? (
            <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div className="muted">Per-type VDA &amp; FW check against <strong>{selectedBaseline?.name}</strong>. Click any bot chip to inspect details.</div>
                <label className="v2-chk">
                  <input type="checkbox" checked={showAllFwComps} onChange={(e) => setShowAllFwComps(e.target.checked)} />
                  Show matching FW components too
                </label>
              </div>

              {activeTypes.map((typ) => {
                const rep = fleet.fw_vda_report[typ];
                const v = rep.vda;
                const f = rep.fw;
                const compsToShow = showAllFwComps ? f.components : f.components.filter((c) => c.has_diff);
                const over80 = f.readable_count > 0 ? f.components.filter((c) => c.wrong_only_count / f.readable_count > 0.8) : [];
                return (
                  <div key={typ} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {over80.map((c) => (
                      <div
                        key={`warn-${c.component}`}
                        className="v2-badge b-warn"
                        style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '10px 12px', whiteSpace: 'normal' }}
                      >
                        <span>
                          <strong>{c.component}</strong> differs on <strong>{c.wrong_only_count}</strong> of <strong>{f.readable_count}</strong> {typ} bots. This usually means the baseline value is wrong, not the bots. Check Settings &gt; Baseline.
                        </span>
                        <Link href="/settings" className="btn small">Open baseline</Link>
                      </div>
                    ))}
                    <div className="kv-box">
                      <div className="kv-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        <span>{typ} — VDA check (expected: {v.usual || 'none'})</span>
                        <span>{badge(`✓ right: ${v.match_count}`, 'b-ok')} {badge(`${v.wrong_count ? '✕' : '✓'} wrong: ${v.wrong_count}`, v.wrong_count ? 'b-bad' : 'b-ok')}</span>
                      </div>
                      <div style={{ overflowX: 'auto' }}>
                        <table>
                          <thead><tr><th>Check</th><th>VDA Version</th><th>Bots</th><th>Bot IDs</th></tr></thead>
                          <tbody>
                            {v.versions.length === 0 ? (
                              <tr><td colSpan={4} className="empty">No reachable {typ} bots.</td></tr>
                            ) : v.versions.map((item) => (
                              <tr key={item.version}>
                                <td>{item.is_usual ? badge('✓ Match', 'b-ok') : badge('✕ Mismatch', 'b-bad')}</td>
                                <td className="mono"><strong>{item.version}</strong></td>
                                <td className="mono"><strong>{item.count}</strong></td>
                                <td className="cell-wrap">
                                  {item.is_usual
                                    ? <span className="muted">All {item.count} matching {typ} bots</span>
                                    : (
                                      <div className="chip-list">
                                        {item.bots.map((b) => (
                                          <button key={b.id} type="button" className="bot-chip" onClick={() => setSelectedBotId(b.id)}>
                                            {b.id} ({b.ip})
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="kv-box">
                      <div className="kv-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        <span>{typ} — Firmware versions ({f.components.length})</span>
                        <span>
                          {badge(`✓ match: ${f.match_count}`, 'b-ok')}{' '}
                          {badge(`${f.differs_count ? '✕' : '✓'} mismatch: ${f.differs_count}`, f.differs_count ? 'b-bad' : 'b-ok')}{' '}
                          {f.unreadable_count ? badge(`? unreadable: ${f.unreadable_count}`, 'b-warn') : null}
                        </span>
                      </div>

                      {(f.differs_bots.length > 0 || f.unreadable_bots.length > 0) ? (
                        <div style={{ padding: 10, borderBottom: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {f.differs_bots.length > 0 ? (
                            <div>
                              <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 5, color: 'var(--crit)' }}>
                                Bots with wrong FW ({f.differs_bots.length}):
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                                {f.differs_bots.map((b) => (
                                  <div key={b.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12 }}>
                                    <button type="button" className="bot-chip" onClick={() => setSelectedBotId(b.id)}>
                                      Bot {b.id} ({b.ip})
                                    </button>
                                    <span className="chip-list">
                                      {b.fw_diffs.map((df) => (
                                        <span key={df.component} className="v2-badge b-bad">
                                          {df.component}: {df.value} (expected: {df.usual})
                                        </span>
                                      ))}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}

                          {f.unreadable_bots.length > 0 ? (
                            <div style={{ fontSize: 12 }}>
                              <strong style={{ color: 'var(--warn)' }}>FW unreadable ({f.unreadable_bots.length}):</strong>{' '}
                              {f.unreadable_bots.map((b) => (
                                <button key={b.id} type="button" className="bot-chip" onClick={() => setSelectedBotId(b.id)}>
                                  Bot {b.id} ({b.ip})
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      <div style={{ overflowX: 'auto' }}>
                        <table>
                          <thead><tr><th>Component</th><th>Check</th><th>Expected Version</th><th>Mismatch Versions &amp; Bots</th></tr></thead>
                          <tbody>
                            {compsToShow.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="empty" style={{ color: 'var(--ok)', fontWeight: 600 }}>
                                  {f.components.length === 0
                                    ? `No FW components configured/present for ${typ}.`
                                    : `All ${f.components.length} FW components match across all ${f.readable_count} readable ${typ} bots. Toggle "Show matching FW components too" above to view expected versions.`}
                                </td>
                              </tr>
                            ) : compsToShow.map((c) => {
                              const wrongVariants = c.variants.filter((vr) => !vr.is_usual);
                              return (
                                <tr key={c.component} className={c.has_diff ? undefined : 'kv-ok'}>
                                  <td className="mono">
                                    <strong>{c.component}</strong>
                                  </td>
                                  <td>{c.has_diff ? badge(`✕ ${c.wrong_count} wrong`, 'b-bad') : badge('✓ match', 'b-ok')}</td>
                                  <td className="mono">{badge(c.usual, 'b-ok')} <span className="muted">({c.usual_count})</span></td>
                                  <td className="cell-wrap">
                                    {wrongVariants.length === 0 ? <span className="muted">None</span> : wrongVariants.map((vr) => (
                                      <div key={vr.value} style={{ marginBottom: 4 }}>
                                        {badge(`${vr.value} (${vr.count})`, 'b-bad')}{' '}
                                        <span>
                                          {vr.bots.map((b) => (
                                            <button key={b.id} type="button" className="bot-chip" onClick={() => setSelectedBotId(b.id)} style={{ marginRight: 4 }}>
                                              {b.id}
                                            </button>
                                          ))}
                                        </span>
                                      </div>
                                    ))}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* Tab: Map */}
          {activeTab === 'map' ? (
            <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 14 }}>
              {activeTypes.map((typ) => {
                const mt = fleet.map_tables[typ];
                return (
                  <div key={typ} className="kv-box">
                    <div className="kv-head">{typ} maps (expected md5: {mt.usual_md5 || 'none'})</div>
                    <div style={{ overflowX: 'auto' }}>
                      <table>
                        <thead><tr><th>Group</th><th>map_md5</th><th>Bots</th><th>Size</th><th>Modified range</th><th>Bot IDs</th></tr></thead>
                        <tbody>
                          {mt.distinct_maps.length === 0 ? (
                            <tr><td colSpan={6} className="empty">No reachable {typ} bots.</td></tr>
                          ) : mt.distinct_maps.map((m) => (
                            <tr key={`${m.map_md5}-${m.map_group}`}>
                              <td>{badge(m.map_group, m.is_usual ? 'b-ok' : 'b-bad')}</td>
                              <td className="mono">{m.map_md5} {m.is_usual ? badge('✓ expected', 'b-ok') : null}</td>
                              <td className="mono"><strong>{m.count}</strong></td>
                              <td className="mono">{m.size_bytes !== null ? `${m.size_bytes.toLocaleString()} B` : 'unknown'}</td>
                              <td className="mono">{m.modified_range}</td>
                              <td className="cell-wrap">
                                <div className="chip-list">
                                  {m.bots.map((b) => (
                                    <button key={b.id} type="button" className="bot-chip" onClick={() => setSelectedBotId(b.id)}>{b.id}</button>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div style={{ padding: '0 10px 10px' }}>
                      {mt.non_ok_bots.length > 0 ? (
                        <div style={{ marginTop: 8, fontSize: 12 }}>
                          <strong>Map status not ok ({mt.non_ok_bots.length}):</strong>{' '}
                          {mt.non_ok_bots.map((b) => (
                            <button key={b.id} type="button" className="bot-chip" onClick={() => setSelectedBotId(b.id)} style={{ marginRight: 4 }}>
                              {b.id} ({b.map_status})
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {mt.dead_bots.length > 0 ? (
                        <div style={{ marginTop: 6, fontSize: 12 }}>
                          <strong>Dead bots ({mt.dead_bots.length}):</strong>{' '}
                          {mt.dead_bots.map((b) => (
                            <button key={b.id} type="button" className="bot-chip" onClick={() => setSelectedBotId(b.id)} style={{ marginRight: 4 }}>
                              {b.id}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* Tab: Alerts (derived directly from Compliance comparison, NO Status column) */}
          {activeTab === 'alerts' ? (
            <div className="v2-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th className="sticky-col">Bot</th>
                    <th>Type</th>
                    <th>IP</th>
                    <th>Severity</th>
                    <th>Reasons</th>
                  </tr>
                </thead>
                <tbody>
                  {alertBots.length === 0 ? (
                    <tr><td colSpan={5} className="empty">No matching alerts.</td></tr>
                  ) : alertBots.map((b) => (
                    <tr
                      key={b.id}
                      tabIndex={0}
                      onClick={() => setSelectedBotId(b.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedBotId(b.id);
                        }
                      }}
                    >
                      <td className="sticky-col mono"><strong>{b.id}</strong></td>
                      <td>{b.type}</td>
                      <td className="mono">{b.ip}</td>
                      <td>{b.has_critical ? badge('✕ critical', 'b-bad') : badge('? warning', 'b-warn')}</td>
                      <td className="cell-wrap">
                        <div className="chip-list">
                          {b.alerts.map((a, i) => (
                            <span key={i} className={`v2-badge ${a.severity === 'critical' ? 'b-bad' : 'b-warn'}`}>{a.text}</span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
      </section>

      <BotDetailDrawer
        bot={selectedBot}
        fleetBots={fleet.bots}
        baselines={fleet.baselines}
        baselineName={selectedBaseline?.name}
        collectionTzOffsetMs={fleet.collection_tz_offset_ms}
        importsCount={imports ? imports.length : 0}
        localThresholds={effectiveThresholds}
        onClose={() => setSelectedBotId(null)}
      />
    </div>
  );
}
