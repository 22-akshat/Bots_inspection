'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import TrendChart from '@/components/TrendChart';
import { Bars, EmptyState, Msg } from '@/components/ui';
import { analyze, distributions } from '@/lib/analysis';
import { useApi, fmtDate } from '@/lib/useApi';

export default function Analysis() {
  const imports = useApi('/api/imports');
  const settings = useApi('/api/settings');
  const [sel, setSel] = useState('');
  const list = imports.data || [];
  const cur = sel || (list[0] ? String(list[0].id) : null);
  const snap = useApi(cur ? '/api/imports/' + cur : null);

  const dist = useMemo(() => {
    if (!snap.data || !settings.data) return null;
    const { baselines, extraColumns } = settings.data;
    const model = analyze(snap.data.records, baselines, extraColumns);
    return distributions(model, baselines, extraColumns);
  }, [snap.data, settings.data]);

  const error = imports.error || settings.error || snap.error;
  if (error) return <Msg kind="err">{error}</Msg>;
  if (imports.loading || settings.loading) return <p className="muted">Loading…</p>;
  if (!list.length) return <EmptyState title="No data yet">Import a file first. <Link href="/import">Go to Import</Link></EmptyState>;

  return (
    <>
      <header>
        <h1>Analysis</h1>
        <p className="muted">How values are spread across the bots that sent data. Amber bars are values that are not the baseline.</p>
      </header>

      <section className="sec">
        <h2>Over time</h2>
        <p className="muted">One point per saved import (counts as they were when saved).</p>
        <div className="card"><TrendChart imports={list} /></div>
      </section>

      <div className="tools">
        <label className="muted">Snapshot{' '}
          <select value={cur || ''} onChange={(e) => setSel(e.target.value)} aria-label="Choose import">
            {list.map((i) => <option key={i.id} value={i.id}>#{i.id} · {i.fileName} · {fmtDate(i.createdAt)}</option>)}
          </select>
        </label>
      </div>

      {!dist ? <p className="muted">Loading…</p> : ['HTM', 'VTM'].map((type) => {
        const appsMixed = dist.apps[type].filter((a) => a.versions.length > 1);
        return (
          <section key={type} className="sec">
            <h2>{type}</h2>
            <div className="grid2">
              <div className="card"><Bars title="Status (all bots)" rows={dist.status[type]} /></div>
              <div className="card"><Bars title="VDA version (bots that sent data)" rows={dist.vda[type]} /></div>
            </div>

            <h2 style={{ marginTop: 10 }}>Apps running more than one version</h2>
            {appsMixed.length === 0 ? <p className="muted">Every app runs a single version on all {type} bots.</p> : (
              <div className="grid2">
                {appsMixed.map((a) => <div key={a.app} className="card"><Bars title={a.app} rows={a.versions} baseline={a.baseline} /></div>)}
              </div>
            )}
            <details>
              <summary>All {dist.apps[type].length} apps</summary>
              <div className="grid2" style={{ marginTop: 12 }}>
                {dist.apps[type].map((a) => <div key={a.app} className="card"><Bars title={a.app} rows={a.versions} baseline={a.baseline} /></div>)}
              </div>
            </details>

            <details>
              <summary>Config values</summary>
              <div className="grid2" style={{ marginTop: 12 }}>
                {dist.cfg[type].map((c) => <div key={c.key} className="card"><Bars title={c.label} rows={c.values} /></div>)}
              </div>
            </details>
          </section>
        );
      })}
    </>
  );
}
