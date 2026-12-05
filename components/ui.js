import Link from 'next/link';

export function FleetTabs({ value, onChange, counts }) {
  const opts = [
    ['ALL', counts ? `All (${counts.all})` : 'All'],
    ['HTM', counts ? `HTM (${counts.htm})` : 'HTM'],
    ['VTM', counts ? `VTM (${counts.vtm})` : 'VTM'],
  ];
  return (
    <div className="tabs" role="tablist" aria-label="Bot type">
      {opts.map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={value === key}
          className={value === key ? 'on' : ''}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Tiles({ items }) {
  return (
    <div className="tiles">
      {items.map(([label, value, flag]) => (
        <div key={label} className={'tile' + (flag ? ' flag' : '')}>
          <b>{value}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

export function Msg({ kind, children }) {
  if (!children) return null;
  return (
    <div className={'msg ' + (kind === 'err' ? 'err' : kind === 'ok' ? 'okmsg' : '')} style={{ display: 'block' }} role="status">
      {children}
    </div>
  );
}

export function EmptyState({ title, children }) {
  return (
    <div className="empty-state">
      <b style={{ color: 'var(--fg)' }}>{title}</b>
      <p style={{ marginTop: 6 }}>{children}</p>
    </div>
  );
}

export function BotChips({ ids, max = 14 }) {
  const shown = ids.slice(0, max);
  return (
    <span className="chips">
      {shown.map((id) => (
        <Link key={id} className="chip" href={'/bots/' + encodeURIComponent(id)}>{id}</Link>
      ))}
      {ids.length > max ? <span className="chip">+{ids.length - max} more</span> : null}
    </span>
  );
}

// Horizontal bars for "how many bots have each value".
export function Bars({ title, rows, baseline }) {
  const total = rows.reduce((s, r) => s + r.count, 0) || 1;
  const top = rows.length ? rows[0].count : 1;
  return (
    <div className="dist">
      <h3>{title}</h3>
      {rows.map((r) => {
        const odd = baseline !== undefined ? !r.isBaseline : false;
        return (
          <div key={r.value} className="barrow" title={r.count + ' of ' + total}>
            <div>
              <div className="lab">{r.value}{r.isBaseline ? '  (baseline)' : ''}</div>
              <div className="track"><i className={odd ? 'odd' : ''} style={{ width: Math.max(2, (r.count / top) * 100) + '%' }} /></div>
            </div>
            <div className="n">{r.count}</div>
          </div>
        );
      })}
    </div>
  );
}
