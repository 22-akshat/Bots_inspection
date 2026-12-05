'use client';
import { useState } from 'react';
import Link from 'next/link';
import BotTable from './BotTable';
import { FleetTabs, Tiles, Msg } from './ui';
import { fleetSummary } from '@/lib/analysis';
import { fmtDate } from '@/lib/useApi';

export default function DashboardView({ model, baselines, importInfo, previousId, onExport }) {
  const [fleet, setFleet] = useState('ALL');
  const [q, setQ] = useState('');
  const [hideDead, setHideDead] = useState(false);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const allCounts = model.counts;
  const c = fleet === 'ALL' ? allCounts : fleetSummary(model[fleet]);
  const filters = { q, hideDead, onlyIssues };
  const nHtm = Object.keys(baselines.htm).length;
  const nVtm = Object.keys(baselines.vtm).length;
  const mismatches = fleet === 'ALL' ? model.mismatches : model.mismatches.filter((m) => m.type === fleet);
  const scopeLabel = fleet === 'ALL' ? 'bot' : fleet + ' bot';
  const tileItems = fleet === 'ALL'
    ? [['Bots in the sheet', c.total], ['HTM bots', allCounts.htm], ['VTM bots', allCounts.vtm], ['Sent data', c.withData], ['dead_bot, no data', c.dead], ['Off baseline', c.offBaseline, c.offBaseline > 0]]
    : [[fleet + ' bots', c.total], ['Sent data', c.withData], ['dead_bot, no data', c.dead], ['Off baseline', c.offBaseline, c.offBaseline > 0], ['With a problem', c.withProblem, c.withProblem > 0]];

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

      <FleetTabs value={fleet} onChange={setFleet} counts={{ all: allCounts.total, htm: allCounts.htm, vtm: allCounts.vtm }} />

      <section className="sec" aria-label="Summary">
        <p className="lead">
          {c.offBaseline === 0
            ? `Every ${scopeLabel} that sent data runs the baseline version of all its apps. ${c.dead} ${scopeLabel}s are dead_bot and sent no data.`
            : `Only ${c.offBaseline} ${scopeLabel}${c.offBaseline === 1 ? ' has' : 's have'} an app version that differs from the baseline. ${c.dead} ${scopeLabel}s are dead_bot and sent no data at all.`}
        </p>
        <Tiles items={tileItems} />
        {fleet === 'ALL' && allCounts.unknown ? <Msg kind="err">{allCounts.unknown} bots have an unknown type (api_version is not HTM or VTM) and are not shown in the tables.</Msg> : null}
      </section>

      <section className="sec">
        <div>
          <h2>App versions that differ from baseline</h2>
          {mismatches.length ? (
            <p className="muted">
              {fleet === 'ALL'
                ? `Every other bot runs exactly the baseline version of all its apps (HTM ${nHtm} apps, VTM ${nVtm} apps).`
                : `Every other ${fleet} bot runs exactly the baseline version of all ${fleet === 'HTM' ? nHtm : nVtm} apps.`}
            </p>
          ) : null}
        </div>
        <div className="tablewrap">
          <table>
            <thead><tr>{['Bot', 'Type', 'IP', 'Status', 'App', 'Baseline', 'Running'].map((l) => <th key={l}>{l}</th>)}</tr></thead>
            <tbody>
              {mismatches.length === 0 ? (
                <tr><td className="empty" colSpan={7}>No differences. All {fleet === 'ALL' ? '' : fleet + ' '}bots match the baseline.</td></tr>
              ) : mismatches.map((m) => (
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
          <div><h2>Filter</h2><p className="muted">{fleet === 'ALL' ? 'Applies to both tables below.' : `Applies to the ${fleet} table below.`}</p></div>
          <div className="tools">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bot id or IP" aria-label="Search bot id or IP" />
            <label><input type="checkbox" checked={hideDead} onChange={(e) => setHideDead(e.target.checked)} /> Hide dead_bot</label>
            <label><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> Only bots with a problem</label>
          </div>
        </div>
      </section>

      {fleet !== 'VTM' ? <BotTable type="HTM" bots={model.HTM} extras={model.extras} filters={filters} /> : null}
      {fleet !== 'HTM' ? <BotTable type="VTM" bots={model.VTM} extras={model.extras} filters={filters} /> : null}

      <div className="key">
        <span><b className="w">Amber</b> = differs from what most bots of that type show. No expected values exist for these settings, so the most common value is the reference.</span>
        <span><b className="w">missing</b> = bot is up but sent no value.</span>
        <span><b className="b">Red</b> = app version differs from baseline, or status error/dead.</span>
      </div>
    </>
  );
}
