'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import DiffView from '@/components/DiffView';
import { EmptyState, Msg } from '@/components/ui';
import { useApi, sendJson, fmtDate } from '@/lib/useApi';

export default function History() {
  const imports = useApi('/api/imports');
  const list = imports.data || [];
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('from')) setFrom(p.get('from'));
    if (p.get('to')) setTo(p.get('to'));
  }, []);
  // default: previous vs latest
  useEffect(() => {
    if (!list.length) return;
    setTo((t) => t || String(list[0].id));
    setFrom((f) => f || (list[1] ? String(list[1].id) : ''));
  }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const cmp = useApi(from && to && from !== to ? '/api/diff?from=' + from + '&to=' + to : null);

  async function remove(id) {
    if (!window.confirm('Delete import #' + id + ' and all its bot snapshots?')) return;
    try { await sendJson('/api/imports/' + id, 'DELETE'); setFrom(''); setTo(''); imports.reload(); }
    catch (e) { setErr(e.message); }
  }

  if (imports.error) return <Msg kind="err">{imports.error}</Msg>;
  if (imports.loading) return <p className="muted">Loading…</p>;
  if (!list.length) return <EmptyState title="No imports yet">Import a file first. <Link href="/import">Go to Import</Link></EmptyState>;

  const opt = (i) => <option key={i.id} value={i.id}>#{i.id} · {i.fileName} · {fmtDate(i.createdAt)}</option>;
  return (
    <>
      <header>
        <h1>History and compare</h1>
        <p className="muted">Every import is kept as a snapshot. Pick any two to see what changed.</p>
      </header>
      <Msg kind="err">{err}</Msg>

      <section className="sec">
        <div className="tools">
          <label className="muted">Before <select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Before">{[<option key="" value="">Choose…</option>, ...list.map(opt)]}</select></label>
          <label className="muted">After <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="After">{[<option key="" value="">Choose…</option>, ...list.map(opt)]}</select></label>
        </div>
        {from && to && from === to ? <p className="muted">Choose two different imports.</p> : null}
        {cmp.error ? <Msg kind="err">{cmp.error}</Msg> : null}
        {cmp.loading ? <p className="muted">Comparing…</p> : null}
        {cmp.data ? <DiffView diff={cmp.data.diff} fromRecords={cmp.data.fromRecords} toRecords={cmp.data.toRecords} fromImport={cmp.data.from} toImport={cmp.data.to} /> : null}
      </section>

      <section className="sec">
        <h2>All imports</h2>
        <div className="tablewrap">
          <table>
            <thead><tr>{['#', 'File', 'Imported', 'Note', 'Bots', 'dead_bot', 'Off baseline', ''].map((l) => <th key={l}>{l}</th>)}</tr></thead>
            <tbody>
              {list.map((i) => (
                <tr key={i.id}>
                  <td className="bold">{i.id}</td><td>{i.fileName}</td><td>{fmtDate(i.createdAt)}</td><td>{i.note || ''}</td>
                  <td>{i.botCount}</td><td>{i.stats ? i.stats.dead : ''}</td><td className={i.stats && i.stats.offBaseline ? 'warn' : ''}>{i.stats ? i.stats.offBaseline : ''}</td>
                  <td style={{ display: 'flex', gap: 8 }}>
                    <Link className="btn small" href={'/?import=' + i.id}>Open</Link>
                    <button type="button" className="small danger" onClick={() => remove(i.id)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
