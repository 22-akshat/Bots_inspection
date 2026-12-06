'use client';
import { useState } from 'react';
import Link from 'next/link';
import BotTable from './BotTable';
import { Tiles, Msg } from './ui';
import { fmtDate } from '@/lib/useApi';

export default function DashboardView({ model, baselines, importInfo, previousId, onExport }) {
  const [q, setQ] = useState('');
  const [hideDead, setHideDead] = useState(false);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const c = model.counts;
  const filters = { q, hideDead, onlyIssues };
  const nHtm = Object.keys(baselines.htm).length;
  const nVtm = Object.keys(baselines.vtm).length;

  return (
    <>
      <header className="top">
        <div>
          <h1>Bot Fleet Check</h1>
          <p className="muted">Data: {importInfo.fileName} · imported {fmtDate(importInfo.createdAt)}{importInfo.note ? ' · ' + importInfo.note : ''}</p>
        </div>
        <div className="actions">
          {previousId ? <Link className="btn" href={'/history?from=' + previousId + '&to=' + importInfo.id}>What changed since the previous import</Link> : null}
          <button type="button" onClick={onExport}>Download Excel</button>
        </div>
      </header>

      <section className="sec" aria-label="Summary">
        <p className="lead">
          {c.offBaseline === 0
            ? 'Every bot that sent data runs the baseline version of all its apps. ' + c.dead + ' bots are dead_bot and sent no data.'
            : 'Only ' + c.offBaseline + (c.offBaseline === 1 ? ' bot has' : ' bots have') + ' an app version that differs from the baseline. ' + c.dead + ' bots are dead_bot and sent no data at all.'}
        </p>
        <Tiles items={[['Bots in the sheet', c.total], ['HTM bots', c.htm], ['VTM bots', c.vtm], ['Sent data', c.withData], ['dead_bot, no data', c.dead], ['Off baseline', c.offBaseline, c.offBaseline > 0]]} />
        {c.unknown ? <Msg kind="err">{c.unknown} bots have an unknown type (api_version is not HTM or VTM) and are not shown in the tables.</Msg> : null}
      </section>

      <section className="sec">
        <div>
          <h2>App versions that differ from baseline</h2>
          {model.mismatches.length ? <p className="muted">Every other bot runs exactly the baseline version of all its apps (HTM {nHtm} apps, VTM {nVtm} apps).</p> : null}
        </div>
        <div className="tablewrap">
          <table>
            <thead><tr>{['Bot', 'Type', 'IP', 'Status', 'App', 'Baseline', 'Running'].map((l) => <th key={l}>{l}</th>)}</tr></thead>
            <tbody>
              {model.mismatches.length === 0 ? (
                <tr><td className="empty" colSpan={7}>No differences. All bots match the baseline.</td></tr>
              ) : model.mismatches.map((m) => (
                <tr key={m.type + m.id + m.app}>
                  <td className="bold"><Link href={'/bots/' + encodeURIComponent(m.id)}>{m.id}</Link></td>
                  <td>{m.type}</td><td>{m.ip}</td><td>{m.status}</td><td>{m.app}</td>
                  <td className="mono">{m.expected}</td><td className="bad mono">{m.found}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="sec">
        <div className="head">
          <div><h2>Filter</h2><p className="muted">Applies to both tables below.</p></div>
          <div className="tools">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bot id or IP" aria-label="Search bot id or IP" />
            <label><input type="checkbox" checked={hideDead} onChange={(e) => setHideDead(e.target.checked)} /> Hide dead_bot</label>
            <label><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> Only bots with a problem</label>
          </div>
        </div>
      </section>

      <BotTable type="HTM" bots={model.HTM} extras={model.extras} filters={filters} />
      <BotTable type="VTM" bots={model.VTM} extras={model.extras} filters={filters} />

      <div className="key">
        <span><b className="w">Amber</b> = differs from what most bots of that type show. No expected values exist for these settings, so the most common value is the reference.</span>
        <span><b className="w">missing</b> = bot is up but sent no value.</span>
        <span><b className="b">Red</b> = app version differs from baseline, or status error/dead.</span>
      </div>
    </>
  );
}
