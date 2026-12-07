'use client';
import { useState } from 'react';
import Link from 'next/link';
import { FleetTabs, Tiles, BotChips } from './ui';

export default function DiffView({ diff }) {
  const [fleet, setFleet] = useState('ALL');
  const s = fleet === 'ALL' || !diff.byType?.[fleet] ? diff.summary : diff.byType[fleet];
  const typeOfId = new Map(diff.changedBots.map((b) => [b.id, b.type]));
  const groups = fleet === 'ALL' ? diff.groups : diff.groups.filter((g) => g.type === fleet);
  const added = fleet === 'ALL' ? diff.added : diff.added.filter((b) => b.type === fleet);
  const transitions = fleet === 'ALL'
    ? diff.transitions
    : diff.transitions
      .map((t) => ({ ...t, botIds: t.botIds.filter((id) => typeOfId.get(id) === fleet) }))
      .filter((t) => t.botIds.length > 0);
  const rows = [];
  diff.changedBots.forEach((b) => {
    if (fleet !== 'ALL' && b.type !== fleet) return;
    b.changes.forEach((c) => rows.push({ id: b.id, type: b.type, ...c }));
  });
  const tabCounts = diff.byType
    ? {
      all: diff.summary.changedBots + diff.summary.added,
      htm: diff.byType.HTM.changedBots + diff.byType.HTM.added,
      vtm: diff.byType.VTM.changedBots + diff.byType.VTM.added,
    }
    : null;

  return (
    <>
      <FleetTabs value={fleet} onChange={setFleet} counts={tabCounts} />
      <Tiles items={[['Bots compared', s.compared], ['Bots with changes', s.changedBots, s.changedBots > 0], ['Unchanged', s.unchanged], ['New bots', s.added]]} />

      <section className="sec">
        <h2>Version moves and setting changes</h2>
        <p className="muted">Bots that changed in the same way are grouped together. Bots that are dead_bot in either import only report their status.</p>
        {groups.length === 0 ? <p className="muted">No version or setting changes.</p> : (
          <div className="tablewrap">
            <table>
              <thead><tr>{['Type', 'Field', 'Before', 'Now', 'Bots'].map((l) => <th key={l}>{l}</th>)}</tr></thead>
              <tbody>
                {groups.map((g, i) => (
                  <tr key={i}>
                    <td>{g.type}</td><td className="bold">{g.label}</td>
                    <td className="mono">{g.from}</td><td className="warn mono">{g.to}</td>
                    <td style={{ whiteSpace: 'normal', minWidth: 160 }}><BotChips ids={g.botIds} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="sec">
        <h2>Reachability changes (reachable / dead_bot)</h2>
        {transitions.length === 0 ? <p className="muted">No bot changed reachability.</p> : (
          <div className="grid2">
            {transitions.map((t) => (
              <div key={t.label} className="card">
                <b>{t.label}</b> <span className="muted">({t.botIds.length})</span>
                <div style={{ marginTop: 8 }}><BotChips ids={t.botIds} /></div>
              </div>
            ))}
          </div>
        )}
      </section>

      {added.length ? (
        <section className="sec">
          <h2>New bots ({added.length})</h2>
          <div className="tablewrap">
            <table>
              <thead><tr>{['Bot', 'Type', 'IP'].map((l) => <th key={l}>{l}</th>)}</tr></thead>
              <tbody>
                {added.map((b) => (
                  <tr key={b.id}><td className="bold"><Link href={'/bots/' + encodeURIComponent(b.id)}>{b.id}</Link></td><td>{b.type}</td><td>{b.ip}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="sec">
        <h2>Every change, bot by bot</h2>
        <div className="tablewrap">
          <table>
            <thead><tr>{['Bot', 'Type', 'Field', 'Before', 'Now'].map((l) => <th key={l}>{l}</th>)}</tr></thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td className="empty" colSpan={5}>Nothing changed between these two imports.</td></tr>
              ) : rows.map((r, i) => (
                <tr key={i}>
                  <td className="bold"><Link href={'/bots/' + encodeURIComponent(r.id)}>{r.id}</Link></td>
                  <td>{r.type}</td><td>{r.label}</td><td className="mono">{r.from}</td><td className="warn mono">{r.to}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
