'use client';
import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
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
  const fileRef = useRef(null);
  const [progress, setProgress] = useState(null);
  const [parsed, setParsed] = useState(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [saved, setSaved] = useState(null);
  const [over, setOver] = useState(false);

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

  async function removeImport(id, fileName) {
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

  const c = model ? model.counts : null;
  const list = imports.data || [];

  return (
    <>
      <header>
        <h1>Import data</h1>
        <p className="muted">The file is read in your browser. Only the columns this app uses are sent to the database, never the whole sheet.</p>
      </header>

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
          Saved as import #{saved.id}.{' '}
          {saved.diffSummary ? saved.diffSummary.changedBots + ' bots changed, ' + saved.diffSummary.added + ' new. ' : 'This is the first import. '}
          <Link href="/">Open the dashboard</Link>
          {saved.previousId ? <> · <Link href={'/history?from=' + saved.previousId + '&to=' + saved.id}>See what changed</Link></> : null}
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
          <span className="muted" style={{ fontSize: 12 }}>Last 30 imports are kept automatically.</span>
        </div>
        {list.length === 0 ? (
          <p className="muted">No saved imports yet.</p>
        ) : (
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>File</th>
                  <th>Imported</th>
                  <th>Bots</th>
                  <th>Note</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.map((i) => (
                  <tr key={i.id}>
                    <td className="bold">{i.id}</td>
                    <td className="mono">{i.fileName}</td>
                    <td>{fmtDate(i.createdAt)}</td>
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
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
