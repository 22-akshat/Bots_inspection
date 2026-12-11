'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import AdminPinModal from '@/components/AdminPinModal';
import DiffView from '@/components/DiffView';
import { Tiles, Msg } from '@/components/ui';
import { analyze } from '@/lib/analysis';
import { diffImports } from '@/lib/diff';
import { importFile } from '@/lib/parse';
import { useApi, sendJson, fmtDate } from '@/lib/useApi';

export default function ImportPage() {
  const settings = useApi('/api/settings');
  const imports = useApi('/api/imports');
  const latest = useApi('/api/imports/latest');
  const syncStatus = useApi('/api/sync');
  const fileRef = useRef(null);
  const handledJobId = useRef(null);
  const [progress, setProgress] = useState(null);
  const [parsed, setParsed] = useState(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [autoSave, setAutoSave] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [syncStarting, setSyncStarting] = useState(false);
  const [syncCancelling, setSyncCancelling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [pinningId, setPinningId] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [pendingDryRunPin, setPendingDryRunPin] = useState(false);
  const [runningDryRun, setRunningDryRun] = useState(false);
  const [retentionDryRun, setRetentionDryRun] = useState(null);
  const [importFilter, setImportFilter] = useState('all');
  const [saved, setSaved] = useState(null);
  const [over, setOver] = useState(false);

  const syncData = syncStatus.data;
  const syncJob = syncData ? syncData.job : null;
  const syncRunning = Boolean(syncJob && (syncJob.status === 'running' || syncJob.status === 'queued'));

  useEffect(() => {
    if (!syncRunning) return;
    const t = setInterval(() => {
      syncStatus.reload();
    }, 1500);
    return () => clearInterval(t);
  }, [syncRunning, syncStatus.reload]);

  useEffect(() => {
    if (!syncJob || syncJob.status === 'running' || syncJob.status === 'queued' || syncJob.acknowledged) return;
    if (handledJobId.current === syncJob.id) return;
    handledJobId.current = syncJob.id;

    if (syncJob.status === 'completed') {
      if (syncJob.savedImport) {
        setSaved(syncJob.savedImport);
        setParsed(null);
        setNote('');
        latest.reload();
        imports.reload();
      } else if (syncJob.result) {
        setParsed(syncJob.result);
        setSaved(null);
      }
      sendJson('/api/sync', 'PATCH', { id: syncJob.id }).catch(() => {});
    } else if (syncJob.status === 'failed' && syncJob.error) {
      setErr('Fleet sync failed: ' + syncJob.error);
    }
  }, [syncJob]);

  async function startFleetSync() {
    setSyncStarting(true);
    setErr('');
    setSaved(null);
    setParsed(null);
    handledJobId.current = null;
    try {
      await sendJson('/api/sync', 'POST', { autoSave, note });
      await syncStatus.reload();
    } catch (e) {
      await syncStatus.reload();
      if (e && e.status === 409) {
        setErr('A sync job is already running — showing live progress below.');
      } else {
        setErr('Could not start fleet sync: ' + e.message);
      }
    } finally {
      setSyncStarting(false);
    }
  }

  async function cancelFleetSync() {
    setSyncCancelling(true);
    try {
      await sendJson('/api/sync', 'DELETE');
      await syncStatus.reload();
    } catch (e) {
      setErr('Could not cancel sync: ' + e.message);
    } finally {
      setSyncCancelling(false);
    }
  }

  async function updateSchedule(patch) {
    setSavingSchedule(true);
    setErr('');
    try {
      await sendJson('/api/sync', 'PUT', patch);
      await syncStatus.reload();
    } catch (e) {
      setErr('Could not update auto-sync schedule: ' + e.message);
    } finally {
      setSavingSchedule(false);
    }
  }

  async function pick(file) {
    if (!file || !settings.data) return;
    setErr(''); setParsed(null); setSaved(null); setProgress(0);
    try {
      const res = await importFile(file, { extras: settings.data.extraColumns, onProgress: setProgress });
      setParsed({ ...res, fileName: file.name });
    } catch (e) {
      setErr('Could not read ' + file.name + ': ' + e.message);
    } finally {
      setProgress(null);
    }
  }

  const model = useMemo(
    () => (parsed && settings.data ? analyze(parsed.records, settings.data.baselines, settings.data.extraColumns) : null),
    [parsed, settings.data]
  );
  const prev = latest.data && latest.data.import ? latest.data : null;
  const diff = useMemo(
    () => (parsed && prev && settings.data ? diffImports(prev.records, parsed.records, settings.data.baselines, settings.data.extraColumns) : null),
    [parsed, prev, settings.data]
  );
  const identical = diff && diff.summary.changedBots === 0 && diff.summary.added === 0 && diff.summary.removed === 0;

  async function save() {
    setSaving(true); setErr('');
    try {
      const res = await sendJson('/api/imports', 'POST', { fileName: parsed.fileName, note, records: parsed.records });
      if (parsed.columnNames && parsed.columnNames.length) {
        await sendJson('/api/settings', 'PUT', { excelColumns: parsed.columnNames }).catch(() => {});
      }
      setSaved(res); setParsed(null); setNote('');
      latest.reload();
      imports.reload();
    } catch (e) {
      setErr('Could not save: ' + e.message);
    } finally {
      setSaving(false);
    }
  }

  async function togglePin(imp) {
    setPinningId(imp.id);
    setErr('');
    try {
      await sendJson('/api/imports/' + imp.id, 'PATCH', { pinned: !imp.pinned });
      imports.reload();
    } catch (e) {
      setErr('Could not update pin: ' + e.message);
    } finally {
      setPinningId(null);
    }
  }

  async function removeImport(id, fileName) {
    if (adminPinEnabled) {
      setPendingDelete({ id, fileName });
      return;
    }
    if (!window.confirm(`Delete import #${id} (${fileName}) and all its bot snapshots?`)) return;
    setDeletingId(id);
    setErr('');
    try {
      await sendJson('/api/imports/' + id, 'DELETE');
      imports.reload();
      latest.reload();
    } catch (e) {
      setErr('Could not delete: ' + e.message);
    } finally {
      setDeletingId(null);
    }
  }

  async function confirmPinDelete(pin) {
    if (!pendingDelete) return;
    const { id } = pendingDelete;
    setDeletingId(id);
    setErr('');
    try {
      await sendJson('/api/imports/' + id, 'DELETE', undefined, { headers: { 'x-admin-pin': pin } });
      setPendingDelete(null);
      imports.reload();
      latest.reload();
    } finally {
      setDeletingId(null);
    }
  }

  async function executeRetentionDryRun(pin = '') {
    setRunningDryRun(true);
    setErr('');
    try {
      const opts = pin ? { headers: { 'x-admin-pin': pin } } : undefined;
      const res = await sendJson('/api/imports/retention', 'POST', {}, opts);
      setRetentionDryRun(res);
      setPendingDryRunPin(false);
    } catch (e) {
      if (pin && (e?.code === 'PIN_INVALID' || e?.code === 'PIN_LOCKED' || e?.code === 'PIN_REQUIRED')) {
        throw e;
      }
      setErr('Could not run retention dry-run: ' + e.message);
    } finally {
      setRunningDryRun(false);
    }
  }

  function startRetentionDryRun() {
    if (adminPinEnabled) {
      setPendingDryRunPin(true);
      return;
    }
    executeRetentionDryRun();
  }

  const c = model ? model.counts : null;
  const list = imports.data || [];
  const adminPinEnabled = Boolean(settings.data?.adminPinEnabled);
  const pinUnprotected = Boolean(settings.data && !settings.data.adminPinEnabled);
  const importFilterCounts = useMemo(() => {
    let manual = 0;
    let autoSync = 0;
    let pinned = 0;
    for (const i of list) {
      if (i.source === 'auto-sync') autoSync++;
      else manual++;
      if (i.pinned) pinned++;
    }
    return { all: list.length, manual, autoSync, pinned };
  }, [list]);
  const filteredList = useMemo(() => {
    if (importFilter === 'manual') return list.filter((i) => i.source !== 'auto-sync');
    if (importFilter === 'auto-sync') return list.filter((i) => i.source === 'auto-sync');
    if (importFilter === 'pinned') return list.filter((i) => Boolean(i.pinned));
    return list;
  }, [list, importFilter]);
  const syncPct = syncJob && syncJob.totalBots
    ? Math.min(99, Math.round((syncJob.processedBots / syncJob.totalBots) * 100))
    : null;
  const phaseLabels = {
    waiting_for_worker: 'Waiting for fleet worker…',
    connecting: 'Connecting via SSH…',
    running_script: 'Running remote fetch script…',
    downloading_excel: 'Downloading generated Excel…',
    parsing: 'Parsing bot data…',
    saving: 'Saving snapshot to database…',
    done: 'Sync complete',
    error: 'Sync stopped',
  };

  return (
    <>
      <header>
        <h1>Import data</h1>
        <p className="muted">Fetch directly from the fleet, or drop a local Excel/CSV file below.</p>
      </header>

      <section className="sec v2-card" style={{ padding: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <h2>Fetch directly from fleet</h2>
              {syncData && syncData.configured && syncData.mode === 'worker' ? (
                <span className={'chip ' + (syncData.workerOnline ? 'good' : 'warn')}>
                  {syncData.workerOnline ? `Worker online (${syncData.workerName || 'connected'})` : 'Worker offline'}
                </span>
              ) : null}
            </div>
            {syncData && syncData.configured ? (
              <p className="muted">
                {syncData.mode === 'worker' ? (
                  <>
                    Queues a sync job for <span className="mono">{syncData.workerName || 'scripts/fleet-worker.py'}</span> running <span className="mono">{syncData.remoteScript}</span>.
                  </>
                ) : (
                  <>
                    Connects to <span className="mono">{syncData.targetLabel}</span> and runs <span className="mono">{syncData.remoteScript}</span>.
                  </>
                )}
              </p>
            ) : (
              <p className="muted">
                {syncStatus.loading
                  ? 'Checking sync configuration…'
                  : 'Remote sync is not configured in this environment. Set FLEET_SYNC_TOKEN (for Vercel worker) or FLEET_SSH_* (for local SSH) in env vars, or upload a file below.'}
              </p>
            )}
          </div>
          <div className="tools" style={{ gap: 10 }}>
            {syncData && syncData.configured ? (
              <>
                <label>
                  <input type="checkbox" checked={autoSave} disabled={syncRunning} onChange={(e) => setAutoSave(e.target.checked)} />
                  Auto-save snapshot
                </label>
                {syncRunning ? (
                  <button type="button" className="danger" disabled={syncCancelling} onClick={cancelFleetSync}>
                    {syncCancelling ? 'Cancelling…' : 'Cancel sync'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="primary"
                    disabled={syncStarting || !settings.data}
                    onClick={startFleetSync}
                  >
                    {syncStarting ? 'Starting…' : 'Fetch from Fleet'}
                  </button>
                )}
              </>
            ) : null}
          </div>
        </div>

        {autoSave && !syncRunning && syncData && syncData.configured ? (
          <div className="tools">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note for the auto-saved snapshot"
              aria-label="Auto-save note"
            />
          </div>
        ) : null}

        {syncData && syncData.configured && syncData.mode === 'worker' && syncData.autoSync ? (
          <div className="tools" style={{ gap: 10, paddingTop: 4, borderTop: '1px solid var(--line)' }}>
            <label>
              <input
                type="checkbox"
                checked={Boolean(syncData.autoSync.enabled)}
                disabled={savingSchedule}
                onChange={(e) => updateSchedule({ enabled: e.target.checked })}
              />
              Auto-sync every
            </label>
            <select
              value={String(syncData.autoSync.intervalHours || 3)}
              disabled={savingSchedule || !syncData.autoSync.enabled}
              onChange={(e) => updateSchedule({ intervalHours: Number(e.target.value) })}
              aria-label="Auto-sync interval"
            >
              {[1, 3, 6, 12, 24].map((h) => (
                <option key={h} value={String(h)}>{h} {h === 1 ? 'hour' : 'hours'}</option>
              ))}
            </select>
            <span className="muted" style={{ fontSize: 12 }}>
              {syncData.autoSync.enabled
                ? (syncData.nextAutoSyncAt && Date.parse(syncData.nextAutoSyncAt) <= Date.now()
                    ? (syncData.workerOnline ? 'Due now — starting on next poll' : 'Due now — runs automatically when worker is online')
                    : `Next auto-save around ${fmtDate(syncData.nextAutoSyncAt)}`)
                : 'Auto-sync paused'}
            </span>
          </div>
        ) : null}

        {syncJob && (syncRunning || syncJob.status === 'failed' || syncJob.status === 'cancelled') ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 13 }}>
              <span>
                <b>{phaseLabels[syncJob.phase] || syncJob.status}</b>
                {syncJob.currentBot ? <span className="muted"> · Bot {syncJob.currentBot}</span> : null}
              </span>
              {syncJob.totalBots !== null ? (
                <span className="mono muted">{syncJob.processedBots} / {syncJob.totalBots} bots{syncPct !== null ? ` (${syncPct}%)` : ''}</span>
              ) : null}
            </div>
            {syncRunning ? (
              <div className="bar" style={{ display: 'block' }}>
                <i style={{ width: (syncPct !== null ? syncPct : 12) + '%' }} />
              </div>
            ) : null}
            {syncJob.logs && syncJob.logs.length ? (
              <details open={syncJob.status === 'failed'}>
                <summary>Live logs ({syncJob.logs.length} lines)</summary>
                <pre
                  className="mono"
                  style={{
                    margin: '10px 0 0',
                    padding: 10,
                    maxHeight: 240,
                    overflow: 'auto',
                    background: 'var(--bg)',
                    border: '1px solid var(--line)',
                    borderRadius: 8,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {syncJob.logs.join('\n')}
                </pre>
              </details>
            ) : null}
          </div>
        ) : null}
      </section>

      <div
        className={'drop' + (over ? ' over' : '')}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }}
      >
        <div>
          <b>Drop bot_details_fetch.xlsx here</b>
          <p className="muted">or a .csv with the same column names. A 24 MB file takes a few seconds.</p>
          {settings.data && settings.data.extraColumns.length ? <p className="muted">Also reading {settings.data.extraColumns.length} extra column(s) from Settings.</p> : null}
        </div>
        <button type="button" className="primary" disabled={progress !== null || !settings.data} onClick={() => fileRef.current && fileRef.current.click()}>Choose file</button>
        <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; pick(f); }} />
        {progress !== null ? <div className="bar" style={{ display: 'block' }}><i style={{ width: Math.round(progress * 100) + '%' }} /></div> : null}
      </div>

      <Msg kind="err">{err || settings.error || imports.error}</Msg>
      {saved ? (
        <Msg kind="ok">
          {saved.deduplicated ? (
            <>
              No changes detected — kept import #{saved.id} and updated lastCheckedAt.{' '}
              <Link href="/">Open the dashboard</Link>
            </>
          ) : (
            <>
              Saved as import #{saved.id}.{' '}
              {saved.diffSummary ? saved.diffSummary.changedBots + ' bots changed, ' + saved.diffSummary.added + ' new. ' : 'This is the first import. '}
              <Link href="/">Open the dashboard</Link>
              {saved.previousId ? <> · <Link href={'/history?from=' + saved.previousId + '&to=' + saved.id}>See what changed</Link></> : null}
            </>
          )}
        </Msg>
      ) : null}

      {parsed && model ? (
        <>
          {parsed.missingExtra.length ? <Msg kind="err">These extra columns were not found in the file and will show as missing: {parsed.missingExtra.join(', ')}</Msg> : null}
          <section className="sec">
            <h2>In {parsed.fileName}</h2>
            <Tiles items={[['Bots in the sheet', c.total], ['HTM bots', c.htm], ['VTM bots', c.vtm], ['dead_bot, no data', c.dead], ['Off baseline', c.offBaseline, c.offBaseline > 0]]} />
          </section>

          <section className="sec">
            <h2>Compared with the latest saved import</h2>
            {prev ? (
              <>
                <p className="muted">#{prev.import.id} · {prev.import.fileName} · {fmtDate(prev.import.createdAt)}. Bots that are not in the new file are not reported.</p>
                {identical ? <Msg kind="">Nothing changed compared with the latest import. Saving will only add a duplicate snapshot.</Msg> : null}
                <DiffView diff={diff} />
              </>
            ) : <p className="muted">This is the first import, so there is nothing to compare with yet.</p>}
          </section>

          <section className="sec">
            <div className="tools">
              <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional), e.g. after firmware 1.1" aria-label="Note" />
              <button type="button" className="primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : identical ? 'Save anyway' : 'Save as new snapshot'}</button>
              <button type="button" disabled={saving} onClick={() => setParsed(null)}>Discard</button>
            </div>
          </section>
        </>
      ) : null}

      <section className="sec v2-card" style={{ padding: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h2>Saved imports ({list.length})</h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              Retention: keeps all imports from last 3 days, 1 latest per day up to 90 days, removes older than 90 days (pinned never deleted).
            </span>
            <button
              type="button"
              className="small"
              disabled={runningDryRun}
              onClick={startRetentionDryRun}
              title="Preview which imports would be removed without deleting anything"
            >
              {runningDryRun ? 'Checking…' : 'Retention dry-run'}
            </button>
          </div>
        </div>

        {retentionDryRun ? (
          <div
            style={{
              marginTop: 10,
              padding: '10px 12px',
              borderRadius: 8,
              border: '1px solid var(--line)',
              background: 'var(--bg)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5 }}>
                <strong>Retention dry-run (no data deleted):</strong> Total {retentionDryRun.total} · Would keep{' '}
                <strong style={{ color: 'var(--ok)' }}>{retentionDryRun.keptCount}</strong> · Would remove{' '}
                <strong style={{ color: retentionDryRun.deleteCount ? 'var(--crit)' : 'var(--ok)' }}>{retentionDryRun.deleteCount}</strong>
              </span>
              <button type="button" className="small" onClick={() => setRetentionDryRun(null)}>Dismiss</button>
            </div>
            {retentionDryRun.toDelete && retentionDryRun.toDelete.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 160, overflowY: 'auto' }}>
                {retentionDryRun.toDelete.map((imp) => (
                  <div key={imp.id} className="mono" style={{ fontSize: 11.5, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <span className="bold">#{imp.id}</span>
                    <span>{imp.fileName}</span>
                    <span className="muted">{fmtDate(imp.createdAt)}</span>
                    <span className="v2-badge b-bad">{imp.reason}</span>
                  </div>
                ))}
              </div>
            ) : (
              <span className="muted" style={{ fontSize: 12 }}>No imports would be deleted right now.</span>
            )}
          </div>
        ) : null}

        {pinUnprotected ? (
          <div className="warn-banner" role="status" style={{ marginTop: 8 }}>
            <strong>Warning:</strong> <span className="mono">ADMIN_PIN</span> is not set — deleting imports is currently unprotected.
          </div>
        ) : null}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 10 }}>
          <div className="v2-seg" role="group" aria-label="Filter saved imports">
            <button type="button" className={importFilter === 'all' ? 'active' : ''} onClick={() => setImportFilter('all')}>
              All ({importFilterCounts.all})
            </button>
            <button type="button" className={importFilter === 'manual' ? 'active' : ''} onClick={() => setImportFilter('manual')}>
              Manual ({importFilterCounts.manual})
            </button>
            <button type="button" className={importFilter === 'auto-sync' ? 'active' : ''} onClick={() => setImportFilter('auto-sync')}>
              Auto-sync ({importFilterCounts.autoSync})
            </button>
            <button type="button" className={importFilter === 'pinned' ? 'active' : ''} onClick={() => setImportFilter('pinned')}>
              Pinned ({importFilterCounts.pinned})
            </button>
          </div>
        </div>

        {list.length === 0 ? (
          <p className="muted" style={{ marginTop: 10 }}>No saved imports yet.</p>
        ) : filteredList.length === 0 ? (
          <p className="muted" style={{ marginTop: 10 }}>No imports match the selected filter.</p>
        ) : (
          <div className="tablewrap" style={{ marginTop: 8 }}>
            <table>
              <thead>
                <tr>
                  <th>Pin</th>
                  <th>#</th>
                  <th>Source</th>
                  <th>File</th>
                  <th>Imported</th>
                  <th>Bots</th>
                  <th>Note</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredList.map((i) => {
                  const isAuto = i.source === 'auto-sync';
                  return (
                    <tr key={i.id}>
                      <td>
                        <button
                          type="button"
                          className={`pin-icon-btn${i.pinned ? ' is-pinned' : ''}`}
                          disabled={pinningId === i.id}
                          onClick={() => togglePin(i)}
                          title={i.pinned ? 'Unpin import' : 'Pin import (protected from retention cleanup)'}
                          aria-label={i.pinned ? `Unpin import #${i.id}` : `Pin import #${i.id}`}
                          aria-pressed={Boolean(i.pinned)}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill={i.pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M12 17v5" />
                            <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
                          </svg>
                        </button>
                      </td>
                      <td className="bold">{i.id}</td>
                      <td>
                        <span className={`v2-badge ${isAuto ? 'b-ok' : 'b-neu'}`}>
                          {isAuto ? 'Auto-sync' : 'Manual'}
                        </span>
                      </td>
                      <td className="mono">{i.fileName}</td>
                      <td>
                        <div>{fmtDate(i.createdAt)}</div>
                        {i.lastCheckedAt ? (
                          <div className="muted" style={{ fontSize: 11 }}>Checked: {fmtDate(i.lastCheckedAt)}</div>
                        ) : null}
                      </td>
                      <td>{i.botCount}</td>
                      <td>{i.note || '—'}</td>
                      <td style={{ display: 'flex', gap: 8 }}>
                        <Link className="btn small" href={'/?import=' + i.id}>Open</Link>
                        <button
                          type="button"
                          className="small danger"
                          disabled={deletingId === i.id}
                          onClick={() => removeImport(i.id, i.fileName)}
                        >
                          {deletingId === i.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <AdminPinModal
        open={Boolean(pendingDelete)}
        title={pendingDelete ? `Delete import #${pendingDelete.id}?` : 'Delete import'}
        description={pendingDelete ? `Enter ADMIN_PIN to permanently delete "${pendingDelete.fileName}" and its bot snapshots.` : ''}
        confirmLabel="Delete import"
        confirmDanger
        onCancel={() => setPendingDelete(null)}
        onSubmit={confirmPinDelete}
      />

      <AdminPinModal
        open={pendingDryRunPin}
        title="Run retention dry-run"
        description="Enter ADMIN_PIN to preview which imports would be kept or deleted (no data will be deleted)."
        confirmLabel="Run dry-run"
        onCancel={() => setPendingDryRunPin(false)}
        onSubmit={executeRetentionDryRun}
      />
    </>
  );
}
