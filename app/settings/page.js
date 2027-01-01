'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useBaselines } from '@/components/BaselineContext';
import NewBaselineCard from '@/components/NewBaselineCard';
import { Msg } from '@/components/ui';
import {
  cloneTypeBaseline,
  createBlankTypeBaseline,
  diffBaselineSnapshots,
  emptyTypeBaseline,
  proposeBaselineFromFleet,
} from '@/lib/baselines';
import { buildFwBaselineContext, isColumnApplicableToType } from '@/lib/column-meta';
import { FW_VERSIONS_PREFIX, HTM_SPEED_COL, VTM_SPEED_COL, shortLabel, wantedSet } from '@/lib/constants';
import { DEFAULT_EXTRA_SHOW, normalizeExtraColumns } from '@/lib/extra-columns';
import { downloadBlob } from '@/lib/download';
import { readColumnNames } from '@/lib/parse';
import { fmtDate, sendJson, useApi } from '@/lib/useApi';

const SUGGEST = [
  'fw.hardware.basic.max_speed', 'fw.hardware.basic.loaded_max_speed', 'fw.hardware.basic.max_acc_speed',
  'fw.hardware.basic.max_angular_speed', 'fw.hardware.basic.max_angular_acc_speed',
  'fw.system.nav.config.barrier_params.obs_limit_speed', 'fw.system.nav.config.barrier_params.obs_creep_speed',
];

const BUILTIN_SET = wantedSet([]);
const isBuiltin = (name) => BUILTIN_SET.has(name) || name.startsWith('app_') || name.startsWith('fw.PTS.basic_info.versions.');
const PAGE_SIZE = 100;
const LS_HELP_DISMISSED = 'bfc_settings_help_dismissed_v1';
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

function areExtraItemsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.key !== y.key) return false;
    if (String(x.label ?? '') !== String(y.label ?? '')) return false;
    if (String(x.expected ?? '') !== String(y.expected ?? '')) return false;
    const sx = Array.isArray(x.show) ? [...x.show].sort().join(',') : '';
    const sy = Array.isArray(y.show) ? [...y.show].sort().join(',') : '';
    if (sx !== sy) return false;
  }
  return true;
}

function validateNumberStr(str, { min = 0, max = Infinity, allowEmpty = true } = {}) {
  const s = String(str ?? '').trim();
  if (!s) return allowEmpty ? '' : 'Enter a number';
  const n = Number(s);
  if (!Number.isFinite(n)) return 'Must be a valid number';
  if (n < min) return `Must be at least ${min}`;
  if (n > max) return `Must be ${max} or less`;
  return '';
}

function validateIpStr(str) {
  const s = String(str ?? '').trim();
  if (!s) return '';
  if (!IPV4_RE.test(s)) return 'Enter a valid IPv4 address (e.g. 10.70.0.76)';
  return '';
}

function InfoTip({ text, label = 'Show raw field key' }) {
  if (!text) return null;
  return (
    <span className="bs-info-wrap">
      <button
        type="button"
        className="bs-info-btn"
        aria-label={`${label}: ${text}`}
        title={text}
      >
        i
      </button>
      <span className="bs-info-pop mono" role="tooltip">{text}</span>
    </span>
  );
}

function FleetHint({ value, count, total, currentValue, unit = '', onUse, fallbackText = '' }) {
  if (!value) {
    return fallbackText ? <div className="bs-hint">{fallbackText}</div> : null;
  }
  const matches = String(currentValue ?? '').trim() === String(value).trim();
  const unitSuffix = unit ? ` ${unit}` : '';
  return (
    <div className="bs-hint">
      <span>
        Fleet usual: <strong className="mono bs-wrap-any">{value}{unitSuffix}</strong>
        {total > 0 ? <span className="bs-tabnums"> ({count} of {total} bots)</span> : null}
      </span>
      {!matches && onUse ? (
        <button type="button" className="bs-use-btn" onClick={() => onUse(value)}>
          Use
        </button>
      ) : matches ? (
        <span className="bs-matches-tag">Matches fleet</span>
      ) : null}
    </div>
  );
}

export default function Settings() {
  const s = useApi('/api/settings?includeColumns=1');
  const latest = useApi('/api/imports/latest');
  const imports = useApi('/api/imports');
  const { store, activeBaseline, setBaselinesStoreLocal } = useBaselines();

  const [newBaselineOpen, setNewBaselineOpen] = useState(false);
  const [editId, setEditId] = useState('');
  const [editName, setEditName] = useState('');
  const [editHtm, setEditHtm] = useState(null);
  const [editVtm, setEditVtm] = useState(null);
  const [editTab, setEditTab] = useState('HTM');
  const [saveNote, setSaveNote] = useState('');
  const [savingBase, setSavingBase] = useState(false);

  // Menu & inline action state
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuMode, setMenuMode] = useState('list'); // 'list' | 'new' | 'rename' | 'delete'
  const [menuInput, setMenuInput] = useState('');
  const menuRef = useRef(null);

  // First-time help banner
  const [helpDismissed, setHelpDismissed] = useState(true);

  // Speed tolerance reveal & numeric drafts for smooth typing + validation
  const [showTolerance, setShowTolerance] = useState({ HTM: false, VTM: false });
  const [drafts, setDrafts] = useState({
    speed: '',
    tolerance: '0',
    timeTol: '60',
    diskPct: '85',
    ramPct: '85',
    camRecheckPos: '700',
    camRecheckThresh: '25',
  });

  // Firmware table controls
  const [fwSearch, setFwSearch] = useState('');
  const [fwFilter, setFwFilter] = useState('all'); // 'all' | 'differs' | 'ignored'
  const [showAddComp, setShowAddComp] = useState(false);
  const [newComp, setNewComp] = useState('');
  const prevFwVerRef = useRef({});

  // History diff & Extra Excel columns
  const [verA, setVerA] = useState('');
  const [verB, setVerB] = useState('');
  const fileRef = useRef(null);
  const importJsonRef = useRef(null);
  const [extraItems, setExtraItems] = useState([]);
  const [savedExtraItems, setSavedExtraItems] = useState([]);
  const [extraLoaded, setExtraLoaded] = useState(false);
  const [savingExtra, setSavingExtra] = useState(false);
  const [manualExtraInput, setManualExtraInput] = useState('');
  const [extraSaveNote, setExtraSaveNote] = useState(null);
  const [toast, setToast] = useState(null);
  const extraDirtyRef = useRef(false);
  const extraLoadedRef = useRef(false);
  const [excelCols, setExcelCols] = useState([]);
  const [colSearch, setColSearch] = useState('');
  const [colFilter, setColFilter] = useState('ALL');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [scanning, setScanning] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    try {
      setHelpDismissed(localStorage.getItem(LS_HELP_DISMISSED) === '1');
    } catch {
      setHelpDismissed(false);
    }
  }, []);

  useEffect(() => {
    if (!store.items.length) return;
    if (!editId || !store.items.some((b) => b.id === editId)) {
      setEditId(store.activeId || store.items[0].id);
    }
  }, [store, editId]);

  const currentBaseline = useMemo(
    () => store.items.find((b) => b.id === editId) || store.items[0],
    [store, editId]
  );

  // Reset form state when baseline changes
  useEffect(() => {
    if (!currentBaseline) return;
    setEditName(currentBaseline.name);
    setEditHtm(cloneTypeBaseline(currentBaseline.htm, 'HTM'));
    setEditVtm(cloneTypeBaseline(currentBaseline.vtm, 'VTM'));
    setShowTolerance({
      HTM: Number(currentBaseline.htm?.speed?.tolerance || 0) !== 0,
      VTM: Number(currentBaseline.vtm?.speed?.tolerance || 0) !== 0,
    });
    prevFwVerRef.current = {};
    const hist = currentBaseline.history || [];
    if (hist.length >= 2) {
      setVerA(String(hist[hist.length - 2].version));
      setVerB(String(hist[hist.length - 1].version));
    } else if (hist.length === 1) {
      setVerA(String(hist[0].version));
      setVerB(String(hist[0].version));
    }
  }, [currentBaseline]);

  // Sync drafts whenever active type tab or edited config resets
  const activeCfg = editTab === 'HTM' ? editHtm : editVtm;
  useEffect(() => {
    if (!activeCfg) return;
    setDrafts({
      speed: String(activeCfg.speed?.primary ?? ''),
      tolerance: String(activeCfg.speed?.tolerance ?? 0),
      timeTol: String(activeCfg.time?.toleranceSec ?? 60),
      diskPct: String(activeCfg.thresholds?.diskPct ?? 85),
      ramPct: String(activeCfg.thresholds?.ramPct ?? 85),
      camRecheckPos: String(activeCfg.cameraRecheck?.position ?? '700'),
      camRecheckThresh: String(activeCfg.cameraRecheck?.threshold ?? '25'),
    });
  }, [editTab, currentBaseline?.id, activeCfg?.speed?.primary, activeCfg?.speed?.tolerance, activeCfg?.time?.toleranceSec, activeCfg?.thresholds?.diskPct, activeCfg?.thresholds?.ramPct, activeCfg?.cameraRecheck?.position, activeCfg?.cameraRecheck?.threshold]);

  useEffect(() => {
    if (!s.data) return;
    const norm = normalizeExtraColumns(s.data.extraColumns || []);
    setSavedExtraItems(norm);
    if (!extraLoadedRef.current || !extraDirtyRef.current) {
      setExtraItems(norm.map((x) => ({ ...x, show: [...x.show] })));
    }
    extraLoadedRef.current = true;
    setExtraLoaded(true);
    if (Array.isArray(s.data.excelColumns)) setExcelCols(s.data.excelColumns);
  }, [s.data]);

  useEffect(() => {
    if (!toast) return undefined;
    const id = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(id);
  }, [toast]);

  // Close actions menu on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
        setMenuMode('list');
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setMenuMode('list');
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // Always compute fleet usual values from latest snapshot so hints & status dots show immediately
  const fleetSupport = useMemo(() => {
    const records = latest.data?.records || [];
    if (!records.length) return null;
    const { support } = proposeBaselineFromFleet(records, null);
    return support;
  }, [latest.data]);

  const dirtyChanges = useMemo(() => {
    if (!currentBaseline || !editHtm || !editVtm) return [];
    const diffs = diffBaselineSnapshots(
      { htm: currentBaseline.htm, vtm: currentBaseline.vtm },
      { htm: editHtm, vtm: editVtm }
    );
    if (editName !== currentBaseline.name) {
      diffs.unshift({ type: 'Baseline', field: 'Name', from: currentBaseline.name, to: editName });
    }
    return diffs;
  }, [currentBaseline, editHtm, editVtm, editName]);

  const dirtyCount = dirtyChanges.length;
  const extraDirty = extraLoaded && (!areExtraItemsEqual(extraItems, savedExtraItems) || manualExtraInput.trim() !== '');
  extraDirtyRef.current = extraDirty;
  const hasUnsavedChanges = dirtyCount > 0 || extraDirty;

  // Warn before closing tab or navigating away with unsaved changes
  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const onLinkClick = (e) => {
      const anchor = e.target?.closest?.('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#') || anchor.target === '_blank') return;
      const confirmText = dirtyCount > 0 && extraDirty
        ? 'You have unsaved baseline and extra column changes. Leave without saving?'
        : (extraDirty
          ? 'You have unsaved extra column changes. Leave without saving?'
          : 'You have unsaved baseline changes. Leave without saving?');
      if (!window.confirm(confirmText)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onLinkClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onLinkClick, true);
    };
  }, [hasUnsavedChanges, dirtyCount, extraDirty]);

  const setActiveCfg = (updater) => {
    if (editTab === 'HTM') setEditHtm((prev) => updater(prev));
    else setEditVtm((prev) => updater(prev));
  };

  const typSup = fleetSupport?.[editTab] || null;

  const fwBaselineCtx = useMemo(
    () => buildFwBaselineContext(editHtm?.fwVersions, editVtm?.fwVersions),
    [editHtm?.fwVersions, editVtm?.fwVersions]
  );

  const allTypeFwEntries = useMemo(() => {
    if (!activeCfg) return [];
    const entries = Object.entries(activeCfg.fwVersions || {});
    return entries
      .filter(([comp]) => {
        if (typSup?.fw && typSup.fw[comp]) return true;
        return isColumnApplicableToType(FW_VERSIONS_PREFIX + comp, editTab, fwBaselineCtx);
      })
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([comp, ver]) => {
        const fs = typSup?.fw?.[comp] || null;
        const fleetVal = fs?.value || '';
        const normVer = String(ver ?? '').trim();
        const mode = normVer.toLowerCase() === 'ignore'
          ? 'ignore'
          : (normVer.toLowerCase() === 'absent' ? 'absent' : 'version');
        const matchesFleet = mode === 'version' && Boolean(fleetVal) && fleetVal !== 'absent' && normVer === fleetVal;
        const differsFromFleet = mode === 'version' && Boolean(fleetVal) && normVer !== fleetVal;
        const statusDot = mode === 'ignore' || mode === 'absent'
          ? 'grey'
          : (matchesFleet ? 'green' : (differsFromFleet ? 'amber' : 'grey'));
        return { comp, ver: normVer, fs, fleetVal, mode, differsFromFleet, statusDot };
      });
  }, [activeCfg, typSup, editTab, fwBaselineCtx]);

  const fwCounts = useMemo(() => {
    let differs = 0;
    let ignored = 0;
    for (const row of allTypeFwEntries) {
      if (row.differsFromFleet) differs++;
      if (row.mode === 'ignore') ignored++;
    }
    return { all: allTypeFwEntries.length, differs, ignored };
  }, [allTypeFwEntries]);

  const visibleFwRows = useMemo(() => {
    const q = fwSearch.trim().toLowerCase();
    return allTypeFwEntries.filter((row) => {
      if (fwFilter === 'differs' && !row.differsFromFleet) return false;
      if (fwFilter === 'ignored' && row.mode !== 'ignore') return false;
      if (q && !row.comp.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allTypeFwEntries, fwSearch, fwFilter]);

  const versionDiff = useMemo(() => {
    const hist = currentBaseline?.history || [];
    const a = hist.find((h) => String(h.version) === verA);
    const b = hist.find((h) => String(h.version) === verB);
    if (!a || !b || verA === verB) return [];
    return diffBaselineSnapshots(a, b);
  }, [currentBaseline, verA, verB]);

  const selectedList = useMemo(() => extraItems.map((x) => x.key), [extraItems]);
  const selectedSet = useMemo(() => new Set(selectedList), [selectedList]);
  const addExtraKeys = (keys) => {
    const cleanKeys = keys.map((k) => String(k || '').trim()).filter(Boolean);
    if (!cleanKeys.length) return;
    setExtraItems((prev) => {
      const have = new Set(prev.map((x) => x.key));
      const additions = [];
      for (const key of cleanKeys) {
        if (!have.has(key)) {
          have.add(key);
          additions.push({ key, label: '', show: [...DEFAULT_EXTRA_SHOW], expected: '' });
        }
      }
      return additions.length ? [...prev, ...additions] : prev;
    });
  };
  const removeExtraItem = (key) => {
    setExtraItems((prev) => prev.filter((x) => x.key !== key));
  };
  const updateExtraItem = (key, patch) => {
    setExtraItems((prev) => prev.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  };
  const toggleExtraShow = (key, mode) => {
    setExtraItems((prev) => prev.map((x) => {
      if (x.key !== key) return x;
      const has = x.show.includes(mode);
      const nextShow = has ? x.show.filter((m) => m !== mode) : [...x.show, mode];
      return { ...x, show: nextShow };
    }));
  };
  const toggleCol = (name) => {
    if (selectedSet.has(name)) removeExtraItem(name);
    else addExtraKeys([name]);
  };
  const builtinCount = useMemo(() => excelCols.filter((c) => isBuiltin(c)).length, [excelCols]);
  const filteredCols = useMemo(() => {
    const q = colSearch.trim().toLowerCase();
    return excelCols.filter((name) => {
      if (colFilter === 'SELECTED' && !selectedSet.has(name)) return false;
      if (colFilter === 'BUILTIN' && !isBuiltin(name)) return false;
      if (q && !name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [excelCols, colSearch, colFilter, selectedSet]);
  const shownCols = filteredCols.slice(0, limit);

  async function runBaselineAction(payload, okText) {
    setMsg(null);
    setSavingBase(true);
    try {
      const nextStore = await sendJson('/api/baselines', 'POST', payload);
      setBaselinesStoreLocal(nextStore);
      setMsg({ kind: 'ok', text: okText });
      return nextStore;
    } catch (e) {
      setMsg({ kind: 'err', text: e.message });
      return null;
    } finally {
      setSavingBase(false);
    }
  }

  function onFillFromFleet() {
    const records = latest.data?.records || [];
    if (!records.length) {
      setMsg({ kind: 'err', text: 'No imported snapshot found yet. Import a bot_details_fetch.xlsx file first.' });
      return;
    }
    const { proposal } = proposeBaselineFromFleet(records, { htm: editHtm, vtm: editVtm });
    setEditHtm(proposal.htm);
    setEditVtm(proposal.vtm);
    setMsg({ kind: 'ok', text: `Filled proposed values from ${records.length} bots. Review below and click "Save baseline".` });
  }

  function onDiscardChanges() {
    if (!currentBaseline) return;
    setEditName(currentBaseline.name);
    setEditHtm(cloneTypeBaseline(currentBaseline.htm, 'HTM'));
    setEditVtm(cloneTypeBaseline(currentBaseline.vtm, 'VTM'));
    setShowTolerance({
      HTM: Number(currentBaseline.htm?.speed?.tolerance || 0) !== 0,
      VTM: Number(currentBaseline.vtm?.speed?.tolerance || 0) !== 0,
    });
    setSaveNote('');
    setMsg(null);
  }

  function onExportJson() {
    if (!currentBaseline) return;
    const payload = {
      name: editName || currentBaseline.name,
      exportedAt: new Date().toISOString(),
      htm: editHtm,
      vtm: editVtm,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const safe = (editName || 'baseline').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    downloadBlob(blob, `${safe}.json`);
    setMenuOpen(false);
    setMenuMode('list');
  }

  async function onImportJson(file) {
    if (!file) return;
    setMenuOpen(false);
    setMenuMode('list');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const nextStore = await runBaselineAction(
        { action: 'importJson', baseline: parsed, activate: false },
        `Imported baseline "${parsed.name || file.name}".`
      );
      if (nextStore && nextStore.items.length) {
        setEditId(nextStore.items[nextStore.items.length - 1].id);
      }
    } catch (e) {
      setMsg({ kind: 'err', text: 'Could not import JSON: ' + e.message });
    }
  }

  async function saveExtraColumns(body, ok) {
    setMsg(null);
    setExtraSaveNote(null);
    setSavingExtra(true);
    try {
      const saved = await sendJson('/api/settings', 'PUT', body);
      const norm = normalizeExtraColumns(
        saved && Array.isArray(saved.extraColumns) ? saved.extraColumns : (body?.extraColumns || [])
      );
      setSavedExtraItems(norm);
      setExtraItems(norm.map((x) => ({ ...x, show: [...x.show] })));
      extraDirtyRef.current = false;
      s.reload();
      setMsg({ kind: 'ok', text: ok });
      setExtraSaveNote({ kind: 'ok', text: ok });
      setToast({ kind: 'ok', text: 'Saved' });
    } catch (e) {
      setMsg({ kind: 'err', text: e.message });
      setExtraSaveNote({ kind: 'err', text: e.message });
      setToast({ kind: 'err', text: e.message });
    } finally {
      setSavingExtra(false);
    }
  }

  function handleSaveExtraColumns() {
    const pendingKeys = manualExtraInput.split('\n').map((x) => x.trim()).filter(Boolean);
    let nextItems = extraItems;
    if (pendingKeys.length) {
      const have = new Set(extraItems.map((x) => x.key));
      const additions = [];
      for (const key of pendingKeys) {
        if (!have.has(key)) {
          have.add(key);
          additions.push({ key, label: '', show: [...DEFAULT_EXTRA_SHOW], expected: '' });
        }
      }
      nextItems = [...extraItems, ...additions];
      setExtraItems(nextItems);
      setManualExtraInput('');
    }
    saveExtraColumns({ extraColumns: normalizeExtraColumns(nextItems) }, 'Extra columns saved.');
  }

  function handleDiscardExtraColumns() {
    setExtraItems(savedExtraItems.map((x) => ({ ...x, show: [...x.show] })));
    setManualExtraInput('');
    setExtraSaveNote(null);
  }

  async function onScanExcel(file) {
    if (!file) return;
    setScanning(true);
    setMsg(null);
    try {
      const cols = await readColumnNames(file);
      setExcelCols(cols);
      setLimit(PAGE_SIZE);
      try {
        await sendJson('/api/settings', 'PUT', { excelColumns: cols });
        setMsg({ kind: 'ok', text: `Loaded and saved ${cols.length.toLocaleString()} columns from ${file.name}.` });
      } catch (e) {
        setMsg({ kind: 'ok', text: `Loaded ${cols.length.toLocaleString()} columns from ${file.name} (shown here; could not save to server: ${e.message}).` });
      }
    } catch (e) {
      setMsg({ kind: 'err', text: 'Could not read columns from ' + file.name + ': ' + e.message });
    } finally {
      setScanning(false);
    }
  }

  function handleDismissHelp() {
    setHelpDismissed(true);
    try {
      localStorage.setItem(LS_HELP_DISMISSED, '1');
    } catch {}
  }

  function handleSetFwMode(comp, curVer, nextMode) {
    if (nextMode === 'ignore') {
      if (curVer && curVer !== 'ignore' && curVer !== 'absent') {
        prevFwVerRef.current[comp] = curVer;
      }
      setActiveCfg((p) => ({ ...p, fwVersions: { ...p.fwVersions, [comp]: 'ignore' } }));
    } else if (nextMode === 'absent') {
      if (curVer && curVer !== 'ignore' && curVer !== 'absent') {
        prevFwVerRef.current[comp] = curVer;
      }
      setActiveCfg((p) => ({ ...p, fwVersions: { ...p.fwVersions, [comp]: 'absent' } }));
    } else {
      const restored = prevFwVerRef.current[comp];
      const fleetVal = typSup?.fw?.[comp]?.value;
      const nextVal = restored || (fleetVal && fleetVal !== 'absent' ? fleetVal : '');
      setActiveCfg((p) => ({ ...p, fwVersions: { ...p.fwVersions, [comp]: nextVal } }));
    }
  }

  function handleSetAllFwToFleet() {
    if (!typSup?.fw) return;
    setActiveCfg((p) => {
      const next = { ...p.fwVersions };
      for (const row of allTypeFwEntries) {
        const fv = row.fs?.value;
        if (fv && fv !== 'absent') next[row.comp] = fv;
        else if (fv === 'absent') next[row.comp] = 'ignore';
      }
      return { ...p, fwVersions: next };
    });
  }

  function handleResetFw() {
    if (!currentBaseline) return;
    const saved = cloneTypeBaseline(currentBaseline[editTab.toLowerCase()], editTab);
    setActiveCfg((p) => ({ ...p, fwVersions: saved.fwVersions }));
  }

  function handleResetFwToDefault() {
    const def = emptyTypeBaseline(editTab);
    setActiveCfg((p) => ({ ...p, fwVersions: def.fwVersions }));
    setMsg({ kind: 'ok', text: `Reset ${editTab} firmware list to built-in default (Baseline 1.0). Review changes and click Save to apply.` });
  }

  if (s.error) return <Msg kind="err">{s.error}</Msg>;
  if ((s.loading && !s.data) || !editHtm || !editVtm || !activeCfg) return <p className="muted">Loading…</p>;

  const isActive = currentBaseline && currentBaseline.id === store.activeId;
  const primarySpeedCol = editTab === 'HTM' ? HTM_SPEED_COL : VTM_SPEED_COL;

  const isEmptyBaseline =
    !activeCfg.vdaVersion &&
    !activeCfg.speed.primary &&
    !activeCfg.map.expectedMd5 &&
    Object.keys(activeCfg.fwVersions || {}).length === 0;

  // Inline validations
  const speedErr = validateNumberStr(drafts.speed, { min: 0, allowEmpty: true });
  const tolErr = validateNumberStr(drafts.tolerance, { min: 0, allowEmpty: false });
  const timeTolErr = validateNumberStr(drafts.timeTol, { min: 0, allowEmpty: false });
  const diskErr = validateNumberStr(drafts.diskPct, { min: 1, max: 100, allowEmpty: false });
  const ramErr = validateNumberStr(drafts.ramPct, { min: 1, max: 100, allowEmpty: false });
  const plcIpErr = validateIpStr(activeCfg.plc.expectedIp);
  const camPosErr = editTab === 'VTM' ? validateNumberStr(drafts.camRecheckPos, { min: 0, allowEmpty: false }) : null;
  const camThreshErr = editTab === 'VTM' ? validateNumberStr(drafts.camRecheckThresh, { min: 0, allowEmpty: false }) : null;
  const hasValidationErrors = Boolean(speedErr || tolErr || timeTolErr || diskErr || ramErr || plcIpErr || camPosErr || camThreshErr);

  const visibleExtras = (activeCfg.speed.extras || []).filter(
    (ex) => !ex.column || isColumnApplicableToType(ex.column, editTab, fwBaselineCtx)
  );

  return (
    <div className="bs-page">
      {/* 1. TOP BAR (one row) */}
      <header className="v2-card bs-topbar">
        <div className="bs-topbar-left">
          <label className="bs-select-label">
            <span>Editing baseline:</span>
            <select
              value={currentBaseline?.id || ''}
              onChange={(e) => {
                if (dirtyCount > 0 && !window.confirm('Discard unsaved changes and switch baseline?')) return;
                setEditId(e.target.value);
              }}
              aria-label="Editing baseline"
            >
              {store.items.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </label>
          {isActive ? (
            <span className="v2-badge b-ok">Active</span>
          ) : (
            <button
              type="button"
              className="small"
              disabled={savingBase}
              onClick={() => runBaselineAction({ action: 'activate', id: currentBaseline.id }, `Marked "${currentBaseline.name}" as Active.`)}
            >
              Set active
            </button>
          )}
          <div className="v2-seg" role="tablist" aria-label="Bot type">
            <button
              type="button"
              role="tab"
              aria-selected={editTab === 'HTM'}
              className={editTab === 'HTM' ? 'active' : ''}
              onClick={() => setEditTab('HTM')}
            >
              HTM
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={editTab === 'VTM'}
              className={editTab === 'VTM' ? 'active' : ''}
              onClick={() => setEditTab('VTM')}
            >
              VTM
            </button>
          </div>
        </div>

        <div className="bs-topbar-right">
          <button
            type="button"
            className={newBaselineOpen ? 'primary' : undefined}
            onClick={() => setNewBaselineOpen((v) => !v)}
          >
            + New baseline
          </button>

          <button
            type="button"
            className="primary"
            onClick={onFillFromFleet}
            disabled={latest.loading || savingBase}
          >
            Fill from fleet{latest.data?.records?.length ? ` (${latest.data.records.length})` : ''}
          </button>

          <div className="bs-menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="bs-more-btn"
              aria-label="Baseline actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => {
                setMenuOpen((o) => !o);
                setMenuMode('list');
              }}
            >
              &hellip;
            </button>

            {menuOpen ? (
              <div className="bs-menu" role="menu">
                {menuMode === 'list' ? (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      className="bs-menu-item"
                      onClick={() => {
                        setMenuInput(`Baseline ${store.items.length + 1}.0`);
                        setMenuMode('new');
                      }}
                    >
                      New empty baseline
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="bs-menu-item"
                      disabled={savingBase}
                      onClick={async () => {
                        setMenuOpen(false);
                        const next = await runBaselineAction(
                          { action: 'duplicate', id: currentBaseline.id },
                          `Duplicated "${currentBaseline.name}".`
                        );
                        if (next && next.items.length) setEditId(next.items[next.items.length - 1].id);
                      }}
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="bs-menu-item"
                      onClick={() => {
                        setMenuInput(editName);
                        setMenuMode('rename');
                      }}
                    >
                      Rename
                    </button>
                    <div className="bs-menu-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="bs-menu-item"
                      onClick={onExportJson}
                    >
                      Export JSON
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="bs-menu-item"
                      onClick={() => importJsonRef.current && importJsonRef.current.click()}
                    >
                      Import JSON
                    </button>
                    <div className="bs-menu-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="bs-menu-item danger"
                      disabled={savingBase || store.items.length <= 1}
                      onClick={() => setMenuMode('delete')}
                    >
                      Delete
                    </button>
                  </>
                ) : null}

                {menuMode === 'new' ? (
                  <form
                    className="bs-menu-form"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const name = menuInput.trim();
                      if (!name) return;
                      setMenuOpen(false);
                      setMenuMode('list');
                      const blank = createBlankTypeBaseline();
                      const next = await runBaselineAction(
                        { action: 'create', name, htm: blank, vtm: blank },
                        `Created empty baseline "${name}".`
                      );
                      if (next && next.items.length) setEditId(next.items[next.items.length - 1].id);
                    }}
                  >
                    <label className="bs-menu-form-label" htmlFor="bs-new-name">New baseline name</label>
                    <input
                      id="bs-new-name"
                      type="text"
                      value={menuInput}
                      onChange={(e) => setMenuInput(e.target.value)}
                      autoFocus
                    />
                    <div className="bs-menu-form-btns">
                      <button type="button" className="small" onClick={() => setMenuMode('list')}>Cancel</button>
                      <button type="submit" className="small primary" disabled={!menuInput.trim() || savingBase}>Create</button>
                    </div>
                  </form>
                ) : null}

                {menuMode === 'rename' ? (
                  <form
                    className="bs-menu-form"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const name = menuInput.trim();
                      if (!name) return;
                      setMenuOpen(false);
                      setMenuMode('list');
                      await runBaselineAction(
                        { action: 'rename', id: currentBaseline.id, name },
                        `Renamed baseline to "${name}".`
                      );
                    }}
                  >
                    <label className="bs-menu-form-label" htmlFor="bs-ren-name">Rename baseline</label>
                    <input
                      id="bs-ren-name"
                      type="text"
                      value={menuInput}
                      onChange={(e) => setMenuInput(e.target.value)}
                      autoFocus
                    />
                    <div className="bs-menu-form-btns">
                      <button type="button" className="small" onClick={() => setMenuMode('list')}>Cancel</button>
                      <button type="submit" className="small primary" disabled={!menuInput.trim() || savingBase}>Rename</button>
                    </div>
                  </form>
                ) : null}

                {menuMode === 'delete' ? (
                  <div className="bs-menu-form">
                    <div className="bs-menu-confirm-txt">
                      Delete <strong>{currentBaseline.name}</strong>? This cannot be undone.
                    </div>
                    <div className="bs-menu-form-btns">
                      <button type="button" className="small" onClick={() => setMenuMode('list')}>Cancel</button>
                      <button
                        type="button"
                        className="small danger"
                        disabled={savingBase}
                        onClick={async () => {
                          setMenuOpen(false);
                          setMenuMode('list');
                          await runBaselineAction(
                            { action: 'delete', id: currentBaseline.id },
                            `Deleted "${currentBaseline.name}".`
                          );
                        }}
                      >
                        Confirm delete
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <input
            ref={importJsonRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; onImportJson(f); }}
          />
        </div>
      </header>

      <Msg kind={msg && msg.kind}>{msg && msg.text}</Msg>

      {newBaselineOpen ? (
        <NewBaselineCard
          store={store}
          activeBaseline={activeBaseline}
          latestImportData={latest.data}
          latestLoading={latest.loading}
          importsList={imports.data}
          savingBase={savingBase}
          onClose={() => setNewBaselineOpen(false)}
          onCreateBaseline={async (payload, createdName) => {
            const nextStore = await runBaselineAction(
              payload,
              `Created baseline "${createdName}". Active baseline remains "${activeBaseline?.name || 'Active'}".`
            );
            if (nextStore && nextStore.items.length) {
              setNewBaselineOpen(false);
              if (dirtyCount === 0) {
                setEditId(nextStore.items[nextStore.items.length - 1].id);
              }
            }
          }}
        />
      ) : null}

      {/* 7. FIRST-TIME HELP */}
      {isEmptyBaseline && !helpDismissed ? (
        <div className="bs-help-banner" role="region" aria-label="Quick setup guide">
          <div className="bs-help-steps">
            <span className="bs-help-step"><strong>1</strong> Click <strong>Fill from fleet</strong></span>
            <span className="bs-help-arrow" aria-hidden="true">&rarr;</span>
            <span className="bs-help-step"><strong>2</strong> Fix anything that is wrong</span>
            <span className="bs-help-arrow" aria-hidden="true">&rarr;</span>
            <span className="bs-help-step"><strong>3</strong> Save baseline</span>
          </div>
          <button type="button" className="small bs-dismiss-btn" onClick={handleDismissHelp}>
            Dismiss
          </button>
        </div>
      ) : null}

      {/* 2a. FIRMWARE VERSIONS */}
      <section className="v2-card bs-card" aria-labelledby="bs-sec-fw">
        <div className="bs-card-head">
          <h2 id="bs-sec-fw" className="bs-card-title">{editTab} Firmware versions</h2>
          <p className="bs-card-desc">Which version each component should run.</p>
        </div>

        <div className="bs-card-body">
          {/* VDA version field */}
          <div className="bs-field-grid">
            <div className="bs-field">
              <div className="bs-field-label-row">
                <label htmlFor="bs-vda-input" className="bs-field-label">VDA version</label>
                <InfoTip text="vda_version" />
              </div>
              <div className="bs-input-row">
                <input
                  id="bs-vda-input"
                  type="text"
                  className="mono"
                  value={activeCfg.vdaVersion}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, vdaVersion: e.target.value }))}
                  placeholder={typSup?.vda?.value || 'Not set'}
                />
              </div>
              <FleetHint
                value={typSup?.vda?.value}
                count={typSup?.vda?.count || 0}
                total={typSup?.vda?.total || 0}
                currentValue={activeCfg.vdaVersion}
                onUse={(val) => setActiveCfg((p) => ({ ...p, vdaVersion: val }))}
                fallbackText="Leave blank to compare against the fleet majority."
              />
            </div>
          </div>

          {/* Firmware table toolbar */}
          <div className="bs-fw-toolbar">
            <input
              type="search"
              value={fwSearch}
              onChange={(e) => setFwSearch(e.target.value)}
              placeholder="Search components..."
              aria-label="Search firmware components"
              className="bs-fw-search"
            />
            <div className="bs-filter-chips" role="group" aria-label="Filter firmware rows">
              <button
                type="button"
                className={`bs-chip${fwFilter === 'all' ? ' active' : ''}`}
                onClick={() => setFwFilter('all')}
              >
                All <span className="bs-tabnums">({fwCounts.all})</span>
              </button>
              <button
                type="button"
                className={`bs-chip${fwFilter === 'differs' ? ' active' : ''}`}
                onClick={() => setFwFilter('differs')}
              >
                Differs from fleet <span className="bs-tabnums">({fwCounts.differs})</span>
              </button>
              <button
                type="button"
                className={`bs-chip${fwFilter === 'ignored' ? ' active' : ''}`}
                onClick={() => setFwFilter('ignored')}
              >
                Ignored <span className="bs-tabnums">({fwCounts.ignored})</span>
              </button>
            </div>
            <div className="bs-fw-bulk">
              <button
                type="button"
                className="small"
                disabled={!typSup?.fw || allTypeFwEntries.length === 0}
                onClick={handleSetAllFwToFleet}
              >
                Set all to fleet usual
              </button>
              <button
                type="button"
                className="small"
                onClick={handleResetFwToDefault}
                title={`Reset ${editTab} firmware list to built-in default (Baseline 1.0)`}
              >
                Reset to default
              </button>
              <button
                type="button"
                className="small"
                onClick={handleResetFw}
              >
                Reset
              </button>
            </div>
          </div>

          {/* Firmware table (no inner scroll box!) */}
          {allTypeFwEntries.length === 0 ? (
            <div className="bs-empty-box">
              No firmware components configured for {editTab} yet. Click <strong>Fill from fleet</strong> above or add one below.
            </div>
          ) : (
            <div className="bs-fw-table-wrap">
              <table className="bs-fw-table">
                <thead>
                  <tr>
                    <th style={{ width: 28 }} aria-label="Status" />
                    <th>Component</th>
                    <th>Expected version</th>
                    <th>Fleet usual</th>
                    <th>Mode</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleFwRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="empty">No matching components.</td>
                    </tr>
                  ) : visibleFwRows.map(({ comp, ver, fs, fleetVal, mode, statusDot }) => {
                    const dotLabel = statusDot === 'green'
                      ? 'Matches fleet usual'
                      : (statusDot === 'amber' ? 'Differs from fleet usual' : 'Ignored or absent');
                    return (
                      <tr key={comp}>
                        <td>
                          <span
                            className={`bs-dot bs-dot-${statusDot}`}
                            title={dotLabel}
                            aria-label={dotLabel}
                          />
                        </td>
                        <td className="bs-fw-comp-cell">
                          <span className="mono bold bs-wrap-any">{comp}</span>
                          <InfoTip text={`${FW_VERSIONS_PREFIX}${comp}`} />
                        </td>
                        <td>
                          {mode === 'version' ? (
                            <input
                              type="text"
                              className="mono bs-fw-ver-input"
                              value={ver}
                              placeholder={fleetVal && fleetVal !== 'absent' ? fleetVal : 'Enter version...'}
                              onChange={(e) => setActiveCfg((p) => ({
                                ...p,
                                fwVersions: { ...p.fwVersions, [comp]: e.target.value },
                              }))}
                              aria-label={`Expected version for ${comp}`}
                            />
                          ) : (
                            <span className="bs-fw-mode-note">
                              {mode === 'ignore' ? 'Ignored (not checked)' : 'Must not be installed'}
                            </span>
                          )}
                        </td>
                        <td className="bs-fw-fleet-cell">
                          {fs ? (
                            <div className="bs-fw-fleet-val">
                              <span className="mono bs-wrap-any">{fleetVal}</span>
                              <span className="bs-tabnums muted">({fs.count}/{fs.total})</span>
                            </div>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                        <td>
                          <div className="v2-seg bs-row-seg" role="group" aria-label={`Check mode for ${comp}`}>
                            <button
                              type="button"
                              className={mode === 'version' ? 'active' : ''}
                              onClick={() => handleSetFwMode(comp, ver, 'version')}
                            >
                              Version
                            </button>
                            <button
                              type="button"
                              className={mode === 'ignore' ? 'active' : ''}
                              onClick={() => handleSetFwMode(comp, ver, 'ignore')}
                            >
                              Ignore
                            </button>
                            <button
                              type="button"
                              className={mode === 'absent' ? 'active' : ''}
                              onClick={() => handleSetFwMode(comp, ver, 'absent')}
                            >
                              Absent
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Add component at bottom */}
          <div className="bs-add-comp-bar">
            {!showAddComp ? (
              <button type="button" className="small" onClick={() => setShowAddComp(true)}>
                + Add component
              </button>
            ) : (
              <form
                className="bs-add-comp-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  let c = newComp.trim();
                  if (c.startsWith(FW_VERSIONS_PREFIX)) c = c.slice(FW_VERSIONS_PREFIX.length);
                  if (!c) return;
                  setActiveCfg((p) => ({ ...p, fwVersions: { ...p.fwVersions, [c]: p.fwVersions[c] || '' } }));
                  setNewComp('');
                  setShowAddComp(false);
                }}
              >
                <input
                  type="text"
                  value={newComp}
                  onChange={(e) => setNewComp(e.target.value)}
                  placeholder="Component name (e.g. nav_process)"
                  autoFocus
                />
                <button type="submit" className="small primary" disabled={!newComp.trim()}>Add</button>
                <button type="button" className="small" onClick={() => { setShowAddComp(false); setNewComp(''); }}>Cancel</button>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* 2b. SPEED */}
      <section className="v2-card bs-card" aria-labelledby="bs-sec-speed">
        <div className="bs-card-head">
          <h2 id="bs-sec-speed" className="bs-card-title">Speed</h2>
          <p className="bs-card-desc">Expected top speed of this bot type.</p>
        </div>
        <div className="bs-card-body">
          <div className="bs-field-grid">
            <div className="bs-field">
              <div className="bs-field-label-row">
                <label htmlFor="bs-speed-input" className="bs-field-label">Forward speed</label>
                <InfoTip text={primarySpeedCol} />
              </div>
              <div className="bs-input-row">
                <input
                  id="bs-speed-input"
                  type="text"
                  inputMode="decimal"
                  className={`bs-num-input${speedErr ? ' is-invalid' : ''}`}
                  value={drafts.speed}
                  placeholder={typSup?.speed?.value || 'Not set'}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDrafts((d) => ({ ...d, speed: val }));
                    if (!validateNumberStr(val, { min: 0, allowEmpty: true })) {
                      setActiveCfg((p) => ({ ...p, speed: { ...p.speed, primary: val.trim() } }));
                    }
                  }}
                />
                <span className="bs-unit">m/s</span>

                {showTolerance[editTab] || Number(activeCfg.speed.tolerance) !== 0 ? (
                  <div className="bs-tol-inline">
                    <span className="muted">&plusmn;</span>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      aria-label="Speed tolerance in m/s"
                      className={`bs-num-input bs-num-sm${tolErr ? ' is-invalid' : ''}`}
                      value={drafts.tolerance}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDrafts((d) => ({ ...d, tolerance: val }));
                        if (!validateNumberStr(val, { min: 0, allowEmpty: false })) {
                          setActiveCfg((p) => ({ ...p, speed: { ...p.speed, tolerance: Number(val) } }));
                        }
                      }}
                    />
                    <span className="bs-unit">m/s</span>
                    <button
                      type="button"
                      className="bs-link-btn"
                      onClick={() => {
                        setShowTolerance((t) => ({ ...t, [editTab]: false }));
                        setDrafts((d) => ({ ...d, tolerance: '0' }));
                        setActiveCfg((p) => ({ ...p, speed: { ...p.speed, tolerance: 0 } }));
                      }}
                    >
                      remove
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="bs-link-btn"
                    onClick={() => setShowTolerance((t) => ({ ...t, [editTab]: true }))}
                  >
                    add tolerance
                  </button>
                )}
              </div>
              {speedErr ? <div className="bs-err-msg">{speedErr}</div> : null}
              {tolErr ? <div className="bs-err-msg">{tolErr}</div> : null}
              <FleetHint
                value={typSup?.speed?.value}
                count={typSup?.speed?.count || 0}
                total={typSup?.speed?.total || 0}
                currentValue={activeCfg.speed.primary}
                unit="m/s"
                onUse={(val) => {
                  setDrafts((d) => ({ ...d, speed: val }));
                  setActiveCfg((p) => ({ ...p, speed: { ...p.speed, primary: val } }));
                }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2c. HEALTH LIMITS */}
      <section className="v2-card bs-card" aria-labelledby="bs-sec-health">
        <div className="bs-card-head">
          <h2 id="bs-sec-health" className="bs-card-title">Health limits</h2>
          <p className="bs-card-desc">When a bot should be flagged</p>
        </div>
        <div className="bs-card-body">
          <div className="bs-field-grid">
            <div className="bs-field">
              <div className="bs-field-label-row">
                <label htmlFor="bs-time-tol" className="bs-field-label">Max time difference</label>
                <InfoTip text="time_drift_sec · ntp_synced" />
              </div>
              <div className="bs-input-row">
                <input
                  id="bs-time-tol"
                  type="number"
                  min="0"
                  className={`bs-num-input${timeTolErr ? ' is-invalid' : ''}`}
                  value={drafts.timeTol}
                  placeholder="60"
                  onChange={(e) => {
                    const val = e.target.value;
                    setDrafts((d) => ({ ...d, timeTol: val }));
                    if (!validateNumberStr(val, { min: 0, allowEmpty: false })) {
                      setActiveCfg((p) => ({ ...p, time: { ...p.time, toleranceSec: Number(val) } }));
                    }
                  }}
                />
                <span className="bs-unit">seconds</span>
              </div>
              {timeTolErr ? <div className="bs-err-msg">{timeTolErr}</div> : null}
              <div className="bs-hint">Bots with |time_drift_sec| above this limit (or NTP not synced) are marked Wrong.</div>
            </div>

            <div className="bs-field">
              <div className="bs-field-label-row">
                <span className="bs-field-label">Clock sync</span>
                <InfoTip text="ntp_synced" />
              </div>
              <div className="bs-input-row" style={{ minHeight: 34 }}>
                <label className="v2-chk">
                  <input
                    type="checkbox"
                    checked={activeCfg.time.requireNtpSynced}
                    onChange={(e) => setActiveCfg((p) => ({ ...p, time: { ...p.time, requireNtpSynced: e.target.checked } }))}
                  />
                  <span>Require NTP synced</span>
                </label>
              </div>
              {typSup?.ntpYes ? (
                <div className="bs-hint">
                  Fleet usual: <strong className="bs-tabnums">{typSup.ntpYes.count} of {typSup.ntpYes.total} bots</strong> synced
                </div>
              ) : null}
            </div>

            <div className="bs-field">
              <div className="bs-field-label-row">
                <label htmlFor="bs-disk-pct" className="bs-field-label">Max disk usage</label>
                <InfoTip text="sys.disk_all · sys.disk_root" />
              </div>
              <div className="bs-input-row">
                <input
                  id="bs-disk-pct"
                  type="number"
                  min="1"
                  max="100"
                  className={`bs-num-input${diskErr ? ' is-invalid' : ''}`}
                  value={drafts.diskPct}
                  placeholder="85"
                  onChange={(e) => {
                    const val = e.target.value;
                    setDrafts((d) => ({ ...d, diskPct: val }));
                    if (!validateNumberStr(val, { min: 1, max: 100, allowEmpty: false })) {
                      setActiveCfg((p) => ({ ...p, thresholds: { ...p.thresholds, diskPct: Number(val) } }));
                    }
                  }}
                />
                <span className="bs-unit">%</span>
              </div>
              {diskErr ? <div className="bs-err-msg">{diskErr}</div> : null}
              <div className="bs-hint">Flag bots when any disk partition exceeds this percentage.</div>
            </div>

            <div className="bs-field">
              <div className="bs-field-label-row">
                <label htmlFor="bs-ram-pct" className="bs-field-label">Max RAM usage</label>
                <InfoTip text="sys.mem_used_pct" />
              </div>
              <div className="bs-input-row">
                <input
                  id="bs-ram-pct"
                  type="number"
                  min="1"
                  max="100"
                  className={`bs-num-input${ramErr ? ' is-invalid' : ''}`}
                  value={drafts.ramPct}
                  placeholder="85"
                  onChange={(e) => {
                    const val = e.target.value;
                    setDrafts((d) => ({ ...d, ramPct: val }));
                    if (!validateNumberStr(val, { min: 1, max: 100, allowEmpty: false })) {
                      setActiveCfg((p) => ({ ...p, thresholds: { ...p.thresholds, ramPct: Number(val) } }));
                    }
                  }}
                />
                <span className="bs-unit">%</span>
              </div>
              {ramErr ? <div className="bs-err-msg">{ramErr}</div> : null}
              <div className="bs-hint">Flag bots when memory usage exceeds this percentage.</div>
            </div>
          </div>
        </div>
      </section>

      {/* 2d. PLC AND MAP */}
      <section className="v2-card bs-card" aria-labelledby="bs-sec-plcmap">
        <div className="bs-card-head">
          <h2 id="bs-sec-plcmap" className="bs-card-title">PLC and Map</h2>
          <p className="bs-card-desc">Expected PLC master controller and active map on each bot.</p>
        </div>
        <div className="bs-card-body">
          <div className="bs-field-grid">
            <div className="bs-field">
              <div className="bs-field-label-row">
                <label htmlFor="bs-plc-ip" className="bs-field-label">Master PLC IP</label>
                <InfoTip text="plc_ab_master_ip" />
              </div>
              <div className="bs-input-row">
                <input
                  id="bs-plc-ip"
                  type="text"
                  className={`mono${plcIpErr ? ' is-invalid' : ''}`}
                  value={activeCfg.plc.expectedIp}
                  placeholder={typSup?.plc?.value || 'Leave blank to disable check'}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, plc: { expectedIp: e.target.value } }))}
                />
              </div>
              {plcIpErr ? <div className="bs-err-msg">{plcIpErr}</div> : null}
              <FleetHint
                value={typSup?.plc?.value}
                count={typSup?.plc?.count || 0}
                total={typSup?.plc?.total || 0}
                currentValue={activeCfg.plc.expectedIp}
                onUse={(val) => setActiveCfg((p) => ({ ...p, plc: { expectedIp: val } }))}
              />
            </div>

            <div className="bs-field">
              <div className="bs-field-label-row">
                <label htmlFor="bs-map-grp" className="bs-field-label">Map group</label>
                <InfoTip text="map_group" />
              </div>
              <div className="bs-input-row">
                <input
                  id="bs-map-grp"
                  type="text"
                  value={activeCfg.map.expectedGroup}
                  placeholder={typSup?.mapGroup?.value || 'Any'}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, map: { ...p.map, expectedGroup: e.target.value } }))}
                />
              </div>
              <FleetHint
                value={typSup?.mapGroup?.value}
                count={typSup?.mapGroup?.count || 0}
                total={typSup?.mapGroup?.total || 0}
                currentValue={activeCfg.map.expectedGroup}
                onUse={(val) => setActiveCfg((p) => ({ ...p, map: { ...p.map, expectedGroup: val } }))}
              />
            </div>

            <div className="bs-field bs-field-wide">
              <div className="bs-field-label-row">
                <label htmlFor="bs-map-md5" className="bs-field-label">Map MD5</label>
                <InfoTip text="map_md5" />
              </div>
              <div className="bs-input-row">
                <input
                  id="bs-map-md5"
                  type="text"
                  className="mono"
                  value={activeCfg.map.expectedMd5}
                  placeholder={typSup?.mapMd5?.value || 'Blank = fleet usual MD5'}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, map: { ...p.map, expectedMd5: e.target.value } }))}
                />
              </div>
              <FleetHint
                value={typSup?.mapMd5?.value}
                count={typSup?.mapMd5?.count || 0}
                total={typSup?.mapMd5?.total || 0}
                currentValue={activeCfg.map.expectedMd5}
                onUse={(val) => setActiveCfg((p) => ({ ...p, map: { ...p.map, expectedMd5: val } }))}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2d-vtm. CAMERA RECHECK (VTM only) */}
      {editTab === 'VTM' ? (
        <section className="v2-card bs-card" aria-labelledby="bs-sec-camrecheck">
          <div className="bs-card-head">
            <h2 id="bs-sec-camrecheck" className="bs-card-title">Camera Recheck (VTM)</h2>
            <p className="bs-card-desc">Expected camera recheck settings under system/nav/config for VTM bots.</p>
          </div>
          <div className="bs-card-body">
            <div className="bs-field-grid">
              <div className="bs-field">
                <div className="bs-field-label-row">
                  <label htmlFor="bs-cam-enable" className="bs-field-label">Enable camera recheck</label>
                  <InfoTip text="fw.system.nav.config.enable_camera_recheck" />
                </div>
                <div className="bs-input-row">
                  <select
                    id="bs-cam-enable"
                    value={String(activeCfg.cameraRecheck?.enable ?? '0')}
                    onChange={(e) => setActiveCfg((p) => ({
                      ...p,
                      cameraRecheck: { ...(p.cameraRecheck || { position: '700', threshold: '25' }), enable: e.target.value },
                    }))}
                  >
                    <option value="0">0 (Off — expected)</option>
                    <option value="1">1 (On)</option>
                  </select>
                </div>
                <FleetHint
                  value={typSup?.cameraRecheck?.enable?.value}
                  count={typSup?.cameraRecheck?.enable?.count || 0}
                  total={typSup?.cameraRecheck?.enable?.total || 0}
                  currentValue={String(activeCfg.cameraRecheck?.enable ?? '0')}
                  onUse={(val) => setActiveCfg((p) => ({
                    ...p,
                    cameraRecheck: { ...(p.cameraRecheck || { position: '700', threshold: '25' }), enable: val },
                  }))}
                />
              </div>

              <div className="bs-field">
                <div className="bs-field-label-row">
                  <label htmlFor="bs-cam-pos" className="bs-field-label">Camera recheck position</label>
                  <InfoTip text="fw.system.nav.config.camera_recheck_position" />
                </div>
                <div className="bs-input-row">
                  <input
                    id="bs-cam-pos"
                    type="number"
                    min="0"
                    className={`bs-num-input${camPosErr ? ' is-invalid' : ''}`}
                    value={drafts.camRecheckPos}
                    placeholder="700"
                    onChange={(e) => {
                      const val = e.target.value;
                      setDrafts((d) => ({ ...d, camRecheckPos: val }));
                      if (!validateNumberStr(val, { min: 0, allowEmpty: false })) {
                        setActiveCfg((p) => ({
                          ...p,
                          cameraRecheck: { ...(p.cameraRecheck || { enable: '0', threshold: '25' }), position: val.trim() },
                        }));
                      }
                    }}
                  />
                </div>
                {camPosErr ? <div className="bs-err-msg">{camPosErr}</div> : null}
                <FleetHint
                  value={typSup?.cameraRecheck?.position?.value}
                  count={typSup?.cameraRecheck?.position?.count || 0}
                  total={typSup?.cameraRecheck?.position?.total || 0}
                  currentValue={String(activeCfg.cameraRecheck?.position ?? '700')}
                  onUse={(val) => {
                    setDrafts((d) => ({ ...d, camRecheckPos: String(val) }));
                    setActiveCfg((p) => ({
                      ...p,
                      cameraRecheck: { ...(p.cameraRecheck || { enable: '0', threshold: '25' }), position: String(val) },
                    }));
                  }}
                />
              </div>

              <div className="bs-field">
                <div className="bs-field-label-row">
                  <label htmlFor="bs-cam-thresh" className="bs-field-label">Camera recheck threshold</label>
                  <InfoTip text="fw.system.nav.config.camera_recheck_threshold" />
                </div>
                <div className="bs-input-row">
                  <input
                    id="bs-cam-thresh"
                    type="number"
                    min="0"
                    className={`bs-num-input${camThreshErr ? ' is-invalid' : ''}`}
                    value={drafts.camRecheckThresh}
                    placeholder="25"
                    onChange={(e) => {
                      const val = e.target.value;
                      setDrafts((d) => ({ ...d, camRecheckThresh: val }));
                      if (!validateNumberStr(val, { min: 0, allowEmpty: false })) {
                        setActiveCfg((p) => ({
                          ...p,
                          cameraRecheck: { ...(p.cameraRecheck || { enable: '0', position: '700' }), threshold: val.trim() },
                        }));
                      }
                    }}
                  />
                </div>
                {camThreshErr ? <div className="bs-err-msg">{camThreshErr}</div> : null}
                <FleetHint
                  value={typSup?.cameraRecheck?.threshold?.value}
                  count={typSup?.cameraRecheck?.threshold?.count || 0}
                  total={typSup?.cameraRecheck?.threshold?.total || 0}
                  currentValue={String(activeCfg.cameraRecheck?.threshold ?? '25')}
                  onUse={(val) => {
                    setDrafts((d) => ({ ...d, camRecheckThresh: String(val) }));
                    setActiveCfg((p) => ({
                      ...p,
                      cameraRecheck: { ...(p.cameraRecheck || { enable: '0', position: '700' }), threshold: String(val) },
                    }));
                  }}
                />
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* 2e. ADVANCED (collapsed by default) */}
      <details className="v2-card bs-card bs-advanced">
        <summary className="bs-advanced-summary">
          <div>
            <h2 className="bs-card-title">Advanced</h2>
            <p className="bs-card-desc">
              Extra speed checks ({visibleExtras.length}), version history ({currentBaseline?.history?.length || 0}), and custom import columns ({selectedList.length}).
            </p>
          </div>
          <span className="bs-adv-chev" aria-hidden="true">&#9662;</span>
        </summary>

        <div className="bs-card-body bs-adv-body">
          {/* Extra speed checks */}
          <div className="bs-subcard">
            <div className="bs-subcard-head">
              <div>
                <strong>{editTab} Extra speed checks ({visibleExtras.length})</strong>
                <div className="muted" style={{ fontSize: 12 }}>Optional additional speed parameters to check against expected values.</div>
              </div>
              <button
                type="button"
                className="small"
                onClick={() => setActiveCfg((p) => ({
                  ...p,
                  speed: { ...p.speed, extras: [...p.speed.extras, { column: '', expected: '', tolerance: 0 }] },
                }))}
              >
                + Add speed check
              </button>
            </div>
            {visibleExtras.length === 0 ? (
              <div className="muted" style={{ fontSize: 12 }}>No extra speed checks configured for {editTab}.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {activeCfg.speed.extras.map((ex, idx) => {
                  if (ex.column && !isColumnApplicableToType(ex.column, editTab, fwBaselineCtx)) return null;
                  return (
                    <div key={idx} className="bs-extra-speed-row">
                      <input
                        type="text"
                        value={ex.column}
                        onChange={(e) => setActiveCfg((p) => {
                          const next = [...p.speed.extras];
                          next[idx] = { ...next[idx], column: e.target.value };
                          return { ...p, speed: { ...p.speed, extras: next } };
                        })}
                        placeholder="Column key (e.g. fw.hardware.basic.max_speed)"
                        style={{ flex: 2, minWidth: 200 }}
                      />
                      <input
                        type="text"
                        value={ex.expected}
                        onChange={(e) => setActiveCfg((p) => {
                          const next = [...p.speed.extras];
                          next[idx] = { ...next[idx], expected: e.target.value };
                          return { ...p, speed: { ...p.speed, extras: next } };
                        })}
                        placeholder="Expected"
                        style={{ width: 96 }}
                      />
                      <span className="bs-unit">m/s</span>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        value={ex.tolerance}
                        onChange={(e) => setActiveCfg((p) => {
                          const next = [...p.speed.extras];
                          next[idx] = { ...next[idx], tolerance: Number(e.target.value) || 0 };
                          return { ...p, speed: { ...p.speed, extras: next } };
                        })}
                        placeholder="± tol"
                        style={{ width: 72 }}
                        title="Tolerance"
                      />
                      <button
                        type="button"
                        className="small danger"
                        onClick={() => setActiveCfg((p) => ({
                          ...p,
                          speed: { ...p.speed, extras: p.speed.extras.filter((_, i) => i !== idx) },
                        }))}
                      >
                        Remove
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Version History */}
          {(currentBaseline?.history?.length || 0) > 0 ? (
            <div className="bs-subcard">
              <div className="bs-subcard-head">
                <strong>Version history ({currentBaseline.history.length} saved versions)</strong>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <label className="v2-chk">
                  <span>Compare</span>
                  <select value={verA} onChange={(e) => setVerA(e.target.value)}>
                    {currentBaseline.history.map((h) => (
                      <option key={h.version} value={h.version}>v{h.version} · {fmtDate(h.savedAt)} ({h.note})</option>
                    ))}
                  </select>
                </label>
                <span>vs</span>
                <select value={verB} onChange={(e) => setVerB(e.target.value)}>
                  {currentBaseline.history.map((h) => (
                    <option key={h.version} value={h.version}>v{h.version} · {fmtDate(h.savedAt)} ({h.note})</option>
                  ))}
                </select>
              </div>
              {verA === verB ? (
                <div className="muted" style={{ fontSize: 12 }}>Choose two different versions to compare changes.</div>
              ) : versionDiff.length === 0 ? (
                <div className="muted" style={{ fontSize: 12 }}>No field changes between v{verA} and v{verB}.</div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table>
                    <thead><tr><th>Type</th><th>Field</th><th>Before (v{verA})</th><th>After (v{verB})</th></tr></thead>
                    <tbody>
                      {versionDiff.map((d, i) => (
                        <tr key={i}>
                          <td>{d.type}</td>
                          <td className="bold">{d.field}</td>
                          <td className="mono">{d.from}</td>
                          <td className="mono warn">{d.to}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}

          {/* Extra Excel Columns to extract on Import */}
          <div className="bs-subcard">
            <div className="bs-subcard-head">
              <div>
                <strong>Extra Excel columns to extract on Import ({selectedList.length} selected)</strong>
                <div className="muted" style={{ fontSize: 12 }}>Full column names from the Excel sheet, one per line.</div>
              </div>
              <button type="button" className="small" disabled={scanning} onClick={() => fileRef.current && fileRef.current.click()}>
                {scanning ? 'Reading headers…' : 'Load columns from Excel/CSV'}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.csv"
                hidden
                onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; onScanExcel(f); }}
              />
            </div>

            <div className="col-browser">
              <div className="col-browser-top">
                <input
                  type="search"
                  value={colSearch}
                  onChange={(e) => { setColSearch(e.target.value); setLimit(PAGE_SIZE); }}
                  placeholder={excelCols.length ? `Search ${excelCols.length.toLocaleString()} Excel columns…` : 'Load an Excel/CSV file to browse columns…'}
                  aria-label="Search Excel columns"
                />
                <div className="tabs" role="tablist" aria-label="Column filter">
                  {[
                    ['ALL', `All (${excelCols.length.toLocaleString()})`],
                    ['SELECTED', `Selected (${selectedList.length})`],
                    ['BUILTIN', `Built-in (${builtinCount})`],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={colFilter === key}
                      className={colFilter === key ? 'on' : ''}
                      onClick={() => { setColFilter(key); setLimit(PAGE_SIZE); }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {excelCols.length === 0 ? (
                <div className="muted" style={{ fontSize: 12 }}>No Excel column list loaded yet.</div>
              ) : (
                <div className="col-list">
                  {shownCols.length === 0 ? (
                    <div className="col-row muted">No columns match your filter.</div>
                  ) : shownCols.map((name) => {
                    const builtin = isBuiltin(name);
                    const checked = selectedSet.has(name);
                    return (
                      <div key={name} className="col-row">
                        <span className="col-name mono">{name}</span>
                        <span className="col-actions">
                          {builtin ? (
                            <span className="v2-badge b-neu">Built-in</span>
                          ) : (
                            <button type="button" className={checked ? 'small primary' : 'small'} onClick={() => toggleCol(name)}>
                              {checked ? 'Selected ✓' : '+ Add'}
                            </button>
                          )}
                        </span>
                      </div>
                    );
                  })}
                  {filteredCols.length > shownCols.length ? (
                    <div className="col-row" style={{ justifyContent: 'center' }}>
                      <button type="button" className="small" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
                        Show more ({filteredCols.length - shownCols.length} remaining)
                      </button>
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            <div className="bs-extra-configured">
              {extraItems.length === 0 ? (
                <div className="muted" style={{ fontSize: 12 }}>
                  No extra columns selected yet. Add from the Excel column list above, Quick add, or paste column names below.
                </div>
              ) : (
                <div className="bs-extra-list">
                  {extraItems.map((item) => {
                    const summaryOn = item.show.includes('summary');
                    return (
                      <div key={item.key} className="bs-extra-item">
                        <div className="bs-extra-item-head">
                          <span className="mono bs-extra-item-key">{item.key}</span>
                          <button
                            type="button"
                            className="small"
                            onClick={() => removeExtraItem(item.key)}
                            aria-label={`Remove ${item.key}`}
                          >
                            Remove
                          </button>
                        </div>
                        <div className="bs-extra-item-controls">
                          <label className="bs-extra-field">
                            <span className="bs-extra-field-label">Custom label (optional)</span>
                            <input
                              type="text"
                              value={item.label}
                              placeholder={shortLabel(item.key)}
                              onChange={(e) => updateExtraItem(item.key, { label: e.target.value })}
                              aria-label={`Custom label for ${item.key}`}
                            />
                          </label>
                          <div className="bs-extra-field" role="group" aria-label={`Show as for ${item.key}`}>
                            <span className="bs-extra-field-label">Show as</span>
                            <div className="bs-extra-show-checks">
                              <label className="v2-chk">
                                <input
                                  type="checkbox"
                                  checked={item.show.includes('table')}
                                  onChange={() => toggleExtraShow(item.key, 'table')}
                                />
                                <span>Table column</span>
                              </label>
                              <label className="v2-chk">
                                <input
                                  type="checkbox"
                                  checked={summaryOn}
                                  onChange={() => toggleExtraShow(item.key, 'summary')}
                                />
                                <span>Summary card</span>
                              </label>
                              <label className="v2-chk">
                                <input
                                  type="checkbox"
                                  checked={item.show.includes('drawer')}
                                  onChange={() => toggleExtraShow(item.key, 'drawer')}
                                />
                                <span>Bot drawer</span>
                              </label>
                            </div>
                          </div>
                          {summaryOn ? (
                            <label className="bs-extra-field">
                              <span className="bs-extra-field-label">Expected value (optional)</span>
                              <input
                                type="text"
                                value={item.expected}
                                placeholder="e.g. 1.5 or yes"
                                onChange={(e) => updateExtraItem(item.key, { expected: e.target.value })}
                                aria-label={`Expected value for ${item.key}`}
                              />
                            </label>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bs-extra-manual">
              <textarea
                value={manualExtraInput}
                onChange={(e) => setManualExtraInput(e.target.value)}
                spellCheck={false}
                aria-label="Add extra column names"
                style={{ minHeight: 62 }}
                placeholder="Paste or type column name(s), one per line…"
              />
              <div>
                <button
                  type="button"
                  className="small"
                  disabled={!manualExtraInput.trim()}
                  onClick={() => {
                    addExtraKeys(manualExtraInput.split('\n'));
                    setManualExtraInput('');
                  }}
                >
                  + Add column(s)
                </button>
              </div>
            </div>
            <div className="row" style={{ marginTop: 2 }}>
              <span className="muted">Quick add:</span>
              {SUGGEST.map((k) => (
                <button
                  key={k}
                  type="button"
                  className="small"
                  disabled={selectedSet.has(k)}
                  onClick={() => addExtraKeys([k])}
                >
                  + {k.split('.').pop()}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                className="small primary"
                disabled={savingExtra}
                onClick={handleSaveExtraColumns}
              >
                {savingExtra ? 'Saving…' : 'Save extra columns'}
              </button>
              {extraSaveNote ? (
                <span style={{ fontSize: 12, color: extraSaveNote.kind === 'err' ? 'var(--crit)' : 'var(--ok)', fontWeight: 600 }}>
                  {extraSaveNote.text}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </details>

      {/* 6. STICKY SAVE BAR */}
      <div className={`bs-savebar${dirtyCount > 0 ? ' is-dirty' : ''}`} role="region" aria-label="Save changes">
        <div className="bs-savebar-status">
          {dirtyCount > 0 ? (
            <>
              <span className="bs-dot bs-dot-amber" aria-hidden="true" />
              <strong>Unsaved changes <span className="bs-tabnums">({dirtyCount})</span></strong>
            </>
          ) : (
            <>
              <span className="bs-dot bs-dot-green" aria-hidden="true" />
              <span className="muted">All changes saved</span>
            </>
          )}
        </div>
        <div className="bs-savebar-actions">
          <input
            type="text"
            value={saveNote}
            onChange={(e) => setSaveNote(e.target.value)}
            placeholder="Version note (optional)..."
            className="bs-note-input"
            aria-label="Version note"
          />
          <button
            type="button"
            disabled={dirtyCount === 0 || savingBase}
            onClick={onDiscardChanges}
          >
            Discard
          </button>
          <button
            type="button"
            className="primary"
            disabled={dirtyCount === 0 || savingBase || hasValidationErrors}
            onClick={() => runBaselineAction(
              { action: 'update', id: currentBaseline.id, name: editName, htm: editHtm, vtm: editVtm, note: saveNote },
              `Saved baseline "${editName}".`
            ).then((ok) => { if (ok) setSaveNote(''); })}
          >
            {savingBase ? 'Saving…' : 'Save baseline'}
          </button>
        </div>
      </div>

      {extraDirty ? (
        <div className="bs-savebar bs-extra-savebar is-dirty" role="region" aria-label="Unsaved extra column changes">
          <div className="bs-savebar-status">
            <span className="bs-dot bs-dot-amber" aria-hidden="true" />
            <strong>Unsaved changes</strong>
            <span className="muted" style={{ fontSize: 12 }}>Extra Excel columns</span>
          </div>
          <div className="bs-savebar-actions">
            <button
              type="button"
              disabled={savingExtra}
              onClick={handleDiscardExtraColumns}
            >
              Discard
            </button>
            <button
              type="button"
              className="primary"
              disabled={savingExtra}
              onClick={handleSaveExtraColumns}
            >
              {savingExtra ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div
          className={`bs-toast ${toast.kind === 'err' ? 'is-err' : 'is-ok'}`}
          role="status"
          aria-live="polite"
        >
          <span aria-hidden="true">{toast.kind === 'ok' ? '✓' : '✕'}</span>
          <span>{toast.text}</span>
        </div>
      ) : null}
    </div>
  );
}
