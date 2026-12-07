'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useBaselines } from './BaselineContext';
import { FleetTabs, Tiles, BotChips } from './ui';
import { CHECK_META, analyzeFleetV2 } from '@/lib/fleet-v2';

export default function DiffView({ diff, fromRecords = null, toRecords = null, fromImport = null, toImport = null }) {
  const [fleet, setFleet] = useState('ALL');
  const { selectedBaseline } = useBaselines();

  const complianceDiff = useMemo(() => {
    if (!fromRecords || !toRecords || !selectedBaseline) return null;
    const prevModel = analyzeFleetV2(fromRecords, { baseline: selectedBaseline, importCreatedAt: fromImport?.createdAt });
    const nextModel = analyzeFleetV2(toRecords, { baseline: selectedBaseline, importCreatedAt: toImport?.createdAt });
    const prevMap = new Map(prevModel.bots.map((b) => [b.id, b]));
    const toMismatch = [];
    const toMatch = [];
    let stillMismatch = 0;
    let stillMatch = 0;

    for (const b of nextModel.bots) {
      if (fleet !== 'ALL' && b.type !== fleet) continue;
      const p = prevMap.get(b.id);
      if (!p || p.is_dead || b.is_dead) continue;
      if (p.complianceStatus === 'match' && b.complianceStatus === 'mismatch') {
        const failedChecks = CHECK_META.filter((c) => b.checks?.[c.key]?.status === 'mismatch').map((c) => c.label);
        toMismatch.push({ id: b.id, type: b.type, ip: b.ip, failedChecks });
      } else if (p.complianceStatus === 'mismatch' && b.complianceStatus === 'match') {
        const fixedChecks = CHECK_META.filter((c) => p.checks?.[c.key]?.status === 'mismatch').map((c) => c.label);
        toMatch.push({ id: b.id, type: b.type, ip: b.ip, fixedChecks });
      } else if (b.complianceStatus === 'mismatch') {
        stillMismatch++;
      } else if (b.complianceStatus === 'match') {
        stillMatch++;
      }
    }
    return { toMismatch, toMatch, stillMismatch, stillMatch };
  }, [fromRecords, toRecords, fromImport?.createdAt, toImport?.createdAt, selectedBaseline, fleet]);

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

      {complianceDiff ? (
        <section className="sec">
          <h2>Baseline compliance transitions ({selectedBaseline?.name})</h2>
          <Tiles items={[
            ['Match → Mismatch', complianceDiff.toMismatch.length, complianceDiff.toMismatch.length > 0],
            ['Mismatch → Match', complianceDiff.toMatch.length],
            ['Still Mismatch', complianceDiff.stillMismatch],
            ['Still Match', complianceDiff.stillMatch],
          ]} />
          <div className="grid2">
            <div className="card">
              <strong style={{ color: 'var(--crit)' }}>Match &rarr; Mismatch ({complianceDiff.toMismatch.length})</strong>
              {complianceDiff.toMismatch.length === 0 ? (
                <p className="muted" style={{ marginTop: 6 }}>No bots regressed from Match to Mismatch.</p>
              ) : (
                <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {complianceDiff.toMismatch.map((b) => (
                    <div key={b.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <Link className="bot-chip" href={'/bots/' + encodeURIComponent(b.id)}>{b.id} ({b.type})</Link>
                      <span className="v2-badge b-bad">✕ {b.failedChecks.join(', ')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="card">
              <strong style={{ color: 'var(--ok)' }}>Mismatch &rarr; Match ({complianceDiff.toMatch.length})</strong>
              {complianceDiff.toMatch.length === 0 ? (
                <p className="muted" style={{ marginTop: 6 }}>No bots moved from Mismatch to Match.</p>
              ) : (
                <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {complianceDiff.toMatch.map((b) => (
                    <div key={b.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <Link className="bot-chip" href={'/bots/' + encodeURIComponent(b.id)}>{b.id} ({b.type})</Link>
                      <span className="v2-badge b-ok">✓ Fixed: {b.fixedChecks.join(', ')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      ) : null}

      <section className="sec">
        <h2>Version moves and setting changes</h2>
        <p className="muted">Bots that changed in the same way are grouped together. Bots that are dead_bot in either import only report reachability.</p>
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
