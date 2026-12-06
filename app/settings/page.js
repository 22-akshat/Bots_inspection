'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Msg } from '@/components/ui';
import { parseBaselineText, baselineToText } from '@/lib/baseline-text';
import { wantedSet } from '@/lib/constants';
import { readColumnNames } from '@/lib/parse';
import { useApi, sendJson } from '@/lib/useApi';

const SUGGEST = [
  'fw.hardware.basic.max_speed', 'fw.hardware.basic.loaded_max_speed', 'fw.hardware.basic.max_acc_speed',
  'fw.hardware.basic.max_angular_speed', 'fw.hardware.basic.max_angular_acc_speed',
  'fw.system.nav.config.barrier_params.obs_limit_speed', 'fw.system.nav.config.barrier_params.obs_creep_speed',
];

const BUILTIN_SET = wantedSet([]);
const isBuiltin = (name) => BUILTIN_SET.has(name) || name.startsWith('app_');
const PAGE_SIZE = 100;

export default function Settings() {
  const s = useApi('/api/settings?includeColumns=1');
  const fileRef = useRef(null);
  const [htm, setHtm] = useState('');
  const [vtm, setVtm] = useState('');
  const [extra, setExtra] = useState('');
  const [excelCols, setExcelCols] = useState([]);
  const [colSearch, setColSearch] = useState('');
  const [colFilter, setColFilter] = useState('ALL');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [scanning, setScanning] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    if (!s.data) return;
    setHtm(baselineToText(s.data.baselines.htm));
    setVtm(baselineToText(s.data.baselines.vtm));
    setExtra(s.data.extraColumns.join('\n'));
    if (Array.isArray(s.data.excelColumns)) setExcelCols(s.data.excelColumns);
  }, [s.data]);

  async function save(body, ok) {
    setMsg(null);
    try { await sendJson('/api/settings', 'PUT', body); s.reload(); setMsg({ kind: 'ok', text: ok }); }
    catch (e) { setMsg({ kind: 'err', text: e.message }); }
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
        setMsg({ kind: 'ok', text: `Loaded ${cols.length.toLocaleString()} columns from ${file.name} (shown here; could not save list to server: ${e.message}).` });
      }
    } catch (e) {
      setMsg({ kind: 'err', text: 'Could not read columns from ' + file.name + ': ' + e.message });
    } finally {
      setScanning(false);
    }
  }

  const selectedList = useMemo(
    () => extra.split('\n').map((x) => x.trim()).filter(Boolean),
    [extra]
  );
  const selectedSet = useMemo(() => new Set(selectedList), [selectedList]);

  const toggleCol = (name) => {
    const next = selectedSet.has(name)
      ? selectedList.filter((x) => x !== name)
      : [...selectedList, name];
    setExtra(next.join('\n'));
  };

  const builtinCount = useMemo(
    () => excelCols.filter((c) => isBuiltin(c)).length,
    [excelCols]
  );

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
        <div className="head">
          <div>
            <h2>Extra columns to track</h2>
            <p className="muted">Full column names from the sheet, one per line. Saved with every import, shown in analysis/diff tables, and included in Excel export.</p>
          </div>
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

        <div className="card col-browser">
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
            <p className="muted">No Excel columns loaded yet. Click &ldquo;Load columns from Excel/CSV&rdquo; above (reads only row 1 in under a second) or import a file on the Import page.</p>
          ) : filteredCols.length === 0 ? (
            <p className="muted">No columns match &ldquo;{colSearch}&rdquo;.</p>
          ) : (
            <>
              <div className="col-list" role="list">
                {shownCols.map((name) => {
                  const builtin = isBuiltin(name);
                  const active = selectedSet.has(name);
                  return (
                    <div key={name} className="col-row" role="listitem">
                      <span className="mono col-name">{name}</span>
                      <div className="col-actions">
                        {builtin ? (
                          <span className="chip good">built-in</span>
                        ) : (
                          <button
                            type="button"
                            className={'small' + (active ? ' primary' : '')}
                            onClick={() => toggleCol(name)}
                          >
                            {active ? '✓ Selected' : '+ Add'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {filteredCols.length > shownCols.length ? (
                <div className="row" style={{ marginTop: 4 }}>
                  <button type="button" className="small" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
                    Show {Math.min(PAGE_SIZE, filteredCols.length - shownCols.length)} more ({(filteredCols.length - shownCols.length).toLocaleString()} remaining)
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>

        <textarea value={extra} onChange={(e) => setExtra(e.target.value)} spellCheck={false} aria-label="Extra columns" placeholder="fw.hardware.basic.max_speed" />
        <div className="chips">
          {SUGGEST.map((k) => (
            <button key={k} type="button" className="chip" onClick={() => !selectedSet.has(k) && toggleCol(k)}>
              + {k.split('.').pop()}
            </button>
          ))}
        </div>
        <div className="row">
          <button type="button" className="primary" onClick={() => save({ extraColumns: extra.split('\n') }, 'Extra columns saved. They are read from the next import.')}>Save extra columns</button>
        </div>
      </section>
    </>
  );
}
