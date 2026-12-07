'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FW_VERSIONS_PREFIX } from '@/lib/constants';
import { classifyColumnGroup } from '@/lib/fleet-v2';

export function BotDetailDrawer({ bot, baselines, onClose }) {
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

  const usualFw = baselines?.usual_fw?.[bot.type] || {};
  const vdaBadge = bot.vda_status === 'match'
    ? <span className="v2-badge b-ok">{bot.vda_version} (Right / usual)</span>
    : bot.vda_status === 'differs'
      ? <span className="v2-badge b-warn">{bot.vda_version} (Wrong — usual: {bot.usual_vda || 'unknown'})</span>
      : <span className="v2-badge b-unk">{bot.vda_version}</span>;

  const fwBadge = bot.fw_status === 'match'
    ? <span className="v2-badge b-ok">All FW components match usual</span>
    : bot.fw_status === 'unreadable'
      ? <span className="v2-badge b-warn">FW unreadable</span>
      : bot.fw_status === 'n/a'
        ? <span className="v2-badge b-unk">n/a (SSH failed)</span>
        : <span className="v2-badge b-warn">{bot.fw_diff_count} FW component(s) differ</span>;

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
            <div className="kv-head">VDA &amp; FW check</div>
            <div className="kv-grid">
              <div className="kv-k">VDA version</div><div className="kv-v">{vdaBadge}</div>
              <div className="kv-k">Firmware</div><div className="kv-v">{fwBadge}</div>
            </div>
          </div>

          <div className="kv-box">
            <div className="kv-head">Alerts ({bot.alerts.length})</div>
            <div style={{ padding: '8px 10px', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {bot.alerts.length
                ? bot.alerts.map((a, i) => (
                    <span key={i} className={`v2-badge ${a.severity === 'critical' ? 'b-crit' : 'b-warn'}`}>{a.text}</span>
                  ))
                : <span className="v2-badge b-ok">No active alerts</span>}
            </div>
          </div>

          {bot.fw_diffs.length > 0 ? (
            <div className="kv-box">
              <div className="kv-head">FW component differences ({bot.fw_diffs.length})</div>
              <div className="kv-grid">
                {bot.fw_diffs.map((df) => (
                  <div key={df.component} style={{ display: 'contents' }}>
                    <div className="kv-k kv-diff mono">{df.component}</div>
                    <div className="kv-v kv-diff mono">{df.value} <span className="muted">(usual: {df.usual})</span></div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {grouped.map(([grp, fields]) => (
            <details key={grp} className="kv-box" open={['Identity', 'Time', 'Map', 'PLC', 'System'].includes(grp)}>
              <summary className="kv-head" style={{ cursor: 'pointer' }}>{grp} ({fields.length})</summary>
              <div className="kv-grid">
                {fields.map((f) => {
                  let diffNote = '';
                  let isDiff = false;
                  if (grp === 'Firmware versions' && f.name.startsWith(FW_VERSIONS_PREFIX)) {
                    const fullUsual = usualFw[f.name];
                    if (fullUsual !== undefined && f.value !== fullUsual) {
                      isDiff = true;
                      diffNote = fullUsual || 'absent (not installed)';
                    }
                  }
                  return (
                    <div key={f.name} style={{ display: 'contents' }}>
                      <div className={`kv-k mono${isDiff ? ' kv-diff' : ''}`}>{f.name}</div>
                      <div className={`kv-v mono${isDiff ? ' kv-diff' : ''}`}>
                        {f.value}
                        {isDiff ? <span className="muted"> (usual: {diffNote})</span> : null}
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
            <div className="muted">Thresholds &amp; column picker (saved in browser)</div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Link className="btn small" href="/settings">Baselines &amp; Extra Cols</Link>
            <button type="button" className="small" onClick={onClose}>Close (Esc)</button>
          </div>
        </div>
        <div className="v2-drawer-body">
          <div className="kv-box">
            <div className="kv-head">Alert thresholds</div>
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
