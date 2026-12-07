'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useBaselines } from '@/components/BaselineContext';
import { Msg } from '@/components/ui';
import {
  cloneTypeBaseline,
  diffBaselineSnapshots,
  proposeBaselineFromFleet,
} from '@/lib/baselines';
import { FW_VERSIONS_PREFIX, HTM_SPEED_COL, VTM_SPEED_COL, wantedSet } from '@/lib/constants';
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

export default function Settings() {
  const s = useApi('/api/settings?includeColumns=1');
  const latest = useApi('/api/imports/latest');
  const { store, setBaselinesStoreLocal } = useBaselines();

  const [editId, setEditId] = useState('');
  const [editName, setEditName] = useState('');
  const [editHtm, setEditHtm] = useState(null);
  const [editVtm, setEditVtm] = useState(null);
  const [editTab, setEditTab] = useState('HTM');
  const [saveNote, setSaveNote] = useState('');
  const [support, setSupport] = useState(null);
  const [newComp, setNewComp] = useState('');
  const [fwSearch, setFwSearch] = useState('');
  const [verA, setVerA] = useState('');
  const [verB, setVerB] = useState('');
  const [savingBase, setSavingBase] = useState(false);

  const fileRef = useRef(null);
  const importJsonRef = useRef(null);
  const [extra, setExtra] = useState('');
  const [excelCols, setExcelCols] = useState([]);
  const [colSearch, setColSearch] = useState('');
  const [colFilter, setColFilter] = useState('ALL');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [scanning, setScanning] = useState(false);
  const [msg, setMsg] = useState(null);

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

  useEffect(() => {
    if (!currentBaseline) return;
    setEditName(currentBaseline.name);
    setEditHtm(cloneTypeBaseline(currentBaseline.htm, 'HTM'));
    setEditVtm(cloneTypeBaseline(currentBaseline.vtm, 'VTM'));
    setSupport(null);
    const hist = currentBaseline.history || [];
    if (hist.length >= 2) {
      setVerA(String(hist[hist.length - 2].version));
      setVerB(String(hist[hist.length - 1].version));
    } else if (hist.length === 1) {
      setVerA(String(hist[0].version));
      setVerB(String(hist[0].version));
    }
  }, [currentBaseline]);

  useEffect(() => {
    if (!s.data) return;
    setExtra((s.data.extraColumns || []).join('\n'));
    if (Array.isArray(s.data.excelColumns)) setExcelCols(s.data.excelColumns);
  }, [s.data]);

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
    const { proposal, support: sup } = proposeBaselineFromFleet(records, { htm: editHtm, vtm: editVtm });
    setEditHtm(proposal.htm);
    setEditVtm(proposal.vtm);
    setSupport(sup);
    setMsg({ kind: 'ok', text: `Proposed baseline values from ${records.length} bots (editable below). Click "Save baseline" to apply.` });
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
  }

  async function onImportJson(file) {
    if (!file) return;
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
    try {
      await sendJson('/api/settings', 'PUT', body);
      s.reload();
      setMsg({ kind: 'ok', text: ok });
    } catch (e) {
      setMsg({ kind: 'err', text: e.message });
    }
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

  const activeCfg = editTab === 'HTM' ? editHtm : editVtm;
  const setActiveCfg = (updater) => {
    if (editTab === 'HTM') setEditHtm((prev) => updater(prev));
    else setEditVtm((prev) => updater(prev));
  };
  const typSup = support?.[editTab] || null;

  const fwEntries = useMemo(() => {
    if (!activeCfg) return [];
    const q = fwSearch.trim().toLowerCase();
    return Object.entries(activeCfg.fwVersions || {})
      .filter(([comp]) => !q || comp.toLowerCase().includes(q) || (FW_VERSIONS_PREFIX + comp).toLowerCase().includes(q))
      .sort((a, b) => a[0].localeCompare(b[0]));
  }, [activeCfg, fwSearch]);

  const versionDiff = useMemo(() => {
    const hist = currentBaseline?.history || [];
    const a = hist.find((h) => String(h.version) === verA);
    const b = hist.find((h) => String(h.version) === verB);
    if (!a || !b || verA === verB) return [];
    return diffBaselineSnapshots(a, b);
  }, [currentBaseline, verA, verB]);

  const selectedList = useMemo(() => extra.split('\n').map((x) => x.trim()).filter(Boolean), [extra]);
  const selectedSet = useMemo(() => new Set(selectedList), [selectedList]);
  const toggleCol = (name) => {
    const next = selectedSet.has(name) ? selectedList.filter((x) => x !== name) : [...selectedList, name];
    setExtra(next.join('\n'));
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

  if (s.error) return <Msg kind="err">{s.error}</Msg>;
  if ((s.loading && !s.data) || !editHtm || !editVtm) return <p className="muted">Loading…</p>;

  const isActive = currentBaseline && currentBaseline.id === store.activeId;
  const primarySpeedCol = editTab === 'HTM' ? HTM_SPEED_COL : VTM_SPEED_COL;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <header className="v2-card" style={{ padding: '14px 16px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <h1>Baselines &amp; Settings</h1>
          <p className="muted">Define expected VDA, FW, speed, time, PLC, map, and disk/RAM values per bot type. All pages compare against the Active baseline.</p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" onClick={onFillFromFleet} disabled={latest.loading}>
            Fill from fleet{latest.data?.records?.length ? ` (${latest.data.records.length} bots)` : ''}
          </button>
          <button type="button" onClick={onExportJson}>Export JSON</button>
          <button type="button" onClick={() => importJsonRef.current && importJsonRef.current.click()}>Import JSON</button>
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

      {/* Baseline Manager */}
      <section className="v2-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <label className="v2-chk">
              <span>Editing baseline</span>
              <select value={currentBaseline?.id || ''} onChange={(e) => setEditId(e.target.value)} aria-label="Select baseline to edit">
                {store.items.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}{b.id === store.activeId ? ' (Active)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {isActive
              ? <span className="v2-badge b-ok">Active baseline</span>
              : (
                <button
                  type="button"
                  className="small primary"
                  disabled={savingBase}
                  onClick={() => runBaselineAction({ action: 'activate', id: currentBaseline.id }, `Marked "${currentBaseline.name}" as Active.`)}
                >
                  Set as Active
                </button>
              )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <button
              type="button"
              className="small"
              disabled={savingBase}
              onClick={async () => {
                const name = window.prompt('New baseline name:', `Baseline ${store.items.length + 1}.0`);
                if (!name) return;
                const next = await runBaselineAction({ action: 'create', name, htm: editHtm, vtm: editVtm }, `Created baseline "${name}".`);
                if (next && next.items.length) setEditId(next.items[next.items.length - 1].id);
              }}
            >
              New
            </button>
            <button
              type="button"
              className="small"
              disabled={savingBase}
              onClick={async () => {
                const next = await runBaselineAction({ action: 'duplicate', id: currentBaseline.id }, `Duplicated "${currentBaseline.name}".`);
                if (next && next.items.length) setEditId(next.items[next.items.length - 1].id);
              }}
            >
              Duplicate
            </button>
            <button
              type="button"
              className="small"
              disabled={savingBase}
              onClick={async () => {
                const name = window.prompt('Rename baseline:', editName);
                if (!name || !name.trim()) return;
                await runBaselineAction({ action: 'rename', id: currentBaseline.id, name: name.trim() }, `Renamed to "${name.trim()}".`);
              }}
            >
              Rename
            </button>
            <button
              type="button"
              className="small danger"
              disabled={savingBase || store.items.length <= 1}
              onClick={async () => {
                if (!window.confirm(`Delete baseline "${currentBaseline.name}"?`)) return;
                await runBaselineAction({ action: 'delete', id: currentBaseline.id }, `Deleted "${currentBaseline.name}".`);
              }}
            >
              Delete
            </button>
          </div>
        </div>

        {/* HTM / VTM switcher */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--line)', paddingTop: 10 }}>
          <div className="v2-seg" role="tablist" aria-label="Bot type baseline">
            <button type="button" className={editTab === 'HTM' ? 'active' : ''} onClick={() => setEditTab('HTM')}>
              HTM Baseline {support?.HTM ? `(${support.HTM.reachableBots}/${support.HTM.totalBots} reachable)` : ''}
            </button>
            <button type="button" className={editTab === 'VTM' ? 'active' : ''} onClick={() => setEditTab('VTM')}>
              VTM Baseline {support?.VTM ? `(${support.VTM.reachableBots}/${support.VTM.totalBots} reachable)` : ''}
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <input
              type="text"
              value={saveNote}
              onChange={(e) => setSaveNote(e.target.value)}
              placeholder="Version note (optional)..."
              style={{ minWidth: 200 }}
              aria-label="Baseline version note"
            />
            <button
              type="button"
              className="primary"
              disabled={savingBase}
              onClick={() => runBaselineAction(
                { action: 'update', id: currentBaseline.id, name: editName, htm: editHtm, vtm: editVtm, note: saveNote },
                `Saved baseline "${editName}".`
              ).then((ok) => { if (ok) setSaveNote(''); })}
            >
              {savingBase ? 'Saving…' : 'Save baseline'}
            </button>
          </div>
        </div>

        {/* Core fields for active type (HTM or VTM) */}
        <div className="kv-box">
          <div className="kv-head">{editTab} — Version, Speed, Time, PLC, Map &amp; Thresholds</div>
          <div className="kv-grid">
              <div className="kv-k">
                <div>VDA version</div>
                <div className="mono muted" style={{ fontSize: 10.5, fontWeight: 400 }}>vda_version</div>
              </div>
              <div className="kv-v" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  value={activeCfg.vdaVersion}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, vdaVersion: e.target.value }))}
                  placeholder="e.g. v3.24.1_1 (blank = fleet usual)"
                  style={{ flex: 1, minWidth: 160 }}
                />
                {typSup?.vda?.total ? <span className="v2-badge b-neu">{typSup.vda.count}/{typSup.vda.total} bots</span> : null}
              </div>

              <div className="kv-k" title={primarySpeedCol}>
                <div>BOOTS forward speed (m/s)</div>
                <div className="mono muted" style={{ fontSize: 10, fontWeight: 400, wordBreak: 'break-all' }}>{primarySpeedCol}</div>
              </div>
              <div className="kv-v" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  value={activeCfg.speed.primary}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, speed: { ...p.speed, primary: e.target.value } }))}
                  placeholder={editTab === 'HTM' ? 'e.g. 3' : 'e.g. 1.2'}
                  style={{ width: 110, minWidth: 90 }}
                />
                <label className="v2-chk">
                  <span>± tol</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    value={activeCfg.speed.tolerance}
                    onChange={(e) => setActiveCfg((p) => ({ ...p, speed: { ...p.speed, tolerance: Number(e.target.value) || 0 } }))}
                    style={{ width: 72 }}
                  />
                </label>
                {typSup?.speed?.total ? <span className="v2-badge b-neu">{typSup.speed.count}/{typSup.speed.total} bots</span> : null}
              </div>

              <div className="kv-k">
                <div>Time tolerance (seconds)</div>
                <div className="mono muted" style={{ fontSize: 10.5, fontWeight: 400 }}>bot_time_utc · collected_at · ntp_synced</div>
              </div>
              <div className="kv-v" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <input
                  type="number"
                  min="0"
                  value={activeCfg.time.toleranceSec}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, time: { ...p.time, toleranceSec: Number(e.target.value) || 0 } }))}
                  style={{ width: 84 }}
                />
                <label className="v2-chk">
                  <input
                    type="checkbox"
                    checked={activeCfg.time.requireNtpSynced}
                    onChange={(e) => setActiveCfg((p) => ({ ...p, time: { ...p.time, requireNtpSynced: e.target.checked } }))}
                  />
                  Require NTP synced
                </label>
                {typSup ? <span className="v2-badge b-neu">NTP yes: {typSup.ntpYes.count}/{typSup.ntpYes.total}</span> : null}
              </div>

              <div className="kv-k">
                <div>PLC expected master IP</div>
                <div className="mono muted" style={{ fontSize: 10.5, fontWeight: 400 }}>plc_ab_master_ip</div>
              </div>
              <div className="kv-v" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  value={activeCfg.plc.expectedIp}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, plc: { expectedIp: e.target.value } }))}
                  placeholder="10.70.0.76 (exact match)"
                  style={{ flex: 1, minWidth: 150 }}
                />
                {typSup?.plc?.total ? <span className="v2-badge b-neu">{typSup.plc.count}/{typSup.plc.total} bots</span> : null}
              </div>

              <div className="kv-k">
                <div>Map expected MD5 (optional)</div>
                <div className="mono muted" style={{ fontSize: 10.5, fontWeight: 400 }}>map_md5</div>
              </div>
              <div className="kv-v" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  value={activeCfg.map.expectedMd5}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, map: { ...p.map, expectedMd5: e.target.value } }))}
                  placeholder="blank = fleet usual md5"
                  style={{ flex: 1, minWidth: 150 }}
                />
                {typSup?.mapMd5?.total ? <span className="v2-badge b-neu">{typSup.mapMd5.count}/{typSup.mapMd5.total} ok</span> : null}
              </div>

              <div className="kv-k">
                <div>Map expected group (optional)</div>
                <div className="mono muted" style={{ fontSize: 10.5, fontWeight: 400 }}>map_group</div>
              </div>
              <div className="kv-v" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  value={activeCfg.map.expectedGroup}
                  onChange={(e) => setActiveCfg((p) => ({ ...p, map: { ...p.map, expectedGroup: e.target.value } }))}
                  placeholder="optional map_group"
                  style={{ flex: 1, minWidth: 150 }}
                />
                {typSup?.mapGroup?.total ? <span className="v2-badge b-neu">{typSup.mapGroup.count}/{typSup.mapGroup.total} ok</span> : null}
              </div>

              <div className="kv-k">
                <div>Disk / RAM thresholds (%)</div>
                <div className="mono muted" style={{ fontSize: 10.5, fontWeight: 400 }}>sys.disk_all · sys.disk_root · sys.mem_used_pct</div>
              </div>
              <div className="kv-v" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                <label className="v2-chk">
                  Disk ≤ <input
                    type="number"
                    min="1"
                    max="100"
                    value={activeCfg.thresholds.diskPct}
                    onChange={(e) => setActiveCfg((p) => ({ ...p, thresholds: { ...p.thresholds, diskPct: Number(e.target.value) || 85 } }))}
                    style={{ width: 68 }}
                  />%
                </label>
                <label className="v2-chk">
                  RAM ≤ <input
                    type="number"
                    min="1"
                    max="100"
                    value={activeCfg.thresholds.ramPct}
                    onChange={(e) => setActiveCfg((p) => ({ ...p, thresholds: { ...p.thresholds, ramPct: Number(e.target.value) || 85 } }))}
                    style={{ width: 68 }}
                  />%
                </label>
              </div>
          </div>
        </div>

        {/* Collapsible Extra Speed columns */}
        <details className="kv-box" open={activeCfg.speed.extras.length > 0}>
          <summary className="kv-head" style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{editTab} — Extra speed checks ({activeCfg.speed.extras.length})</span>
          </summary>
          <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                Optional extra speed columns (also add them under Extra Excel columns below before importing).
              </span>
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
            {activeCfg.speed.extras.length === 0 ? (
              <div className="muted" style={{ fontSize: 12 }}>No extra speed columns configured for {editTab}.</div>
            ) : activeCfg.speed.extras.map((ex, idx) => (
              <div key={idx} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', borderBottom: '1px solid var(--line)', paddingBottom: 6 }}>
                <input
                  type="text"
                  value={ex.column}
                  onChange={(e) => setActiveCfg((p) => {
                    const next = [...p.speed.extras];
                    next[idx] = { ...next[idx], column: e.target.value };
                    return { ...p, speed: { ...p.speed, extras: next } };
                  })}
                  placeholder="Column e.g. fw.hardware.basic.max_speed"
                  style={{ flex: 2, minWidth: 180 }}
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
                  style={{ width: 90, minWidth: 80 }}
                />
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
                  style={{ width: 70 }}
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
            ))}
          </div>
        </details>

        {/* FW Versions Table */}
        <div className="kv-box">
          <div className="kv-head" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{editTab} — Firmware versions ({FW_VERSIONS_PREFIX}*, {Object.keys(activeCfg.fwVersions).length})</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <input
                type="search"
                value={fwSearch}
                onChange={(e) => setFwSearch(e.target.value)}
                placeholder="Filter FW column..."
                style={{ minWidth: 180 }}
              />
              <input
                type="text"
                value={newComp}
                onChange={(e) => setNewComp(e.target.value)}
                placeholder="Add fw.PTS.basic_info.versions.*..."
                style={{ minWidth: 190 }}
              />
              <button
                type="button"
                className="small"
                onClick={() => {
                  let c = newComp.trim();
                  if (c.startsWith(FW_VERSIONS_PREFIX)) c = c.slice(FW_VERSIONS_PREFIX.length);
                  if (!c) return;
                  setActiveCfg((p) => ({ ...p, fwVersions: { ...p.fwVersions, [c]: p.fwVersions[c] || 'ignore' } }));
                  setNewComp('');
                }}
              >
                + Add
              </button>
            </div>
          </div>
          <div className="tablewrap" style={{ maxHeight: 340 }}>
            <table>
              <thead>
                <tr>
                  <th>Sheet column ({FW_VERSIONS_PREFIX}*)</th>
                  <th>Expected version (or &ldquo;ignore&rdquo; / &ldquo;absent&rdquo;)</th>
                  <th>Fleet match</th>
                  <th>Quick actions</th>
                </tr>
              </thead>
              <tbody>
                {fwEntries.map(([comp, ver]) => {
                  const fs = typSup?.fw?.[comp];
                  return (
                    <tr key={comp}>
                      <td className="mono">
                        <div className="bold">{comp}</div>
                        <div className="muted" style={{ fontSize: 10.5 }}>{FW_VERSIONS_PREFIX}{comp}</div>
                      </td>
                      <td>
                        <input
                          type="text"
                          value={ver}
                          onChange={(e) => setActiveCfg((p) => ({
                            ...p,
                            fwVersions: { ...p.fwVersions, [comp]: e.target.value },
                          }))}
                          style={{ width: '100%', minWidth: 240 }}
                        />
                      </td>
                      <td className="mono">
                        {fs ? <span className="v2-badge b-neu">{fs.count}/{fs.total} ({fs.value})</span> : '—'}
                      </td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="small"
                          onClick={() => setActiveCfg((p) => ({
                            ...p,
                            fwVersions: { ...p.fwVersions, [comp]: 'ignore' },
                          }))}
                        >
                          Ignore
                        </button>
                        <button
                          type="button"
                          className="small"
                          onClick={() => setActiveCfg((p) => ({
                            ...p,
                            fwVersions: { ...p.fwVersions, [comp]: 'absent' },
                          }))}
                        >
                          Absent
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Baseline Version History & Diff */}
        <details className="kv-box">
          <summary className="kv-head" style={{ cursor: 'pointer' }}>
            Version history for &ldquo;{currentBaseline?.name}&rdquo; ({currentBaseline?.history?.length || 0} saved versions)
          </summary>
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <label className="v2-chk">
                <span>Compare</span>
                <select value={verA} onChange={(e) => setVerA(e.target.value)}>
                  {(currentBaseline?.history || []).map((h) => (
                    <option key={h.version} value={h.version}>v{h.version} · {fmtDate(h.savedAt)} ({h.note})</option>
                  ))}
                </select>
              </label>
              <span>vs</span>
              <select value={verB} onChange={(e) => setVerB(e.target.value)}>
                {(currentBaseline?.history || []).map((h) => (
                  <option key={h.version} value={h.version}>v{h.version} · {fmtDate(h.savedAt)} ({h.note})</option>
                ))}
              </select>
            </div>
            {verA === verB ? (
              <div className="muted">Choose two different versions to view changes.</div>
            ) : versionDiff.length === 0 ? (
              <div className="muted">No field changes between v{verA} and v{verB}.</div>
            ) : (
              <div className="tablewrap" style={{ maxHeight: 240 }}>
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
        </details>
      </section>

      {/* Collapsible Extra Columns to track + Excel column browser */}
      <details className="v2-card" style={{ padding: 14 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 15 }}>
          Extra Excel columns to extract on Import ({selectedList.length} selected)
        </summary>
        <div className="sec" style={{ marginTop: 12 }}>
          <div className="head">
            <p className="muted">Full column names from the sheet, one per line. Saved with future imports.</p>
            <button type="button" disabled={scanning} onClick={() => fileRef.current && fileRef.current.click()}>
              {scanning ? 'Reading Excel headers…' : 'Load columns from Excel/CSV'}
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
              placeholder={excelCols.length ? `Search ${excelCols.length.toLocaleString()} Excel columns…` : 'Load an Excel/CSV file to search all columns…'}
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
            <div className="muted">No Excel column list loaded yet. Click &ldquo;Load columns from Excel/CSV&rdquo; or import a file once to browse all columns.</div>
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

        <textarea
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          spellCheck={false}
          aria-label="Extra column names"
          style={{ minHeight: 120 }}
          placeholder="One full column name per line…"
        />
        <div className="row" style={{ marginTop: 4 }}>
          <span className="muted">Quick add:</span>
          {SUGGEST.map((k) => (
            <button key={k} type="button" className="small" onClick={() => !selectedSet.has(k) && setExtra((v) => (v ? v + '\n' : '') + k)}>
              + {k.split('.').pop()}
            </button>
          ))}
        </div>
        <div className="row">
          <button
            type="button"
            className="primary"
            onClick={() => saveExtraColumns({ extraColumns: extra.split('\n').map((x) => x.trim()).filter(Boolean) }, 'Extra columns saved.')}
          >
            Save extra columns
          </button>
        </div>
        </div>
      </details>
    </div>
  );
}
