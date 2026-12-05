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

// Horizontal digital/LED bars for "how many bots have each value".
// Supports optional interactive faceted filtering via `selected` + `onSelect`.
export function Bars({ title, rows, baseline, selected = null, onSelect = null, compact = false }) {
  const total = rows.reduce((s, r) => s + r.count, 0) || 1;
  const top = Math.max(1, ...rows.map((r) => r.count));
  const interactive = typeof onSelect === 'function';
  return (
    <div className={'dist' + (compact ? ' dist-compact' : '') + (interactive ? ' dist-led' : '')}>
      <div className="dist-head">
        <h3>{title}</h3>
        {selected !== null && interactive ? (
          <button type="button" className="dist-clear" onClick={() => onSelect(selected)} title="Clear this filter">
            clear
          </button>
        ) : null}
      </div>
      {rows.map((r) => {
        const tone = r.tone || (baseline !== undefined ? (r.isBaseline ? 'accent' : 'warn') : 'accent');
        const active = interactive && selected === r.value;
        const zero = interactive && r.count === 0;
        const pct = r.count === 0 ? 0 : Math.max(3, (r.count / top) * 100);
        const label = r.label || r.value;
        const tip = r.total !== undefined && r.total !== r.count
          ? `${label}: ${r.count} matching (${r.total} total)`
          : `${label}: ${r.count} of ${total}`;
        const inner = (
          <>
            <div className="barrow-main">
              <div className="lab">
                <span className="lab-text">{label}{r.isBaseline ? '  (baseline)' : ''}</span>
                {r.badge ? <span className={'led-tag tone-' + tone}>{r.badge}</span> : null}
              </div>
              <div className="track">
                <i className={'tone-' + tone + (r.tone ? '' : baseline !== undefined && !r.isBaseline ? ' odd' : '')} style={{ width: pct + '%' }} />
              </div>
            </div>
            <div className={'n led-num tone-' + tone}>{r.count}</div>
          </>
        );
        if (interactive) {
          return (
            <button
              key={r.value}
              type="button"
              className={'barrow barrow-btn' + (active ? ' active' : '') + (zero ? ' zero' : '')}
              aria-pressed={active}
              onClick={() => onSelect(r.value)}
              title={tip}
            >
              {inner}
            </button>
          );
        }
        return (
          <div key={r.value} className="barrow" title={tip}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}
