import Link from 'next/link';
import { columnsFor } from '@/lib/analysis';

export function filterBots(list, { q = '', hideDead = false, onlyIssues = false }) {
  const s = q.trim().toLowerCase();
  return list.filter((b) => {
    if (hideDead && b.dead) return false;
    if (onlyIssues && !b.issue) return false;
    if (s && b.id.toLowerCase().indexOf(s) < 0 && b.ip.toLowerCase().indexOf(s) < 0) return false;
    return true;
  });
}

export default function BotTable({ type, bots, extras, filters }) {
  const labels = columnsFor(type, extras);
  const list = filterBots(bots, filters);
  return (
    <section className="sec">
      <div>
        <h2>{type} bots ({list.length}{list.length === bots.length ? '' : ' of ' + bots.length})</h2>
      </div>
      <div className="tablewrap">
        <table>
          <thead><tr>{labels.map((l) => <th key={l}>{l}</th>)}</tr></thead>
          <tbody>
            {list.length === 0 ? (
              <tr><td className="empty" colSpan={labels.length}>No bots match this filter.</td></tr>
            ) : list.map((b) => (
              <tr key={b.id} className={b.dead ? 'dead' : ''}>
                {b.cells.map((c, i) => (
                  <td key={i} className={c.c + (i === 3 && !b.dead ? ' mono' : '')}>
                    {i === 0 ? <Link href={'/bots/' + encodeURIComponent(b.id)}>{c.t}</Link> : c.t}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
