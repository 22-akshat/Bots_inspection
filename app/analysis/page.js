'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useBaselines } from '@/components/BaselineContext';
import TrendChart from '@/components/TrendChart';
import { EmptyState, Msg } from '@/components/ui';
import { DEFAULT_DISK_THRESHOLD, DEFAULT_RAM_THRESHOLD, analyzeFleetV2 } from '@/lib/fleet-v2';
import { useApi, fmtDate } from '@/lib/useApi';

export default function Analysis() {
  const imports = useApi('/api/imports');
  const { selectedBaseline } = useBaselines();
  const [sel, setSel] = useState('');
  const [typeFilter, setTypeFilter] = useState('HTM');
  const [threshByType, setThreshByType] = useState({ HTM: {}, VTM: {} });

  useEffect(() => {
    try {
      const next = { HTM: {}, VTM: {} };
      const legD = Number(localStorage.getItem('bfc_disk_thresh_v2'));
      const legR = Number(localStorage.getItem('bfc_ram_thresh_v2'));
      for (const typ of ['HTM', 'VTM']) {
        const raw = JSON.parse(localStorage.getItem(`bfc_thresholds_v2.${typ}`) || 'null');
        if (raw && typeof raw === 'object') {
          if (Number.isFinite(Number(raw.diskWarn)) && Number(raw.diskWarn) > 0) next[typ].diskWarn = Number(raw.diskWarn);
          if (Number.isFinite(Number(raw.ramWarn)) && Number(raw.ramWarn) > 0) next[typ].ramWarn = Number(raw.ramWarn);
        } else {
          if (Number.isFinite(legD) && legD > 0) next[typ].diskWarn = legD;
          if (Number.isFinite(legR) && legR > 0) next[typ].ramWarn = legR;
        }
      }
      setThreshByType(next);
    } catch {}
  }, []);

  const list = imports.data || [];
  const cur = sel || (list[0] ? String(list[0].id) : null);
  const snap = useApi(cur ? '/api/imports/' + cur : null);

  const fleet = useMemo(
    () => (snap.data ? analyzeFleetV2(snap.data.records, {
      baseline: selectedBaseline,
      importCreatedAt: snap.data.import?.createdAt,
      diskThresh: { HTM: threshByType.HTM.diskWarn, VTM: threshByType.VTM.diskWarn },
      ramThresh: { HTM: threshByType.HTM.ramWarn, VTM: threshByType.VTM.ramWarn },
    }) : null),
    [snap.data, selectedBaseline, threshByType]
  );

  const diskThresh = threshByType[typeFilter]?.diskWarn ?? selectedBaseline?.[typeFilter.toLowerCase()]?.thresholds?.diskPct ?? DEFAULT_DISK_THRESHOLD;
  const ramThresh = threshByType[typeFilter]?.ramWarn ?? selectedBaseline?.[typeFilter.toLowerCase()]?.thresholds?.ramPct ?? DEFAULT_RAM_THRESHOLD;

  const view = useMemo(() => {
    if (!fleet) return null;
    const filtered = fleet.bots.filter((b) => typeFilter === 'all' || b.type === typeFilter);
    const reach = filtered.filter((b) => !b.is_dead);

    const vdaCounts = new Map();
    const vdaWrong = new Set();
    for (const b of reach) {
      vdaCounts.set(b.vda_version, (vdaCounts.get(b.vda_version) || 0) + 1);
      if (b.vda_unusual || b.vda_status !== 'match') vdaWrong.add(b.vda_version);
    }
    const vdaList = [...vdaCounts.entries()].sort((a, b) => b[1] - a[1]);
    const vdaMax = Math.max(1, ...vdaList.map((x) => x[1]));

    const fwCounts = new Map();
    for (const b of reach) {
      for (const df of b.fw_diffs) fwCounts.set(df.component, (fwCounts.get(df.component) || 0) + 1);
    }
    const fwList = [...fwCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const fwMax = Math.max(1, ...fwList.map((x) => x[1]));

    const speedBlocks = [typeFilter].map((typ) => {
      const grp = reach.filter((b) => b.type === typ);
      const cnts = new Map();
      for (const b of grp) {
        const s = b.forward_top_speed === null ? 'unknown' : `${b.forward_top_speed} m/s`;
        cnts.set(s, (cnts.get(s) || 0) + 1);
      }
      const items = [...cnts.entries()].sort((a, b) => b[1] - a[1]);
      const maxC = Math.max(1, ...items.map((x) => x[1]));
      const u = fleet.baselines.usual_speed[typ];
      const uStr = u !== null && u !== undefined ? `${u} m/s` : null;
      return { typ, count: grp.length, uStr, items, maxC };
    });

    const topDisk = [...filtered].filter((b) => b.disk_use !== null).sort((a, b) => b.disk_use - a.disk_use).slice(0, 12);
    const topRam = [...filtered].filter((b) => b.ram_use !== null).sort((a, b) => b.ram_use - a.ram_use).slice(0, 12);

    return {
      total: fleet.bots.length,
      htm: fleet.bots.filter((b) => b.type === 'HTM').length,
      vtm: fleet.bots.filter((b) => b.type === 'VTM').length,
      vdaList,
      vdaWrong,
      vdaMax,
      fwList,
      fwMax,
      speedBlocks,
      topDisk,
      topRam,
    };
  }, [fleet, typeFilter]);

  const error = imports.error || snap.error;
  if (error) return <Msg kind="err">{error}</Msg>;
  if (imports.loading) return <p className="muted">Loading…</p>;
  if (!list.length) return <EmptyState title="No data yet">Import a file first. <Link href="/import">Go to Import</Link></EmptyState>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="v2-filter-bar">
        <div className="v2-seg" role="group" aria-label="Bot type filter">
          <button type="button" className={typeFilter === 'HTM' ? 'active' : ''} onClick={() => setTypeFilter('HTM')}>
            HTM ({view ? view.htm : 0})
          </button>
          <button type="button" className={typeFilter === 'VTM' ? 'active' : ''} onClick={() => setTypeFilter('VTM')}>
            VTM ({view ? view.vtm : 0})
          </button>
        </div>

        <label className="muted" style={{ marginLeft: 'auto' }}>
          Snapshot{' '}
          <select value={cur || ''} onChange={(e) => setSel(e.target.value)} aria-label="Choose import">
            {list.map((i) => <option key={i.id} value={i.id}>#{i.id} · {i.fileName} · {fmtDate(i.createdAt)}</option>)}
          </select>
        </label>
      </div>

      {!view ? <p className="muted">Loading…</p> : (
        <div className="v2-analysis-grid">
          <div className="v2-card">
            <div className="v2-card-head"><div className="v2-card-title">VDA versions (reachable)</div></div>
            <div className="v2-chart-body">
              {view.vdaList.length === 0 ? <div className="muted">No data.</div> : view.vdaList.map(([ver, cnt]) => (
                <div key={ver} className="v2-bar-row">
                  <div className="v2-bar-label mono">{ver}</div>
                  <div className="v2-bar-track"><div className={`v2-bar-fill ${view.vdaWrong.has(ver) ? 'f-warn' : 'f-ok'}`} style={{ width: `${(cnt / view.vdaMax) * 100}%` }} /></div>
                  <div className="v2-bar-val">{cnt}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="v2-card">
            <div className="v2-card-head"><div className="v2-card-title">FW components that differ most</div></div>
            <div className="v2-chart-body">
              {view.fwList.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ok)', fontWeight: 600 }}>All FW components match across filtered bots.</div>
              ) : view.fwList.map(([comp, cnt]) => (
                <div key={comp} className="v2-bar-row">
                  <div className="v2-bar-label mono" title={comp}>{comp}</div>
                  <div className="v2-bar-track"><div className="v2-bar-fill f-warn" style={{ width: `${(cnt / view.fwMax) * 100}%` }} /></div>
                  <div className="v2-bar-val">{cnt}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="v2-card">
            <div className="v2-card-head"><div className="v2-card-title">forward_top_speed (BOOTS variant)</div></div>
            <div className="v2-chart-body">
              {view.speedBlocks.map((sb) => (
                <div key={sb.typ} style={{ marginBottom: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 4 }}>
                    {sb.typ} ({sb.count} reachable, usual: {sb.uStr || 'none'})
                  </div>
                  {sb.items.length === 0 ? <div className="muted">None</div> : sb.items.map(([val, cnt]) => {
                    const cls = val === 'unknown' ? 'f-unk' : (val === sb.uStr ? 'f-ok' : 'f-warn');
                    return (
                      <div key={val} className="v2-bar-row">
                        <div className="v2-bar-label mono">{val}</div>
                        <div className="v2-bar-track"><div className={`v2-bar-fill ${cls}`} style={{ width: `${(cnt / sb.maxC) * 100}%` }} /></div>
                        <div className="v2-bar-val">{cnt}</div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className="v2-card">
            <div className="v2-card-head">
              <div className="v2-card-title">Fullest disks</div>
              <span className="v2-badge b-neu">threshold: {diskThresh}%</span>
            </div>
            <div className="v2-chart-body">
              {view.topDisk.length === 0 ? <div className="muted">No disk data in this import.</div> : view.topDisk.map((b) => {
                const cls = b.disk_use >= 95 ? 'f-crit' : (b.disk_use > diskThresh ? 'f-warn' : 'f-ok');
                return (
                  <Link key={b.id} href={`/bots/${encodeURIComponent(b.id)}`} className="v2-bar-row clickable" style={{ textDecoration: 'none' }}>
                    <div className="v2-bar-label mono">Bot {b.id} ({b.type})</div>
                    <div className="v2-bar-track">
                      <div className={`v2-bar-fill ${cls}`} style={{ width: `${Math.min(100, b.disk_use)}%` }} />
                      <div className="v2-thresh-line" style={{ left: `${diskThresh}%` }} />
                    </div>
                    <div className="v2-bar-val">{b.disk_use.toFixed(0)}%</div>
                  </Link>
                );
              })}
            </div>
          </div>

          <div className="v2-card">
            <div className="v2-card-head">
              <div className="v2-card-title">Highest RAM</div>
              <span className="v2-badge b-neu">threshold: {ramThresh}%</span>
            </div>
            <div className="v2-chart-body">
              {view.topRam.length === 0 ? <div className="muted">No RAM data in this import.</div> : view.topRam.map((b) => {
                const cls = b.ram_use > ramThresh ? 'f-warn' : 'f-ok';
                return (
                  <Link key={b.id} href={`/bots/${encodeURIComponent(b.id)}`} className="v2-bar-row clickable" style={{ textDecoration: 'none' }}>
                    <div className="v2-bar-label mono">Bot {b.id} ({b.type})</div>
                    <div className="v2-bar-track">
                      <div className={`v2-bar-fill ${cls}`} style={{ width: `${Math.min(100, b.ram_use)}%` }} />
                      <div className="v2-thresh-line" style={{ left: `${ramThresh}%` }} />
                    </div>
                    <div className="v2-bar-val">{b.ram_use.toFixed(1)}%</div>
                  </Link>
                );
              })}
            </div>
          </div>

          <div className="v2-card">
            <div className="v2-card-head"><div className="v2-card-title">Over time (saved imports)</div></div>
            <div style={{ padding: 12 }}><TrendChart imports={list} /></div>
          </div>
        </div>
      )}
    </div>
  );
}
