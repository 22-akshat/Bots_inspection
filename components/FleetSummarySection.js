'use client';
import { useMemo } from 'react';
import {
  CAM_DIST_KEY,
  NOT_REPORTED,
  OBS_ERROR_KEY,
  buildTypeSummary,
  cleanFieldValue,
  driftBucket,
  lidarTupleForBot,
  numFieldValue,
  parseDiskRootPct,
  pctBucket,
} from '@/lib/summary-metrics';
import { HTM_SPEED_COL, VTM_SPEED_COL } from '@/lib/constants';

function toneFill(tone) {
  if (tone === 'ok') return 'f-ok';
  if (tone === 'crit') return 'f-crit';
  if (tone === 'warn') return 'f-warn';
  return 'f-unk';
}

function toneBadgeCls(tone) {
  if (tone === 'ok') return 'b-ok';
  if (tone === 'crit') return 'b-bad';
  if (tone === 'warn') return 'b-warn';
  return 'b-unk';
}

function CardShell({ title, subtitle, badgeText, badgeTone = 'b-neu', deadCount, children, fullWidth = false }) {
  return (
    <article className={`v2-card${fullWidth ? ' sum-card-full' : ''}`}>
      <div className="v2-card-head">
        <div style={{ minWidth: 0 }}>
          <div className="v2-card-title">{title}</div>
          <div className="muted" style={{ fontSize: 11.5 }}>{subtitle}</div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          {badgeText ? <span className={`v2-badge ${badgeTone}`}>{badgeText}</span> : null}
          {deadCount > 0 ? <span className="v2-badge b-unk" title="Excluded from chart counts">Dead: {deadCount}</span> : null}
        </div>
      </div>
      <div className="v2-chart-body">{children}</div>
    </article>
  );
}

function MissingDataNotice({ keys }) {
  return (
    <div className="sum-missing-box">
      <strong>No data in this import</strong>
      {keys && keys.length ? (
        <div className="mono muted" style={{ fontSize: 11, marginTop: 4, overflowWrap: 'anywhere' }}>
          Missing key(s): {keys.join(', ')}
        </div>
      ) : null}
    </div>
  );
}

function BarRows({ items, activeKey = null, onClickItem }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {items.map((it) => {
        const k = it.key ?? it.value ?? it.group ?? it.label;
        const selected = activeKey !== null && activeKey === k;
        return (
          <button
            key={k}
            type="button"
            className={`v2-bar-row clickable${selected ? ' selected' : ''}`}
            onClick={() => onClickItem(it)}
            title={`Click to filter table: ${it.label || k} (${it.count})`}
          >
            <div className="v2-bar-label mono">{it.label || k}</div>
            <div className="v2-bar-track">
              <div className={`v2-bar-fill ${toneFill(it.tone)}`} style={{ width: `${it.pct}%` }} />
            </div>
            <div className="v2-bar-val"><strong>{it.count}</strong></div>
          </button>
        );
      })}
    </div>
  );
}

function VdaVerticalCard({ vda, deadCount, typeFilter, activeVda, onSelectVda }) {
  return (
    <CardShell
      title={`VDA versions (${typeFilter})`}
      subtitle="Bots per VDA version (most common green, differing red)"
      badgeText={`${vda.items.reduce((s, x) => s + x.count, 0)} bots`}
      deadCount={deadCount}
      fullWidth
    >
      {vda.items.length === 0 ? (
        <div className="muted">No reachable {typeFilter} bots with VDA data.</div>
      ) : (
        <div className="vda-vchart" style={{ padding: '4px 4px 2px' }}>
          <div className="vda-yaxis" aria-hidden="true">
            <span>{vda.maxCount}</span>
            <span>{vda.midTick}</span>
            <span>0</span>
          </div>
          <div className="vda-plot-wrap">
            <div className="vda-plot">
              <div className="vda-grid-line" style={{ top: '24px' }} />
              <div className="vda-grid-line" style={{ top: 'calc(24px + (100% - 58px) / 2)' }} />
              {vda.items.map((bar) => {
                const isSel = activeVda === bar.version;
                return (
                  <button
                    key={bar.version}
                    type="button"
                    className={`vda-bar-col sum-vda-btn${isSel ? ' selected' : ''}`}
                    onClick={() => onSelectVda(bar.version)}
                    title={`${bar.version}: ${bar.count} ${typeFilter} bot(s) — click to filter table`}
                  >
                    <span className="vda-bar-count">{bar.count}</span>
                    <div
                      className={`vda-bar-rect ${bar.isMajor ? 'is-major' : 'is-other'}`}
                      style={{ height: `${bar.heightPct}%` }}
                    />
                    <span className="vda-bar-xlabel mono">{bar.version}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </CardShell>
  );
}

function FwCard({ fw, deadCount, onSelectStatus, onSelectComp }) {
  const badgeText = fw.wrong > 0 ? `${fw.wrong} wrong` : (fw.unknown > 0 ? `${fw.unknown} unknown` : 'all match');
  const badgeTone = fw.wrong > 0 ? 'b-bad' : (fw.unknown > 0 ? 'b-warn' : 'b-ok');
  return (
    <CardShell
      title="Firmware (FW)"
      subtitle="Baseline match vs wrong vs unknown components"
      badgeText={badgeText}
      badgeTone={badgeTone}
      deadCount={deadCount}
    >
      <div className="sum-stat-pills">
        <button type="button" className="sum-mini-pill tone-ok" onClick={() => onSelectStatus('match')}>
          <span>On baseline</span>
          <strong>{fw.match}</strong>
        </button>
        <button type="button" className="sum-mini-pill tone-crit" onClick={() => onSelectStatus('differs')}>
          <span>Wrong</span>
          <strong>{fw.wrong}</strong>
        </button>
        <button type="button" className="sum-mini-pill tone-warn" onClick={() => onSelectStatus('unknown')}>
          <span>Unknown</span>
          <strong>{fw.unknown}</strong>
        </button>
      </div>

      {fw.wrongComponents.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--ok)', fontWeight: 600 }}>No wrong FW components among reachable bots.</div>
      ) : (
        <div style={{ maxHeight: 190, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5 }}>
          {fw.wrongComponents.map((c) => (
            <button
              key={c.component}
              type="button"
              className="v2-bar-row clickable"
              onClick={() => onSelectComp(c.component)}
              title={`Expected: ${c.expected} — click to filter table`}
            >
              <div className="v2-bar-label mono">{c.component}</div>
              <div className="v2-bar-track"><div className="v2-bar-fill f-crit" style={{ width: `${c.pct}%` }} /></div>
              <div className="v2-bar-val"><strong>{c.count}</strong></div>
            </button>
          ))}
        </div>
      )}
    </CardShell>
  );
}

function LidarCard({ lidarList, deadCount, onSelectLidar }) {
  const allMissing = lidarList.every((s) => s.missingAll);
  const diffTotal = lidarList.reduce((sum, s) => sum + (s.diff || 0), 0);
  return (
    <CardShell
      title={lidarList.length > 1 ? 'Lidar (lidar[0] & lidar[1])' : 'Lidar (lidar[0])'}
      subtitle="6-axis sensor_pos match vs most common config"
      badgeText={allMissing ? 'No data' : (diffTotal ? `${diffTotal} different` : 'all match')}
      badgeTone={allMissing ? 'b-unk' : (diffTotal ? 'b-bad' : 'b-ok')}
      deadCount={deadCount}
    >
      {allMissing ? (
        <MissingDataNotice keys={lidarList[0]?.missingKeys} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {lidarList.map((s) => (
            <div key={s.index} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {lidarList.length > 1 ? <div className="mono muted" style={{ fontSize: 11.5, fontWeight: 700 }}>lidar[{s.index}]</div> : null}
              {s.missingAll ? (
                <MissingDataNotice keys={s.missingKeys} />
              ) : (
                <BarRows
                  items={s.items}
                  onClickItem={(it) => onSelectLidar(s.index, it.key, s.majority)}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </CardShell>
  );
}

function MapCard({ map, deadCount, onSelectMapGroup, onSelectNotUsual }) {
  return (
    <CardShell
      title="Bot Map"
      subtitle="Map group split and MD5 mismatches vs usual map"
      badgeText={map.missingAll ? 'No data' : (map.notUsual ? `${map.notUsual} not usual` : 'all usual')}
      badgeTone={map.missingAll ? 'b-unk' : (map.notUsual ? 'b-bad' : 'b-ok')}
      deadCount={deadCount}
    >
      {map.missingAll ? (
        <MissingDataNotice keys={['map_group', 'map_md5', 'map_status']} />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`sum-mini-pill ${map.notUsual ? 'tone-crit' : 'tone-ok'}`}
              onClick={onSelectNotUsual}
              title="Click to filter bots whose map is not the usual MD5"
            >
              <span>Not the usual</span>
              <strong>{map.notUsual}</strong>
            </button>
          </div>
          <BarRows
            items={map.items.map((x) => ({ ...x, key: x.group, label: x.group }))}
            onClickItem={(it) => onSelectMapGroup(it.group)}
          />
        </>
      )}
    </CardShell>
  );
}

function DiscreteBarCard({ title, subtitle, summary, missingKeys, deadCount, onSelectValue }) {
  const diffCount = summary.missingAll ? 0 : summary.items.filter((x) => x.tone === 'crit').reduce((s, x) => s + x.count, 0);
  const nrCount = summary.missingAll ? 0 : summary.items.filter((x) => x.value === NOT_REPORTED).reduce((s, x) => s + x.count, 0);
  const badgeText = summary.missingAll ? 'No data' : (diffCount ? `${diffCount} differ` : (nrCount ? `${nrCount} not reported` : 'all match'));
  const badgeTone = summary.missingAll ? 'b-unk' : (diffCount ? 'b-bad' : (nrCount ? 'b-warn' : 'b-ok'));

  return (
    <CardShell title={title} subtitle={subtitle} badgeText={badgeText} badgeTone={badgeTone} deadCount={deadCount}>
      {summary.missingAll ? (
        <MissingDataNotice keys={missingKeys} />
      ) : (
        <BarRows items={summary.items} onClickItem={(it) => onSelectValue(it.value)} />
      )}
    </CardShell>
  );
}

function DiskRamCard({ diskRam, deadCount, onSelectDiskBucket, onSelectRamBucket }) {
  const highTotal = diskRam.diskHigh + diskRam.ramHigh;
  return (
    <CardShell
      title="Bot Disk & RAM"
      subtitle="Usage distribution (sys.disk_root & mem_used_pct); >85% highlighted"
      badgeText={highTotal ? `${highTotal} >85%` : 'all ≤85%'}
      badgeTone={highTotal ? 'b-bad' : 'b-ok'}
      deadCount={deadCount}
    >
      <div className="sum-two-hist">
        <div>
          <div className="muted" style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 6 }}>
            Disk (sys.disk_root) {diskRam.diskHigh > 0 ? <span className="v2-badge b-bad">{diskRam.diskHigh} &gt;85%</span> : null}
          </div>
          {diskRam.missingDisk ? (
            <MissingDataNotice keys={['sys.disk_root']} />
          ) : (
            <BarRows items={diskRam.disk} onClickItem={(it) => onSelectDiskBucket(it.key)} />
          )}
        </div>
        <div>
          <div className="muted" style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 6 }}>
            RAM (sys.mem_used_pct) {diskRam.ramHigh > 0 ? <span className="v2-badge b-bad">{diskRam.ramHigh} &gt;85%</span> : null}
          </div>
          {diskRam.missingRam ? (
            <MissingDataNotice keys={['sys.mem_used_pct']} />
          ) : (
            <BarRows items={diskRam.ram} onClickItem={(it) => onSelectRamBucket(it.key)} />
          )}
        </div>
      </div>
    </CardShell>
  );
}

function PlcDonutCard({ plc, deadCount, onSelectPlc }) {
  const total = Math.max(1, plc.total);
  const segs = [
    { key: 'yes', label: 'Yes (configured)', count: plc.yes, color: 'var(--ok)' },
    { key: 'no', label: 'No', count: plc.no, color: 'var(--crit)' },
    ...(plc.other > 0 ? [{ key: 'other', label: NOT_REPORTED, count: plc.other, color: 'var(--warn)' }] : []),
  ];
  const radius = 38;
  const circ = 2 * Math.PI * radius;
  let offset = 0;
  const arcs = segs.filter((s) => s.count > 0).map((s) => {
    const len = (s.count / total) * circ;
    const arc = { ...s, len, offset };
    offset += len;
    return arc;
  });
  const yesPct = plc.total ? Math.round((plc.yes / plc.total) * 100) : 0;

  return (
    <CardShell
      title="PLC configured"
      subtitle="plc_configured split across reachable bots"
      badgeText={plc.missingAll ? 'No data' : `${yesPct}% yes`}
      badgeTone={plc.missingAll ? 'b-unk' : (plc.no > 0 ? 'b-bad' : 'b-ok')}
      deadCount={deadCount}
    >
      {plc.missingAll ? (
        <MissingDataNotice keys={['plc_configured']} />
      ) : (
        <div className="sum-donut-wrap" style={{ padding: 2 }}>
          <svg width="102" height="102" viewBox="0 0 102 102" role="img" aria-label={`PLC configured: ${yesPct}% yes`}>
            <circle cx="51" cy="51" r={radius} fill="none" stroke="var(--surface-2)" strokeWidth="13" />
            <g transform="rotate(-90 51 51)">
              {arcs.map((a) => (
                <circle
                  key={a.key}
                  cx="51"
                  cy="51"
                  r={radius}
                  fill="none"
                  stroke={a.color}
                  strokeWidth="13"
                  strokeDasharray={`${a.len} ${circ}`}
                  strokeDashoffset={-a.offset}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelectPlc(a.key)}
                />
              ))}
            </g>
            <text x="51" y="48" textAnchor="middle" fill="var(--fg)" fontSize="16" fontWeight="700">{yesPct}%</text>
            <text x="51" y="63" textAnchor="middle" fill="var(--muted)" fontSize="10">yes</text>
          </svg>
          <div className="sum-donut-legend">
            {segs.map((s) => (
              <button key={s.key} type="button" className="sum-legend-item" onClick={() => onSelectPlc(s.key)}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <span className="sum-legend-dot" style={{ background: s.color }} />
                  <span>{s.label}</span>
                </span>
                <strong className="mono">{s.count}</strong>
              </button>
            ))}
          </div>
        </div>
      )}
    </CardShell>
  );
}

function TimeCard({ time, deadCount, onSelectDrift, onSelectNtp }) {
  const highDrift = time.drift.find((d) => d.key === 'high')?.count || 0;
  const ntpNo = time.ntp.find((n) => n.key === 'no')?.count || 0;
  return (
    <CardShell
      title="Time of bot"
      subtitle="Clock drift (time_drift_sec) buckets and NTP sync status"
      badgeText={time.missingAll ? 'No data' : (highDrift || ntpNo ? `${highDrift + ntpNo} issue(s)` : 'synced')}
      badgeTone={time.missingAll ? 'b-unk' : (highDrift || ntpNo ? 'b-bad' : 'b-ok')}
      deadCount={deadCount}
    >
      {time.missingAll ? (
        <MissingDataNotice keys={time.missingKeys} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <BarRows items={time.drift} onClickItem={(it) => onSelectDrift(it.key)} />
          <div className="sum-stat-pills">
            {time.ntp.map((n) => (
              <button key={n.key} type="button" className={`sum-mini-pill tone-${n.tone}`} onClick={() => onSelectNtp(n.key)}>
                <span>{n.label}</span>
                <strong>{n.count}</strong>
              </button>
            ))}
          </div>
        </div>
      )}
    </CardShell>
  );
}

function CameraRecheckCard({ camRecheck, deadCount, onSelectRecheck }) {
  return (
    <CardShell
      title="Enable camera recheck"
      subtitle="enable_camera_recheck (0/1), position (expected 700), threshold (expected 25)"
      badgeText={camRecheck.missingAll ? 'No data' : 'reported'}
      badgeTone={camRecheck.missingAll ? 'b-unk' : 'b-ok'}
      deadCount={deadCount}
    >
      {camRecheck.missingAll ? (
        <MissingDataNotice keys={camRecheck.missingKeys} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <div className="muted" style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 4 }}>enable_camera_recheck</div>
            <BarRows items={camRecheck.enabled.items} onClickItem={(it) => onSelectRecheck('enable', it.value)} />
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 4 }}>camera_recheck_position (expected 700)</div>
            <BarRows items={camRecheck.position.items} onClickItem={(it) => onSelectRecheck('position', it.value)} />
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 4 }}>camera_recheck_threshold (expected 25)</div>
            <BarRows items={camRecheck.threshold.items} onClickItem={(it) => onSelectRecheck('threshold', it.value)} />
          </div>
        </div>
      )}
    </CardShell>
  );
}

export default function FleetSummarySection({
  typeFilter,
  fleetBots,
  vdaDistRows,
  expectedByType,
  activeVda,
  onSelectTableFilter,
}) {
  const s = useMemo(
    () => buildTypeSummary(typeFilter, fleetBots, vdaDistRows, expectedByType),
    [typeFilter, fleetBots, vdaDistRows, expectedByType]
  );

  const speedCol = typeFilter === 'HTM' ? HTM_SPEED_COL : VTM_SPEED_COL;

  const emit = (patch) => onSelectTableFilter(patch);

  const vdaCard = (
    <VdaVerticalCard
      vda={s.vda}
      deadCount={s.deadCount}
      typeFilter={typeFilter}
      activeVda={activeVda}
      onSelectVda={(ver) => emit({ kind: 'vda', vda: ver })}
    />
  );

  const fwCard = (
    <FwCard
      fw={s.fw}
      deadCount={s.deadCount}
      onSelectStatus={(st) => emit({
        kind: 'chart',
        key: `fw-${st}`,
        label: `FW: ${st === 'match' ? 'on baseline' : st === 'differs' ? 'wrong' : 'unknown'}`,
        predicate: (b) => !b.is_dead && (st === 'unknown' ? (b.fw_status !== 'match' && b.fw_status !== 'differs') : b.fw_status === st),
      })}
      onSelectComp={(comp) => emit({ kind: 'fwComp', fwComp: comp })}
    />
  );

  const speedCard = (
    <DiscreteBarCard
      title="Bot speed"
      subtitle="forward_top_speed across reachable bots"
      summary={s.speed}
      missingKeys={[speedCol]}
      deadCount={s.deadCount}
      onSelectValue={(val) => emit({
        kind: 'chart',
        key: `speed-${val}`,
        label: `Speed: ${val === NOT_REPORTED ? NOT_REPORTED : `${val} m/s`}`,
        predicate: (b) => !b.is_dead && (cleanFieldValue(b.raw_row?.[speedCol]) ?? NOT_REPORTED) === val,
      })}
    />
  );

  const diskRamCard = (
    <DiskRamCard
      diskRam={s.diskRam}
      deadCount={s.deadCount}
      onSelectDiskBucket={(bk) => emit({
        kind: 'chart',
        key: `disk-${bk}`,
        label: `Disk: ${bk === NOT_REPORTED ? NOT_REPORTED : `${bk}%`}`,
        predicate: (b) => !b.is_dead && pctBucket(parseDiskRootPct(b.raw_row?.['sys.disk_root'])) === bk,
      })}
      onSelectRamBucket={(bk) => emit({
        kind: 'chart',
        key: `ram-${bk}`,
        label: `RAM: ${bk === NOT_REPORTED ? NOT_REPORTED : `${bk}%`}`,
        predicate: (b) => !b.is_dead && pctBucket(numFieldValue(b.raw_row?.['sys.mem_used_pct'])) === bk,
      })}
    />
  );

  const plcCard = (
    <PlcDonutCard
      plc={s.plc}
      deadCount={s.deadCount}
      onSelectPlc={(key) => emit({
        kind: 'chart',
        key: `plc-${key}`,
        label: `PLC: ${key === 'other' ? NOT_REPORTED : key}`,
        predicate: (b) => {
          if (b.is_dead) return false;
          const v = (cleanFieldValue(b.raw_row?.plc_configured) || '').toLowerCase();
          if (key === 'yes') return v === 'yes';
          if (key === 'no') return v === 'no';
          return v !== 'yes' && v !== 'no';
        },
      })}
    />
  );

  const timeCard = (
    <TimeCard
      time={s.time}
      deadCount={s.deadCount}
      onSelectDrift={(bk) => emit({
        kind: 'chart',
        key: `drift-${bk}`,
        label: `Clock drift: ${bk}`,
        predicate: (b) => !b.is_dead && driftBucket(numFieldValue(b.raw_row?.time_drift_sec)) === bk,
      })}
      onSelectNtp={(key) => emit({
        kind: 'chart',
        key: `ntp-${key}`,
        label: `NTP: ${key}`,
        predicate: (b) => {
          if (b.is_dead) return false;
          const v = (cleanFieldValue(b.raw_row?.ntp_synced) || '').toLowerCase();
          if (key === 'yes') return v === 'yes';
          if (key === 'no') return v === 'no';
          return v !== 'yes' && v !== 'no';
        },
      })}
    />
  );

  const lidarCard = (
    <LidarCard
      lidarList={s.lidar}
      deadCount={s.deadCount}
      onSelectLidar={(sensorIdx, kind, majority) => emit({
        kind: 'chart',
        key: `lidar-${sensorIdx}-${kind}`,
        label: `lidar[${sensorIdx}]: ${kind}`,
        predicate: (b) => {
          if (b.is_dead) return false;
          const t = lidarTupleForBot(b, sensorIdx);
          if (kind === NOT_REPORTED) return t === null;
          if (kind === 'match') return t !== null && t === majority;
          return t !== null && t !== majority;
        },
      })}
    />
  );

  return (
    <section className="sec" aria-label={`${typeFilter} Fleet Summary`}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <h2 style={{ fontSize: 15 }}>{typeFilter} Fleet Summary</h2>
          <span className="v2-badge b-ok">{s.reachableCount} reachable</span>
          <span className={`v2-badge ${s.deadCount ? 'b-unk' : 'b-neu'}`}>Dead: {s.deadCount}</span>
          <span className="muted" style={{ fontSize: 12 }}>Dead bots are excluded from chart counts. Click any bar/slice to filter table below.</span>
        </div>
      </div>

      {typeFilter === 'HTM' ? (
        <div className="sum-cards-grid">
          {vdaCard}
          {fwCard}
          {lidarCard}
          <MapCard
            map={s.map}
            deadCount={s.deadCount}
            onSelectMapGroup={(grp) => emit({
              kind: 'chart',
              key: `map-${grp}`,
              label: `Map group: ${grp}`,
              predicate: (b) => !b.is_dead && (cleanFieldValue(b.raw_row?.map_group) ?? NOT_REPORTED) === grp,
            })}
            onSelectNotUsual={() => emit({
              kind: 'chart',
              key: 'map-not-usual',
              label: 'Map: not the usual',
              predicate: (b) => !b.is_dead && Boolean(b.map_unusual),
            })}
          />
          {speedCard}
          {diskRamCard}
          {plcCard}
          <DiscreteBarCard
            title="Obstacle error time"
            subtitle="obs_error_time distribution across reachable HTM bots"
            summary={s.obsError}
            missingKeys={[OBS_ERROR_KEY]}
            deadCount={s.deadCount}
            onSelectValue={(val) => emit({
              kind: 'chart',
              key: `obs-${val}`,
              label: `obs_error_time: ${val}`,
              predicate: (b) => !b.is_dead && (cleanFieldValue(b.raw_row?.[OBS_ERROR_KEY]) ?? NOT_REPORTED) === val,
            })}
          />
          {timeCard}
        </div>
      ) : (
        <div className="sum-cards-grid">
          {vdaCard}
          {fwCard}
          {speedCard}
          {timeCard}
          {diskRamCard}
          {plcCard}
          <DiscreteBarCard
            title="Camera to back pack distance"
            subtitle="camera_to_back_pack_distance across reachable VTM bots"
            summary={s.camDist}
            missingKeys={[CAM_DIST_KEY]}
            deadCount={s.deadCount}
            onSelectValue={(val) => emit({
              kind: 'chart',
              key: `camdist-${val}`,
              label: `camera_to_back_pack_distance: ${val}`,
              predicate: (b) => !b.is_dead && (cleanFieldValue(b.raw_row?.[CAM_DIST_KEY]) ?? NOT_REPORTED) === val,
            })}
          />
          <CameraRecheckCard
            camRecheck={s.camRecheck}
            deadCount={s.deadCount}
            onSelectRecheck={(sub, val) => emit({
              kind: 'chart',
              key: `recheck-${sub}-${val}`,
              label: `recheck ${sub}: ${val}`,
              predicate: (b) => {
                if (b.is_dead) return false;
                const k = sub === 'enable'
                  ? 'fw.system.nav.config.enable_camera_recheck'
                  : (sub === 'position' ? 'fw.system.nav.config.camera_recheck_position' : 'fw.system.nav.config.camera_recheck_threshold');
                return (cleanFieldValue(b.raw_row?.[k]) ?? NOT_REPORTED) === val;
              },
            })}
          />
          {lidarCard}
        </div>
      )}
    </section>
  );
}
