'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useBaselines } from './BaselineContext';
import { BotDetailDrawer } from './BotDrawer';
import TableSettingsDrawer from './TableSettingsDrawer';
import { FW_VERSIONS_PREFIX } from '@/lib/constants';
import { DEFAULT_LOCAL_THRESHOLDS } from '@/lib/column-meta';
import {
  CHECK_META,
  DEFAULT_VISIBLE_COLUMNS,
  analyzeFleetV2,
  compareIds,
  computeComplianceSummary,
  computeKpisV2,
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
  isLatestSelected = true,
  onSelectImport = null,
  previousId = null,
  onExport = null,
  showBackToSummary = false,
}) {
  const { selectedBaseline } = useBaselines();
  const searchParams = useSearchParams();
  const spKey = searchParams ? searchParams.toString() : '';

  const initParams = useMemo(() => {
    const sp = new URLSearchParams(spKey);
    const t = sp.get('type');
    const tab = sp.get('tab');
    return {
      type: t === 'VTM' ? 'VTM' : 'HTM',
      vda: sp.get('vda') || 'all',
      q: sp.get('q') || '',
      onlyVda: sp.get('vdaDiffers') === '1',
      onlyFw: sp.get('fwDiffers') === '1',
      onlyAlerts: sp.get('alerts') === '1',
      fwComp: sp.get('fwComp') || '',
      tab: ['all', 'compliance', 'fw-vda', 'map', 'alerts'].includes(tab) ? tab : 'all',
      reach: ['reachable', 'dead'].includes(sp.get('reach')) ? sp.get('reach') : '',
      status: sp.get('status') || '',
      onlyMapUnusual: sp.get('mapUnusual') === '1',
      plc: ['yes', 'no'].includes(sp.get('plc')) ? sp.get('plc') : '',
      comp: ['match', 'mismatch', 'unknown', 'nodata'].includes(sp.get('comp')) ? sp.get('comp') : '',
    };
  }, [spKey]);

  const [typeFilter, setTypeFilter] = useState(initParams.type);
  const [vdaFilter, setVdaFilter] = useState(initParams.vda);
  const [search, setSearch] = useState(initParams.q);
  const [onlyVda, setOnlyVda] = useState(initParams.onlyVda);
  const [onlyFw, setOnlyFw] = useState(initParams.onlyFw);
  const [onlyAlerts, setOnlyAlerts] = useState(initParams.onlyAlerts);
  const [fwComp, setFwComp] = useState(initParams.fwComp);
  const [activeTab, setActiveTab] = useState(initParams.tab);
  const [reachFilter, setReachFilter] = useState(initParams.reach);
  const [statusFilter, setStatusFilter] = useState(initParams.status);
  const [onlyMapUnusual, setOnlyMapUnusual] = useState(initParams.onlyMapUnusual);
  const [plcFilter, setPlcFilter] = useState(initParams.plc);
  const [compFilter, setCompFilter] = useState(initParams.comp);
  const [showAllFwComps, setShowAllFwComps] = useState(false);
  const [onlyMismatches, setOnlyMismatches] = useState(initParams.comp === 'mismatch');
  const [failCheckFilter, setFailCheckFilter] = useState('');
  const [sort, setSort] = useState({ col: 'id', dir: 'asc' });

  useEffect(() => {
    setTypeFilter(initParams.type);
    setVdaFilter(initParams.vda);
    setSearch(initParams.q);
    setOnlyVda(initParams.onlyVda);
    setOnlyFw(initParams.onlyFw);
    setOnlyAlerts(initParams.onlyAlerts);
    setFwComp(initParams.fwComp);
    setActiveTab(initParams.tab);
    setReachFilter(initParams.reach);
    setStatusFilter(initParams.status);
    setOnlyMapUnusual(initParams.onlyMapUnusual);
    setPlcFilter(initParams.plc);
    setCompFilter(initParams.comp);
    if (initParams.comp === 'mismatch') setOnlyMismatches(true);
  }, [initParams]);

  useEffect(() => {
    if (!showBackToSummary || typeof window === 'undefined') return;
    const sp = new URLSearchParams();
    if (selectedImportId && !isLatestSelected) sp.set('import', String(selectedImportId));
    if (typeFilter && typeFilter !== 'HTM') sp.set('type', typeFilter);
    else if (typeFilter === 'HTM' && (vdaFilter !== 'all' || reachFilter || statusFilter || onlyFw || onlyVda || onlyAlerts || fwComp || onlyMapUnusual || plcFilter || compFilter || activeTab !== 'all' || search.trim())) {
      sp.set('type', 'HTM');
    }
    if (activeTab && activeTab !== 'all') sp.set('tab', activeTab);
    if (vdaFilter && vdaFilter !== 'all') sp.set('vda', vdaFilter);
    if (search.trim()) sp.set('q', search.trim());
    if (onlyVda) sp.set('vdaDiffers', '1');
    if (onlyFw) sp.set('fwDiffers', '1');
    if (onlyAlerts) sp.set('alerts', '1');
    if (fwComp) sp.set('fwComp', fwComp);
    if (reachFilter) sp.set('reach', reachFilter);
    if (statusFilter) sp.set('status', statusFilter);
    if (onlyMapUnusual) sp.set('mapUnusual', '1');
    if (plcFilter) sp.set('plc', plcFilter);
    if (compFilter) sp.set('comp', compFilter);
    const qs = sp.toString();
    const target = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (window.location.pathname + window.location.search !== target) {
      window.history.replaceState(null, '', target);
    }
  }, [
    showBackToSummary,
    selectedImportId,
    isLatestSelected,
    typeFilter,
    activeTab,
    vdaFilter,
    search,
    onlyVda,
    onlyFw,
    onlyAlerts,
    fwComp,
    reachFilter,
    statusFilter,
    onlyMapUnusual,
    plcFilter,
    compFilter,
  ]);

  const [thresholdOverridesByType, setThresholdOverridesByType] = useState({ HTM: {}, VTM: {} });
  const [visibleColsByType, setVisibleColsByType] = useState({
    HTM: DEFAULT_VISIBLE_COLUMNS,
    VTM: DEFAULT_VISIBLE_COLUMNS,
  });
  const [selectedBotId, setSelectedBotId] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const topScrollRef = useRef(null);
  const tableWrapRef = useRef(null);
  const tableRef = useRef(null);
  const syncingRef = useRef(false);
  const dragRef = useRef(null);

  useEffect(() => {
    try {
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

  const baselineCheckedFw = useMemo(() => {
    const fwMap = fleet.baselines?.expected_by_type?.[typeFilter]?.fw || {};
    return Object.keys(fwMap);
  }, [fleet.baselines, typeFilter]);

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

  function handleSelectType(nextType) {
    setTypeFilter(nextType);
    setFwComp('');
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

  const kpis = useMemo(() => computeKpisV2(scopedBots), [scopedBots]);
  const compSummary = useMemo(() => computeComplianceSummary(scopedBots), [scopedBots]);

  const filteredBots = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedBots.filter((b) => {
      if (reachFilter === 'reachable' && b.is_dead) return false;
      if (reachFilter === 'dead' && !b.is_dead) return false;
      if (statusFilter) {
        const st = String(b.raw_row?.bot_status || '').trim() || '(blank)';
        if (st !== statusFilter) return false;
      }
      if (onlyMapUnusual && !b.map_unusual) return false;
      if (plcFilter && b.plc_status !== plcFilter) return false;
      if (compFilter && b.complianceStatus !== compFilter) return false;
      if (onlyAlerts && b.alert_count === 0) return false;
      if (onlyFw && b.fw_diff_count === 0) return false;
      if (onlyVda && !b.vda_unusual) return false;
      if (fwComp && !b.fw_diff_components.includes(fwComp)) return false;
      if (q && !b.id.toLowerCase().includes(q) && !b.ip.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [scopedBots, search, reachFilter, statusFilter, onlyMapUnusual, plcFilter, compFilter, onlyAlerts, onlyFw, onlyVda, fwComp]);

  const complianceBots = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedBots.filter((b) => {
      if (reachFilter === 'reachable' && b.is_dead) return false;
      if (reachFilter === 'dead' && !b.is_dead) return false;
      if (statusFilter) {
        const st = String(b.raw_row?.bot_status || '').trim() || '(blank)';
        if (st !== statusFilter) return false;
      }
      if (compFilter && b.complianceStatus !== compFilter) return false;
      if (onlyMismatches && !b.hasMismatch) return false;
      if (failCheckFilter && b.checks?.[failCheckFilter]?.status !== 'mismatch') return false;
      if (q && !b.id.toLowerCase().includes(q) && !b.ip.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [scopedBots, reachFilter, statusFilter, compFilter, onlyMismatches, failCheckFilter, search]);

  const sortedBots = useMemo(
    () => [...filteredBots].sort((a, b) => compareSortVal(getCellValue(a, sort.col), getCellValue(b, sort.col), sort.col, sort.dir)),
    [filteredBots, sort]
  );

  const alertBots = useMemo(() => {
    return filteredBots
      .filter((b) => b.alert_count > 0)
      .sort((a, b) => (a.has_critical !== b.has_critical ? (a.has_critical ? -1 : 1) : b.alert_count - a.alert_count));
  }, [filteredBots]);

  const vdaBars = useMemo(() => {
    const reach = fleet.bots.filter((b) => !b.no_live_data && (typeFilter === 'all' || b.type === typeFilter));
    const counts = new Map();
    const anyWrong = new Set();
    for (const b of reach) {
      counts.set(b.vda_version, (counts.get(b.vda_version) || 0) + 1);
      if (b.vda_unusual || b.vda_status !== 'match') anyWrong.add(b.vda_version);
    }
    const items = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const max = Math.max(1, ...items.map((x) => x[1]));
    return items.map(([ver, cnt]) => ({ version: ver, count: cnt, pct: (cnt / max) * 100, isWrong: anyWrong.has(ver) }));
  }, [fleet.bots, typeFilter]);

  const fwBars = useMemo(() => {
    const reach = fleet.bots.filter((b) => !b.no_live_data && (typeFilter === 'all' || b.type === typeFilter));
    const map = new Map();
    for (const b of reach) {
      for (const df of (b.fw_wrong_diffs || [])) {
        if (!map.has(df.component)) {
          map.set(df.component, { count: 0, expectedSet: new Set(), actualCounts: new Map() });
        }
        const entry = map.get(df.component);
        entry.count++;
        entry.expectedSet.add(df.usual);
        entry.actualCounts.set(df.value, (entry.actualCounts.get(df.value) || 0) + 1);
      }
    }
    const items = [...map.entries()].map(([comp, info]) => {
      const actualSorted = [...info.actualCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      return {
        component: comp,
        count: info.count,
        expected: [...info.expectedSet].join(' / '),
        mostCommonActual: actualSorted[0]?.[0] || '—',
      };
    }).sort((a, b) => b.count - a.count || a.component.localeCompare(b.component));
    const max = Math.max(1, ...items.map((x) => x.count));
    return items.map((it) => ({ ...it, pct: (it.count / max) * 100 }));
  }, [fleet.bots, typeFilter]);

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

  function handleChangeThresholds(nextFull) {
    const overrides = {};
    for (const k of Object.keys(baselineDefaultThresholds)) {
      const val = Number(nextFull[k]);
      if (Number.isFinite(val) && val > 0 && val !== baselineDefaultThresholds[k]) {
        overrides[k] = val;
      }
    }
    setThresholdOverridesByType((prev) => ({ ...prev, [typeFilter]: overrides }));
    try {
      if (Object.keys(overrides).length > 0) {
        localStorage.setItem(`${LS_THRESH_PREFIX}${typeFilter}`, JSON.stringify(overrides));
      } else {
        localStorage.removeItem(`${LS_THRESH_PREFIX}${typeFilter}`);
      }
      if (overrides.diskWarn !== undefined) localStorage.setItem(LS_DISK_KEY, String(overrides.diskWarn));
      else localStorage.removeItem(LS_DISK_KEY);
      if (overrides.ramWarn !== undefined) localStorage.setItem(LS_RAM_KEY, String(overrides.ramWarn));
      else localStorage.removeItem(LS_RAM_KEY);
    } catch {}
  }

  function handleResetThresholds() {
    setThresholdOverridesByType((prev) => ({ ...prev, [typeFilter]: {} }));
    try {
      localStorage.removeItem(`${LS_THRESH_PREFIX}${typeFilter}`);
      localStorage.removeItem(LS_DISK_KEY);
      localStorage.removeItem(LS_RAM_KEY);
    } catch {}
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

  let botsSub = <><span>HTM: {kpis.htm}</span><span>&middot;</span><span>VTM: {kpis.vtm}</span></>;
  if (typeFilter === 'HTM' || typeFilter === 'VTM') {
    botsSub = <><span>reachable {typeFilter}</span>{vdaFilter !== 'all' ? <><span>&middot;</span><span>VDA {vdaFilter}</span></> : null}</>;
  } else if (vdaFilter !== 'all') {
    botsSub = <><span>HTM: {kpis.htm}</span><span>&middot;</span><span>VTM: {kpis.vtm}</span><span>&middot;</span><span>VDA {vdaFilter}</span></>;
  }

  const activeFilterChips = [];
  if (vdaFilter !== 'all') activeFilterChips.push({ key: 'vda', label: `VDA: ${vdaFilter}`, clear: () => setVdaFilter('all') });
  if (reachFilter) activeFilterChips.push({ key: 'reach', label: reachFilter === 'dead' ? 'Dead bots only' : 'Reachable only', clear: () => setReachFilter('') });
  if (statusFilter) activeFilterChips.push({ key: 'status', label: `Status: ${statusFilter}`, clear: () => setStatusFilter('') });
  if (onlyVda) activeFilterChips.push({ key: 'vdaDiffers', label: 'VDA differs', clear: () => setOnlyVda(false) });
  if (onlyFw) activeFilterChips.push({ key: 'fwDiffers', label: 'FW differs', clear: () => setOnlyFw(false) });
  if (onlyMapUnusual) activeFilterChips.push({ key: 'mapUnusual', label: 'Map not usual', clear: () => setOnlyMapUnusual(false) });
  if (plcFilter) activeFilterChips.push({ key: 'plc', label: `PLC: ${plcFilter}`, clear: () => setPlcFilter('') });
  if (compFilter) activeFilterChips.push({ key: 'comp', label: `Compliance: ${compFilter}`, clear: () => { setCompFilter(''); setOnlyMismatches(false); } });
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
    setReachFilter('');
    setStatusFilter('');
    setOnlyMapUnusual(false);
    setPlcFilter('');
    setCompFilter('');
    setOnlyMismatches(false);
    setFailCheckFilter('');
  }

  const summaryHref = selectedImportId && !isLatestSelected ? `/?import=${selectedImportId}` : '/';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {showBackToSummary ? (
        <div className="bots-nav-strip">
          <Link className="btn small" href={summaryHref}>&larr; Back to summary</Link>
          {activeFilterChips.map((ch) => (
            <span key={ch.key} className="bots-filter-chip">
              <span>{ch.label}</span>
              <button type="button" onClick={ch.clear} aria-label={`Remove ${ch.label} filter`}>×</button>
            </span>
          ))}
          {activeFilterChips.length > 1 ? (
            <button type="button" className="small" onClick={clearAllFilters}>Clear all</button>
          ) : null}
        </div>
      ) : null}

      {/* Snapshot bar + Shared Filters */}
      <section className="v2-filter-bar">
        <div className="v2-seg" role="group" aria-label="Bot type filter">
          <button type="button" className={typeFilter === 'HTM' ? 'active' : ''} onClick={() => handleSelectType('HTM')}>HTM ({typeCounts.htm})</button>
          <button type="button" className={typeFilter === 'VTM' ? 'active' : ''} onClick={() => handleSelectType('VTM')}>VTM ({typeCounts.vtm})</button>
        </div>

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
          style={{ width: 165, minWidth: 140 }}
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

        {fwComp ? (
          <span className="v2-badge b-bad">
            FW: {fwComp}
            <button
              type="button"
              onClick={() => setFwComp('')}
              style={{ border: 0, background: 'none', color: 'inherit', fontWeight: 700, padding: '0 0 0 5px' }}
              aria-label="Clear FW component filter"
            >
              ×
            </button>
          </span>
        ) : null}

        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {imports && onSelectImport ? (
            <select
              value={selectedImportId || ''}
              onChange={(e) => onSelectImport(e.target.value)}
              aria-label="Choose saved import"
              style={{ maxWidth: 205 }}
            >
              {imports.map((i) => <option key={i.id} value={i.id}>#{i.id} · {i.fileName} · {fmtDate(i.createdAt)}</option>)}
            </select>
          ) : (
            <span className="muted">{importInfo.fileName} · {fmtDate(importInfo.createdAt)}</span>
          )}
          {previousId ? <Link className="btn small" href={`/history?from=${previousId}&to=${importInfo.id}`}>Diff</Link> : null}
          <button type="button" className="small" onClick={() => setSettingsOpen(true)}>Columns</button>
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

      {/* 5-card KPI Band (scoped to type + VDA filter, no With alerts card) */}
      <section className="v2-kpi-band" aria-label="Fleet summary KPIs">
        <div className="v2-kpi">
          <div className="v2-kpi-label">Bots</div>
          <div className="v2-kpi-val" style={{ color: 'var(--ok)' }}>
            {kpis.reachable} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>/ {kpis.total}</span>
          </div>
          <div className="v2-kpi-sub">{botsSub}</div>
        </div>

        <div className="v2-kpi">
          <div className="v2-kpi-label">Dead</div>
          <div className="v2-kpi-val" style={{ color: kpis.dead ? 'var(--crit)' : 'var(--ok)' }}>{kpis.dead}</div>
          <div className="v2-kpi-sub">SSH failed</div>
        </div>

        <button
          type="button"
          className={`v2-kpi clickable${onlyFw ? ' active-filter' : ''}`}
          onClick={() => setOnlyFw((v) => !v)}
          title="Click to filter bots with wrong FW"
        >
          <div className="v2-kpi-label">FW differs</div>
          <div className="v2-kpi-val" style={{ color: kpis.fw_wrong ? 'var(--crit)' : 'var(--ok)' }}>{kpis.fw_wrong}</div>
          <div className="v2-kpi-sub">
            {badge(`wrong: ${kpis.fw_wrong}`, kpis.fw_wrong ? 'b-bad' : 'b-ok')}{' '}
            {badge(`unknown: ${kpis.fw_unknown}`, kpis.fw_unknown ? 'b-warn' : 'b-neu')}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
            Bots with at least one FW component different from the baseline.
          </div>
        </button>

        <div className="v2-kpi">
          <div className="v2-kpi-label">Map not the usual</div>
          <div className="v2-kpi-val" style={{ color: kpis.map_unusual ? 'var(--crit)' : 'var(--ok)' }}>{kpis.map_unusual}</div>
          <div className="v2-kpi-sub">per-type md5 check</div>
        </div>

        <div className="v2-kpi">
          <div className="v2-kpi-label">PLC configured</div>
          <div className="v2-kpi-val" style={{ color: 'var(--ok)' }}>{kpis.plc_yes}</div>
          <div className="v2-kpi-sub">
            {badge(`no: ${kpis.plc_no}`, kpis.plc_no ? 'b-bad' : 'b-ok')}{' '}
            {badge(`other: ${kpis.plc_other}`, 'b-unk')}
          </div>
        </div>
      </section>

      {/* Main Dashboard Grid */}
      <section className="v2-dash-grid">
        {/* Left: All bots | Compliance | FW & VDA | Map | Alerts */}
        <div className="v2-card">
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

            {activeTab === 'all' ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <button type="button" className="small" onClick={() => { if (tableWrapRef.current) tableWrapRef.current.scrollLeft = 0; }}>Start</button>
                <button type="button" className="small" onClick={() => { if (tableWrapRef.current) tableWrapRef.current.scrollLeft -= 320; }}>&larr; Left</button>
                <button type="button" className="small" onClick={() => { if (tableWrapRef.current) tableWrapRef.current.scrollLeft += 320; }}>Right &rarr;</button>
                <button type="button" className="small" onClick={exportCsv}>Export CSV</button>
              </div>
            ) : null}

            {activeTab === 'compliance' ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <label className="v2-chk">
                  <input type="checkbox" checked={onlyMismatches} onChange={(e) => setOnlyMismatches(e.target.checked)} />
                  Show only mismatches
                </label>
                <button type="button" className="small" onClick={exportComplianceCsv}>Export Compliance CSV</button>
              </div>
            ) : null}
          </div>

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
        </div>

        {/* Right Column: VDA versions + FW wrong components */}
        <div className="v2-right-col">
          <aside className="v2-card">
            <div className="v2-card-head">
              <div className="v2-card-title">VDA versions</div>
              {badge(typeFilter === 'all' ? 'All reachable' : `${typeFilter} reachable`, 'b-neu')}
            </div>
            <div className="v2-chart-body">
              {vdaBars.length === 0 ? (
                <div className="muted">No reachable bots in filter.</div>
              ) : vdaBars.map((bar) => (
                <button
                  key={bar.version}
                  type="button"
                  className={`v2-bar-row clickable${vdaFilter === bar.version ? ' selected' : ''}`}
                  onClick={() => setVdaFilter((prev) => (prev === bar.version ? 'all' : bar.version))}
                  title={`Click to filter by ${bar.version}`}
                >
                  <div className="v2-bar-label mono">{bar.version}</div>
                  <div className="v2-bar-track"><div className={`v2-bar-fill ${bar.isWrong ? 'f-crit' : 'f-ok'}`} style={{ width: `${bar.pct}%` }} /></div>
                  <div className="v2-bar-val">{bar.count}</div>
                </button>
              ))}
            </div>
          </aside>

          <aside className="v2-card">
            <div className="v2-card-head">
              <div className="v2-card-title">FW wrong components</div>
              {badge(typeFilter === 'all' ? 'All reachable' : `${typeFilter} reachable`, 'b-neu')}
            </div>
            <div className="v2-chart-body">
              {fwBars.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ok)', fontWeight: 600 }}>All checked FW components match baseline.</div>
              ) : fwBars.map((bar) => (
                <button
                  key={bar.component}
                  type="button"
                  className={`v2-bar-row clickable${fwComp === bar.component ? ' selected' : ''}`}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 4, padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 6 }}
                  onClick={() => setFwComp((prev) => (prev === bar.component ? '' : bar.component))}
                  title={`Click to filter bots where ${bar.component} differs`}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 36px', alignItems: 'center', gap: 8 }}>
                    <div className="v2-bar-label mono">{bar.component}</div>
                    <div className="v2-bar-val"><strong>{bar.count}</strong></div>
                  </div>
                  <div className="v2-bar-track"><div className="v2-bar-fill f-crit" style={{ width: `${bar.pct}%` }} /></div>
                  <div className="mono muted" style={{ fontSize: 10.5, overflowWrap: 'anywhere' }}>
                    <div>Baseline: {bar.expected}</div>
                    <div>Most common actual: {bar.mostCommonActual}</div>
                  </div>
                </button>
              ))}
            </div>
          </aside>
        </div>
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

      <TableSettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        activeType={typeFilter}
        thresholds={effectiveThresholds}
        defaultThresholds={baselineDefaultThresholds}
        onChangeThresholds={handleChangeThresholds}
        onResetThresholds={handleResetThresholds}
        catalog={catalogForType}
        visibleCols={visibleCols}
        defaultCols={defaultColsForType}
        onChangeVisibleCols={handleSaveCols}
        baselineCheckedFw={baselineCheckedFw}
      />
    </div>
  );
}
