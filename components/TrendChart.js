// imports: newest first, each with stats {withData, dead, offBaseline, withProblem}
const SERIES = [
  ['withData', 'Sent data', 'var(--accent)'],
  ['dead', 'dead_bot', 'var(--muted)'],
  ['withProblem', 'With a problem', 'var(--warn)'],
  ['offBaseline', 'Off baseline', 'var(--bad)'],
];

export default function TrendChart({ imports }) {
  const pts = [...imports].reverse();
  if (!pts.length) return null;
  const W = 820, H = 260, L = 40, R = 16, T = 12, B = 44;
  const max = Math.max(1, ...pts.flatMap((p) => SERIES.map(([k]) => (p.stats && p.stats[k]) || 0)));
  const top = Math.ceil(max / 10) * 10 || 10;
  const x = (i) => (pts.length === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (pts.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const ticks = [0, top / 2, top];
  const labelEvery = Math.ceil(pts.length / 8);
  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Bots per import over time">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" />
            <text x={L - 6} y={y(t) + 4} textAnchor="end">{t}</text>
          </g>
        ))}
        {SERIES.map(([k, , color]) => (
          <g key={k}>
            <polyline fill="none" stroke={color} strokeWidth="2" points={pts.map((p, i) => x(i) + ',' + y((p.stats && p.stats[k]) || 0)).join(' ')} />
            {pts.map((p, i) => <circle key={i} cx={x(i)} cy={y((p.stats && p.stats[k]) || 0)} r="3" fill={color} />)}
          </g>
        ))}
        {pts.map((p, i) => (i % labelEvery === 0 || i === pts.length - 1) ? (
          <text key={p.id} x={x(i)} y={H - B + 18} textAnchor="middle">{new Date(p.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</text>
        ) : null)}
      </svg>
      <div className="legend">
        {SERIES.map(([k, label, color]) => <span key={k}><i style={{ background: color }} />{label}</span>)}
      </div>
    </div>
  );
}
