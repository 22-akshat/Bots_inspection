'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FW_VERSIONS_PREFIX } from '@/lib/constants';
import { CHECK_META, classifyColumnGroup } from '@/lib/fleet-v2';

function statusBadge(status, text) {
  if (status === 'match') return <span className="v2-badge b-ok"><span aria-hidden="true">✓</span> {text || 'Match'}</span>;
  if (status === 'mismatch') return <span className="v2-badge b-bad"><span aria-hidden="true">✕</span> {text || 'Mismatch'}</span>;
  if (status === 'unknown') return <span className="v2-badge b-warn"><span aria-hidden="true">?</span> {text || 'Unknown'}</span>;
  return <span className="v2-badge b-unk"><span aria-hidden="true">—</span> {text || 'No data'}</span>;
}

export function BotDetailDrawer({ bot, baselines, baselineName, onClose }) {
  useEffect(() => {
    if (!bot) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bot, onClose]);

  const grouped = useMemo(() => {
    if (!bot) return [];
    const map = new Map();
    const entries = Object.entries(bot.raw_row || {})
      .filter(([k, v]) => k && k !== 'bot_status' && v !== '' && v !== null && v !== undefined)
      .sort((a, b) => a[0].localeCompare(b[0]));
    for (const [name, value] of entries) {
      const grp = classifyColumnGroup(name);
      if (!map.has(grp)) map.set(grp, []);
      map.get(grp).push({ name, value: String(value) });
    }
    return [...map.entries()];
  }, [bot]);

  if (!bot) return null;

  const expectedFwMap = baselines?.expected_by_type?.[bot.type]?.fw || {};

  return (
    <>
      <div className="v2-backdrop" onClick={onClose} />
      <aside className="v2-drawer" aria-label={`Bot ${bot.id} details`}>
        <div className="v2-drawer-head">
          <div>
            <strong style={{ fontSize: 15 }}>Bot {bot.id} ({bot.type})</strong>
            <div className="mono muted">{bot.ip} · VDA: {bot.vda_version} · FW: {bot.fw_differs}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Link className="btn small" href={'/bots/' + encodeURIComponent(bot.id)}>History</Link>
            <button type="button" className="small" onClick={onClose}>Close (Esc)</button>
          </div>
        </div>
        <div className="v2-drawer-body">
          <div className="kv-box">
            <div className="kv-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span>Baseline Compliance ({baselineName || 'Active'})</span>
              {statusBadge(
                bot.complianceStatus,
                bot.complianceStatus === 'match'
                  ? 'All Match'
                  : (bot.complianceStatus === 'mismatch' ? 'Mismatch' : (bot.complianceStatus === 'unknown' ? 'Unknown' : 'No data'))
              )}
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="v2-mini-table">
                <thead>
                  <tr><th>Check</th><th>Result</th><th>Actual</th><th>Expected</th></tr>
                </thead>
                <tbody>
                  {CHECK_META.map((cm) => {
                    const chk = bot.checks?.[cm.key];
                    if (!chk) return null;
                    const rowCls = chk.status === 'mismatch' ? 'kv-bad' : '';
                    return (
                      <tr key={cm.key} className={rowCls} title={chk.detail}>
                        <td className="bold">{cm.label}</td>
                        <td>{statusBadge(chk.status, chk.status === 'match' ? 'Match' : (chk.status === 'mismatch' ? 'Mismatch' : (chk.status === 'unknown' ? 'Unknown' : 'No data')))}</td>
                        <td className="mono" style={{ whiteSpace: 'normal' }}>{chk.actual}</td>
                        <td className="mono muted" style={{ whiteSpace: 'normal' }}>{chk.expected}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="kv-box">
            <div className="kv-head">Alerts ({bot.alerts.length})</div>
            <div style={{ padding: '8px 10px', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {bot.alerts.length
                ? bot.alerts.map((a, i) => (
                    <span key={i} className={`v2-badge ${a.severity === 'critical' ? 'b-bad' : 'b-warn'}`}>{a.text}</span>
                  ))
                : <span className="v2-badge b-ok"><span aria-hidden="true">✓</span> No active alerts</span>}
            </div>
          </div>

          {(() => {
            const fwItems = bot.fw_items || [];
            const nonMatches = fwItems.filter((it) => it.result !== 'match');
            const matches = fwItems.filter((it) => it.result === 'match');
            return (
              <div className="kv-box">
                <div className="kv-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span>Firmware vs baseline ({FW_VERSIONS_PREFIX}*)</span>
                  {bot.is_dead
                    ? statusBadge('nodata', 'No data')
                    : bot.fw_status === 'unreadable'
                      ? statusBadge('unknown', 'Unknown')
                      : nonMatches.length === 0
                        ? statusBadge('match', `${matches.length} Match`)
                        : statusBadge(bot.fw_wrong_diffs?.length ? 'mismatch' : 'unknown', `${bot.fw_wrong_diffs?.length || 0} Mismatch · ${bot.fw_unknown_diffs?.length || 0} Unknown`)}
                </div>

                {bot.is_dead ? (
                  <div style={{ padding: '8px 10px' }} className="muted">Bot unreachable (dead_bot).</div>
                ) : bot.fw_status === 'unreadable' ? (
                  <div style={{ padding: '8px 10px' }} className="muted">
                    {statusBadge('unknown', 'Unknown')} Firmware unreadable ({bot.fw_error || 'error'}).
                  </div>
                ) : (
                  <>
                    {nonMatches.length > 0 ? (
                      <div style={{ overflowX: 'auto' }}>
                        <table className="v2-mini-table">
                          <thead>
                            <tr><th>Component</th><th>Actual</th><th>Expected</th><th>Result</th></tr>
                          </thead>
                          <tbody>
                            {nonMatches.map((it) => (
                              <tr key={it.component} className={it.result === 'mismatch' ? 'kv-bad' : ''}>
                                <td className="mono">
                                  <div className="bold">{it.component}</div>
                                  <div className="muted" style={{ fontSize: 10 }}>{FW_VERSIONS_PREFIX}{it.component}</div>
                                </td>
                                <td className="mono" style={{ whiteSpace: 'normal' }}>{it.actual}</td>
                                <td className="mono muted" style={{ whiteSpace: 'normal' }}>{it.expected}</td>
                                <td>{statusBadge(it.result, it.result === 'mismatch' ? 'Mismatch' : 'Unknown')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}

                    {matches.length > 0 ? (
                      <details style={{ borderTop: nonMatches.length > 0 ? '1px solid var(--line)' : undefined }}>
                        <summary style={{ padding: '7px 10px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }} className="muted">
                          Matches ({matches.length} components)
                        </summary>
                        <div style={{ overflowX: 'auto' }}>
                          <table className="v2-mini-table">
                            <thead>
                              <tr><th>Component</th><th>Actual</th><th>Expected</th><th>Result</th></tr>
                            </thead>
                            <tbody>
                              {matches.map((it) => (
                                <tr key={it.component}>
                                  <td className="mono">
                                    <div className="bold">{it.component}</div>
                                    <div className="muted" style={{ fontSize: 10 }}>{FW_VERSIONS_PREFIX}{it.component}</div>
                                  </td>
                                  <td className="mono" style={{ whiteSpace: 'normal' }}>{it.actual}</td>
                                  <td className="mono muted" style={{ whiteSpace: 'normal' }}>{it.expected}</td>
                                  <td>{statusBadge('match', 'Match')}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </details>
                    ) : null}
                  </>
                )}
              </div>
            );
          })()}

          {grouped.map(([grp, fields]) => (
            <details key={grp} className="kv-box" open={['Identity', 'Time', 'Map', 'PLC', 'System'].includes(grp)}>
              <summary className="kv-head" style={{ cursor: 'pointer' }}>{grp} ({fields.length})</summary>
              <div className="kv-grid">
                {fields.map((f) => {
                  let diffNote = '';
                  let isDiff = false;
                  if (grp === 'Firmware versions' && f.name.startsWith(FW_VERSIONS_PREFIX)) {
                    const comp = f.name.slice(FW_VERSIONS_PREFIX.length);
                    const expVal = expectedFwMap[comp];
                    if (expVal !== undefined && ((expVal === 'absent' && f.value !== '') || (expVal !== 'absent' && f.value !== expVal))) {
                      isDiff = true;
                      diffNote = expVal === 'absent' ? 'absent (not installed)' : expVal;
                    }
                  }
                  return (
                    <div key={f.name} style={{ display: 'contents' }}>
                      <div className={`kv-k mono${isDiff ? ' kv-bad' : ''}`}>{f.name}</div>
                      <div className={`kv-v mono${isDiff ? ' kv-bad' : ''}`}>
                        {f.value}
                        {isDiff ? <span className="muted"> (expected: {diffNote})</span> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>
          ))}
        </div>
      </aside>
    </>
  );
}

export function TableSettingsDrawer({
  open,
  onClose,
  diskThresh,
  ramThresh,
  onApplyThresholds,
  catalog,
  visibleCols,
  defaultCols,
  onChangeVisibleCols,
}) {
  const [diskVal, setDiskVal] = useState(String(diskThresh));
  const [ramVal, setRamVal] = useState(String(ramThresh));
  const [q, setQ] = useState('');

  useEffect(() => {
    setDiskVal(String(diskThresh));
    setRamVal(String(ramThresh));
  }, [diskThresh, ramThresh, open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const groups = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = query
      ? catalog.filter((c) => c.name.toLowerCase().includes(query) || c.label.toLowerCase().includes(query) || c.group.toLowerCase().includes(query))
      : catalog;
    const map = new Map();
    for (const c of list) {
      if (!map.has(c.group)) map.set(c.group, []);
      map.get(c.group).push(c);
    }
    return [...map.entries()];
  }, [catalog, q]);

  if (!open) return null;

  const selected = new Set(visibleCols);

  function toggleCol(name) {
    const next = new Set(selected);
    if (next.has(name)) {
      if (name !== 'id') next.delete(name);
    } else {
      next.add(name);
    }
    next.add('id');
    onChangeVisibleCols(['id', ...[...next].filter((x) => x !== 'id')]);
  }

  function toggleGroup(cols, checked) {
    const next = new Set(selected);
    for (const c of cols) {
      if (checked) next.add(c.name);
      else if (c.name !== 'id') next.delete(c.name);
    }
    next.add('id');
    onChangeVisibleCols(['id', ...[...next].filter((x) => x !== 'id')]);
  }

  return (
    <>
      <div className="v2-backdrop" onClick={onClose} />
      <aside className="v2-drawer" aria-label="Dashboard table settings">
        <div className="v2-drawer-head">
          <div>
            <strong style={{ fontSize: 15 }}>Display &amp; Columns</strong>
            <div className="muted">View thresholds &amp; column picker (saved in browser)</div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Link className="btn small" href="/settings">Baselines &amp; Extra Cols</Link>
            <button type="button" className="small" onClick={onClose}>Close (Esc)</button>
          </div>
        </div>
        <div className="v2-drawer-body">
          <div className="kv-box">
            <div className="kv-head">Local override thresholds</div>
            <div style={{ padding: 10, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
              <label className="v2-chk">
                Disk % &gt; <input type="number" min="1" max="100" value={diskVal} onChange={(e) => setDiskVal(e.target.value)} style={{ width: 72 }} />
              </label>
              <label className="v2-chk">
                RAM % &gt; <input type="number" min="1" max="100" value={ramVal} onChange={(e) => setRamVal(e.target.value)} style={{ width: 72 }} />
              </label>
              <button
                type="button"
                className="primary small"
                onClick={() => onApplyThresholds(Number(diskVal) || 85, Number(ramVal) || 85)}
              >
                Apply thresholds
              </button>
            </div>
          </div>

          <div className="kv-box">
            <div className="kv-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <span>Visible columns ({selected.size} selected)</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="small" onClick={() => onChangeVisibleCols([...defaultCols])}>Reset default</button>
                <button type="button" className="small" onClick={() => onChangeVisibleCols(['id'])}>Hide all</button>
              </div>
            </div>
            <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search columns..."
                style={{ width: '100%' }}
              />
              {groups.map(([grp, cols]) => {
                const selCnt = cols.filter((c) => selected.has(c.name)).length;
                return (
                  <div key={grp} className="v2-col-group">
                    <div className="v2-col-group-head">
                      <label className="v2-chk">
                        <input
                          type="checkbox"
                          checked={selCnt === cols.length}
                          onChange={(e) => toggleGroup(cols, e.target.checked)}
                        />
                        <span>{grp} ({selCnt}/{cols.length})</span>
                      </label>
                    </div>
                    <div className="v2-col-group-list">
                      {cols.map((c) => (
                        <label key={c.name} className="v2-col-item" title={c.name}>
                          <input type="checkbox" checked={selected.has(c.name)} onChange={() => toggleCol(c.name)} />
                          <span className="mono">{c.label === c.name ? c.name : `${c.label} (${c.name})`}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
              {groups.length === 0 ? <div className="muted">No columns match &ldquo;{q}&rdquo;.</div> : null}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
