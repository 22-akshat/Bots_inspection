'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';

const hasVal = (v) => v !== undefined && v !== null && String(v).trim() !== '';

function numOrNull(v) {
  if (!hasVal(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function fmtNum(v, suffix = '') {
  if (!hasVal(v)) return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  const rounded = Math.abs(n) >= 100 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100;
  return String(rounded) + suffix;
}

function fmtUptime(v) {
  if (!hasVal(v)) return '—';
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return String(v);
  const s = Math.floor(n);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function statusClass(status, dead) {
  if (dead || status === 'dead_bot') return 'status-pill warn';
  if (status === 'ready') return 'status-pill ok';
  if (status === 'processing') return 'status-pill info';
  if (status === 'error' || status === 'dead') return 'status-pill bad';
  return 'status-pill';
}

const COLUMNS = [
  { key: 'id', label: 'ID', type: 'natural', val: (b) => b.id },
  { key: 'ip', label: 'IP', type: 'natural', val: (b) => (hasVal(b.ip) ? b.ip : null) },
  { key: 'model', label: 'Model', type: 'natural', val: (b) => (b.model === '(blank)' ? null : b.model) },
  { key: 'vda', label: 'VDA', type: 'natural', val: (b) => (b.dead || b.vdaKey === 'No response' ? null : (hasVal(b.vda) ? b.vda : null)) },
  { key: 'status', label: 'Status', type: 'text', val: (b) => (hasVal(b.status) ? b.status : null) },
  { key: 'mapStatus', label: 'Map status', type: 'text', val: (b) => (b.dead || !hasVal(b.rec.map_status) ? null : String(b.rec.map_status)) },
  { key: 'mapGroup', label: 'Map group', type: 'natural', val: (b) => (b.dead || !hasVal(b.rec.map_group) ? null : String(b.rec.map_group)) },
  { key: 'drift', label: 'Drift (s)', type: 'number', val: (b) => (b.dead ? null : numOrNull(b.rec.time_drift_sec)) },
  { key: 'cpuTemp', label: 'CPU °C', type: 'number', val: (b) => (b.dead ? null : numOrNull(b.rec['sys.cpu_temp_c'])) },
  { key: 'memPct', label: 'Mem %', type: 'number', val: (b) => (b.dead ? null : numOrNull(b.rec['sys.mem_used_pct'])) },
  { key: 'uptime', label: 'Uptime', type: 'numberOrText', val: (b) => (b.dead || !hasVal(b.rec['sys.uptime']) ? null : b.rec['sys.uptime']) },
  { key: 'apps', label: 'Apps', type: 'number', val: (b) => (b.dead ? null : (b.bad ? b.bad.length : 0)) },
];

function compareValues(av, bv, type, dir) {
  const aEmpty = av === null || av === undefined || av === '';
  const bEmpty = bv === null || bv === undefined || bv === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  const mul = dir === 'asc' ? 1 : -1;
  if (type === 'number') return (Number(av) - Number(bv)) * mul;
  if (type === 'numberOrText') {
    const an = Number(av);
    const bn = Number(bv);
    if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * mul;
  }
  return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * mul;
}

export default function BotTable({ bots, vdaMode }) {
  const [sort, setSort] = useState({ key: 'id', dir: 'asc' });

  const sorted = useMemo(() => {
    const col = COLUMNS.find((c) => c.key === sort.key) || COLUMNS[0];
    return [...bots].sort((a, b) => {
      const cmp = compareValues(col.val(a), col.val(b), col.type, sort.dir);
      if (cmp !== 0) return cmp;
      return a.id.localeCompare(b.id, undefined, { numeric: true });
    });
  }, [bots, sort]);

  function toggleSort(key) {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  }

  return (
    <div className="tablewrap dash-table">
      <table>
        <thead>
          <tr>
            {COLUMNS.map((col) => {
              const active = sort.key === col.key;
              return (
                <th key={col.key} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" className={'th-sort' + (active ? ' on' : '')} onClick={() => toggleSort(col.key)}>
                    <span>{col.label}</span>
                    <span className="sort-ind" aria-hidden="true">{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 ? (
            <tr><td className="empty" colSpan={COLUMNS.length}>No bots match the current filters.</td></tr>
          ) : sorted.map((b) => {
            const vdaOutlier = !b.dead && vdaMode && b.vdaKey !== vdaMode && b.vdaKey !== 'No response' && b.vdaKey !== '(blank)';
            const mismatchTitle = b.bad && b.bad.length
              ? b.bad.map((m) => `${m.app}: ${m.found} (expected ${m.expected})`).join('\n')
              : undefined;
            return (
              <tr key={b.id} className={b.dead ? 'dead' : ''}>
                <td className="bold">
                  <Link href={'/bots/' + encodeURIComponent(b.id)}>{b.id}</Link>
                </td>
                <td className="mono">{hasVal(b.ip) ? b.ip : '—'}</td>
                <td className="mono">{b.model === '(blank)' ? '—' : b.model}</td>
                <td className={'mono' + (vdaOutlier ? ' vda-outlier' : '')}>
                  {b.dead || b.vdaKey === 'No response' ? '—' : (hasVal(b.vda) ? b.vda : '—')}
                </td>
                <td><span className={statusClass(b.status, b.dead)}>{b.status || '—'}</span></td>
                <td>{b.dead || !hasVal(b.rec.map_status) ? '—' : b.rec.map_status}</td>
                <td className="mono">{b.dead || !hasVal(b.rec.map_group) ? '—' : b.rec.map_group}</td>
                <td className="mono">{b.dead ? '—' : fmtNum(b.rec.time_drift_sec)}</td>
                <td className="mono">{b.dead ? '—' : fmtNum(b.rec['sys.cpu_temp_c'], '°C')}</td>
                <td className="mono">{b.dead ? '—' : fmtNum(b.rec['sys.mem_used_pct'], '%')}</td>
                <td className="mono" title={!b.dead && hasVal(b.rec['sys.uptime']) ? String(b.rec['sys.uptime']) : undefined}>
                  {b.dead ? '—' : fmtUptime(b.rec['sys.uptime'])}
                </td>
                <td className={b.dead ? 'off' : (b.bad && b.bad.length ? 'bad' : 'ok')} title={mismatchTitle}>
                  {b.dead ? '—' : (b.appsMatch || '—')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
