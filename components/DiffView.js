import Link from 'next/link';
import { Tiles, BotChips } from './ui';

export default function DiffView({ diff }) {
  const s = diff.summary;
  const rows = [];
  diff.changedBots.forEach((b) => b.changes.forEach((c) => rows.push({ id: b.id, type: b.type, ...c })));
  return (
    <>
      <Tiles items={[['Bots compared', s.compared], ['Bots with changes', s.changedBots, s.changedBots > 0], ['Unchanged', s.unchanged], ['New bots', s.added]]} />

      <section className="sec">
        <h2>Version moves and setting changes</h2>
        <p className="muted">Bots that changed in the same way are grouped together. Bots that are dead_bot in either import only report their status.</p>
        {diff.groups.length === 0 ? <p className="muted">No version or setting changes.</p> : (
          <div className="tablewrap">
            <table>
              <thead><tr>{['Type', 'Field', 'Before', 'Now', 'Bots'].map((l) => <th key={l}>{l}</th>)}</tr></thead>
              <tbody>
                {diff.groups.map((g, i) => (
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
        <h2>Status changes</h2>
        {diff.transitions.length === 0 ? <p className="muted">No bot changed status.</p> : (
          <div className="grid2">
            {diff.transitions.map((t) => (
              <div key={t.label} className="card">
                <b>{t.label}</b> <span className="muted">({t.botIds.length})</span>
                <div style={{ marginTop: 8 }}><BotChips ids={t.botIds} /></div>
              </div>
            ))}
          </div>
        )}
      </section>

      {diff.added.length ? (
        <section className="sec">
          <h2>New bots ({diff.added.length})</h2>
          <div className="tablewrap">
            <table>
              <thead><tr>{['Bot', 'Type', 'IP', 'Status'].map((l) => <th key={l}>{l}</th>)}</tr></thead>
              <tbody>
                {diff.added.map((b) => (
                  <tr key={b.id}><td className="bold"><Link href={'/bots/' + encodeURIComponent(b.id)}>{b.id}</Link></td><td>{b.type}</td><td>{b.ip}</td><td>{b.status}</td></tr>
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
