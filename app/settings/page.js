'use client';
import { useEffect, useState } from 'react';
import { Msg } from '@/components/ui';
import { parseBaselineText, baselineToText } from '@/lib/baseline-text';
import { useApi, sendJson } from '@/lib/useApi';

const SUGGEST = [
  'fw.hardware.basic.max_speed', 'fw.hardware.basic.loaded_max_speed', 'fw.hardware.basic.max_acc_speed',
  'fw.hardware.basic.max_angular_speed', 'fw.hardware.basic.max_angular_acc_speed',
  'fw.system.nav.config.barrier_params.obs_limit_speed', 'fw.system.nav.config.barrier_params.obs_creep_speed',
];

export default function Settings() {
  const s = useApi('/api/settings');
  const [htm, setHtm] = useState('');
  const [vtm, setVtm] = useState('');
  const [extra, setExtra] = useState('');
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    if (!s.data) return;
    setHtm(baselineToText(s.data.baselines.htm));
    setVtm(baselineToText(s.data.baselines.vtm));
    setExtra(s.data.extraColumns.join('\n'));
  }, [s.data]);

  async function save(body, ok) {
    setMsg(null);
    try { await sendJson('/api/settings', 'PUT', body); s.reload(); setMsg({ kind: 'ok', text: ok }); }
    catch (e) { setMsg({ kind: 'err', text: e.message }); }
  }

  const addSuggest = (k) => setExtra((t) => (t.split('\n').map((x) => x.trim()).includes(k) ? t : (t.trim() ? t.trim() + '\n' : '') + k));

  if (s.error) return <Msg kind="err">{s.error}</Msg>;
  if (s.loading && !s.data) return <p className="muted">Loading…</p>;
  return (
    <>
      <header>
        <h1>Settings</h1>
        <p className="muted">Baselines apply to every view straight away. Extra columns are read from the next import onwards.</p>
      </header>
      <Msg kind={msg && msg.kind}>{msg && msg.text}</Msg>

      <section className="sec">
        <h2>Baseline versions</h2>
        <p className="muted">One app per line: <code>app_name,version,note</code> (note is optional).</p>
        <div className="grid2">
          <div className="sec"><b>HTM baseline</b><textarea className="big" value={htm} onChange={(e) => setHtm(e.target.value)} spellCheck={false} aria-label="HTM baseline" /></div>
          <div className="sec"><b>VTM baseline</b><textarea className="big" value={vtm} onChange={(e) => setVtm(e.target.value)} spellCheck={false} aria-label="VTM baseline" /></div>
        </div>
        <div className="row">
          <button type="button" className="primary" onClick={() => save({ baselines: { htm: parseBaselineText(htm), vtm: parseBaselineText(vtm) } }, 'Baselines saved.')}>Save baselines</button>
        </div>
      </section>

      <section className="sec">
        <h2>Extra columns to track</h2>
        <p className="muted">Full column names from the sheet, one per line. They are saved with every import, shown as extra columns in the tables, compared in diffs and included in the Excel download.</p>
        <textarea value={extra} onChange={(e) => setExtra(e.target.value)} spellCheck={false} aria-label="Extra columns" placeholder="fw.hardware.basic.max_speed" />
        <div className="chips">
          {SUGGEST.map((k) => <button key={k} type="button" className="chip" onClick={() => addSuggest(k)}>+ {k.split('.').pop()}</button>)}
        </div>
        <div className="row">
          <button type="button" className="primary" onClick={() => save({ extraColumns: extra.split('\n') }, 'Extra columns saved. They are read from the next import.')}>Save extra columns</button>
        </div>
      </section>
    </>
  );
}
