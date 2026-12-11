'use client';
import { useMemo } from 'react';
import {
  CAM_DIST_KEY,
  CAM_RECHECK_KEY,
  CAM_RECHECK_POS_KEY,
  CAM_RECHECK_THRESH_KEY,
  NOT_REPORTED,
  OBS_ERROR_KEY,
  buildTypeSummary,
  cleanFieldValue,
  lidarKeysFor,
  lidarTupleForBot,
  numFieldValue,
  parseDiskRootPct,
  pctBucket,
} from '@/lib/summary-metrics';
import { FW_VERSIONS_PREFIX, HTM_SPEED_COL, VTM_SPEED_COL } from '@/lib/constants';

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

function CardShell({ title, subtitle, badgeText, badgeTone = 'b-neu', onClick = null, selected = false, clickTitle = '', children }) {
  return (
    <article
      className={`v2-card sum-card-compact${onClick ? ' clickable' : ''}${selected ? ' selected' : ''}`}
      onClick={onClick || undefined}
      title={clickTitle || undefined}
      style={onClick ? { cursor: 'pointer' } : undefined}
    >
      <div className="v2-card-head sum-card-head">
        <div style={{ minWidth: 0 }}>
          <div className="v2-card-title" style={{ fontSize: 12.5 }}>{title}</div>
          <div className="muted sum-card-sub" title={subtitle}>{subtitle}</div>
        </div>
        {badgeText ? <span className={`v2-badge ${badgeTone}`} style={{ fontSize: 11, padding: '1px 6px' }}>{badgeText}</span> : null}
      </div>
      <div className="v2-chart-body sum-card-body">{children}</div>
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

function BarRows({ items, activeKey = null, isItemSelected = null, onClickItem }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {items.map((it) => {
        const k = it.key ?? it.value ?? it.group ?? it.label;
        const selected = isItemSelected ? isItemSelected(it) : (activeKey !== null && activeKey === k);
        return (
          <button
            key={k}
            type="button"
            className={`v2-bar-row sum-bar-row clickable${selected ? ' selected' : ''}`}
            onClick={() => onClickItem(it)}
            title={`Click to filter table: ${it.label || k} (${it.count})`}
          >
            <div className="v2-bar-label mono">{it.label || k}</div>
            <div className="v2-bar-track sum-bar-track">
              <div className={`v2-bar-fill ${toneFill(it.tone)}`} style={{ width: `${it.pct}%` }} />
            </div>
            <div className="v2-bar-val"><strong>{it.count}</strong></div>
          </button>
        );
      })}
    </div>
  );
}

function VdaVerticalCard({ vda, typeFilter, activeVda, onSelectVda }) {
  return (
    <CardShell
      title={`VDA versions (${typeFilter})`}
      subtitle="Bots per VDA (green = majority, red = different)"
      badgeText={`${vda.items.reduce((s, x) => s + x.count, 0)} bots`}
    >
      {vda.items.length === 0 ? (
        <div className="muted">No reachable {typeFilter} bots with VDA data.</div>
      ) : (
        <div className="vda-vchart sum-vda-compact">
          <div className="vda-yaxis" aria-hidden="true">
            <span>{vda.maxCount}</span>
            <span>{vda.midTick}</span>
            <span>0</span>
          </div>
          <div className="vda-plot-wrap">
            <div className="vda-plot sum-vda-plot">
              <div className="vda-grid-line" style={{ top: '16px' }} />
              <div className="vda-grid-line" style={{ top: 'calc(16px + (100% - 40px) / 2)' }} />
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

function FwCard({ fw, activeChartIds, onSelectStatus, onSelectComp }) {
  const badgeText = fw.wrong > 0 ? `${fw.wrong} wrong` : (fw.unknown > 0 ? `${fw.unknown} unk` : 'all match');
  const badgeTone = fw.wrong > 0 ? 'b-bad' : (fw.unknown > 0 ? 'b-warn' : 'b-ok');
  return (
    <CardShell
      title="Firmware (FW)"
      subtitle="Baseline match vs wrong vs unknown"
      badgeText={badgeText}
      badgeTone={badgeTone}
    >
      <div className="sum-stat-pills">
        <button type="button" className={`sum-mini-pill tone-ok${activeChartIds.has('fw-match') ? ' selected' : ''}`} onClick={() => onSelectStatus('match')}>
          <span>Match</span>
          <strong>{fw.match}</strong>
        </button>
        <button type="button" className={`sum-mini-pill tone-crit${activeChartIds.has('fw-differs') ? ' selected' : ''}`} onClick={() => onSelectStatus('differs')}>
          <span>Wrong</span>
          <strong>{fw.wrong}</strong>
        </button>
        <button type="button" className={`sum-mini-pill tone-warn${activeChartIds.has('fw-unknown') ? ' selected' : ''}`} onClick={() => onSelectStatus('unknown')}>
          <span>Unk</span>
          <strong>{fw.unknown}</strong>
        </button>
      </div>

      {fw.wrongComponents.length === 0 ? (
        <div style={{ fontSize: 11.5, color: 'var(--ok)', fontWeight: 600 }}>All checked FW components match.</div>
      ) : (
        <div style={{ maxHeight: 88, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
          {fw.wrongComponents.map((c) => (
            <button
              key={c.component}
              type="button"
              className={`v2-bar-row sum-bar-row clickable${activeChartIds.has(`fwComp-${c.component}`) ? ' selected' : ''}`}
              onClick={() => onSelectComp(c.component)}
              title={`Expected: ${c.expected} — click to filter table`}
            >
              <div className="v2-bar-label mono">{c.component}</div>
              <div className="v2-bar-track sum-bar-track"><div className="v2-bar-fill f-crit" style={{ width: `${c.pct}%` }} /></div>
              <div className="v2-bar-val"><strong>{c.count}</strong></div>
            </button>
          ))}
        </div>
      )}
    </CardShell>
  );
}

function LidarCard({ lidarList, activeChartIds, onSelectLidar }) {
  const allMissing = lidarList.every((s) => s.missingAll);
  const diffTotal = lidarList.reduce((sum, s) => sum + (s.diff || 0), 0);
  return (
    <CardShell
      title={lidarList.length > 1 ? 'Lidar (lidar[0] & lidar[1])' : 'Lidar (lidar[0])'}
      subtitle="6-axis sensor_pos vs most common"
      badgeText={allMissing ? 'No data' : (diffTotal ? `${diffTotal} diff` : 'all match')}
      badgeTone={allMissing ? 'b-unk' : (diffTotal ? 'b-bad' : 'b-ok')}
    >
      {allMissing ? (
        <MissingDataNotice keys={lidarList[0]?.missingKeys} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {lidarList.map((s) => (
            <div key={s.index} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {lidarList.length > 1 ? <div className="mono muted" style={{ fontSize: 10.5, fontWeight: 700 }}>lidar[{s.index}]</div> : null}
              {s.missingAll ? (
                <MissingDataNotice keys={s.missingKeys} />
              ) : (
                <BarRows
                  items={s.items}
                  isItemSelected={(it) => activeChartIds.has(`lidar-${s.index}-${it.key}`)}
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

function MapCard({ map, activeChartIds, onSelectMapGroup, onSelectNotUsual }) {
  return (
    <CardShell
      title="Bot Map"
      subtitle="Map group & MD5 mismatches vs usual"
      badgeText={map.missingAll ? 'No data' : (map.notUsual ? `${map.notUsual} not usual` : 'all usual')}
      badgeTone={map.missingAll ? 'b-unk' : (map.notUsual ? 'b-bad' : 'b-ok')}
    >
      {map.missingAll ? (
        <MissingDataNotice keys={['map_group', 'map_md5', 'map_status']} />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`sum-mini-pill ${map.notUsual ? 'tone-crit' : 'tone-ok'}${activeChartIds.has('map-not-usual') ? ' selected' : ''}`}
              onClick={onSelectNotUsual}
              title="Click to filter bots whose map is not the usual MD5"
            >
              <span>Not usual</span>
              <strong>{map.notUsual}</strong>
            </button>
          </div>
          <BarRows
            items={map.items.map((x) => ({ ...x, key: x.group, label: x.group }))}
            isItemSelected={(it) => activeChartIds.has(`map-${it.group}`)}
            onClickItem={(it) => onSelectMapGroup(it.group)}
          />
        </>
      )}
    </CardShell>
  );
}

function DiscreteBarCard({ title, subtitle, summary, missingKeys, keyPrefix, activeChartIds, onSelectValue }) {
  const diffCount = summary.missingAll ? 0 : summary.items.filter((x) => x.tone === 'crit').reduce((s, x) => s + x.count, 0);
  const nrCount = summary.missingAll ? 0 : summary.items.filter((x) => x.value === NOT_REPORTED).reduce((s, x) => s + x.count, 0);
  const badgeText = summary.missingAll ? 'No data' : (diffCount ? `${diffCount} differ` : (nrCount ? `${nrCount} not rep` : 'all match'));
  const badgeTone = summary.missingAll ? 'b-unk' : (diffCount ? 'b-bad' : (nrCount ? 'b-warn' : 'b-ok'));

  return (
    <CardShell title={title} subtitle={subtitle} badgeText={badgeText} badgeTone={badgeTone}>
      {summary.missingAll ? (
        <MissingDataNotice keys={missingKeys} />
      ) : (
        <div style={{ maxHeight: 112, overflowY: 'auto' }}>
          <BarRows
            items={summary.items}
            isItemSelected={(it) => activeChartIds.has(`${keyPrefix}-${it.value}`)}
            onClickItem={(it) => onSelectValue(it.value)}
          />
        </div>
      )}
    </CardShell>
  );
}

function DiskRamCard({ diskRam, activeChartIds, onSelectDiskBucket, onSelectRamBucket }) {
  const highTotal = diskRam.diskHigh + diskRam.ramHigh;
  return (
    <CardShell
      title="Bot Disk & RAM"
      subtitle="sys.disk_root & mem_used_pct (>85% red)"
      badgeText={highTotal ? `${highTotal} >85%` : 'all ≤85%'}
      badgeTone={highTotal ? 'b-bad' : 'b-ok'}
    >
      <div className="sum-two-hist">
        <div>
          <div className="muted" style={{ fontSize: 10.5, fontWeight: 700, marginBottom: 4 }}>
            Disk {diskRam.diskHigh > 0 ? <span className="v2-badge b-bad" style={{ padding: '0 4px', fontSize: 10 }}>{diskRam.diskHigh} &gt;85%</span> : null}
          </div>
          {diskRam.missingDisk ? (
            <MissingDataNotice keys={['sys.disk_root']} />
          ) : (
            <BarRows
              items={diskRam.disk}
              isItemSelected={(it) => activeChartIds.has(`disk-${it.key}`)}
              onClickItem={(it) => onSelectDiskBucket(it.key)}
            />
          )}
        </div>
        <div>
          <div className="muted" style={{ fontSize: 10.5, fontWeight: 700, marginBottom: 4 }}>
            RAM {diskRam.ramHigh > 0 ? <span className="v2-badge b-bad" style={{ padding: '0 4px', fontSize: 10 }}>{diskRam.ramHigh} &gt;85%</span> : null}
          </div>
          {diskRam.missingRam ? (
            <MissingDataNotice keys={['sys.mem_used_pct']} />
          ) : (
            <BarRows
              items={diskRam.ram}
              isItemSelected={(it) => activeChartIds.has(`ram-${it.key}`)}
              onClickItem={(it) => onSelectRamBucket(it.key)}
            />
          )}
        </div>
      </div>
    </CardShell>
  );
}

function PlcDonutCard({ plc, activeChartIds, onSelectPlc }) {
  const total = Math.max(1, plc.total);
  const segs = [
    { key: 'yes', label: 'Yes', count: plc.yes, color: 'var(--ok)' },
    { key: 'no', label: 'No', count: plc.no, color: 'var(--crit)' },
    ...(plc.other > 0 ? [{ key: 'other', label: NOT_REPORTED, count: plc.other, color: 'var(--warn)' }] : []),
  ];
  const radius = 30;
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
      subtitle="plc_configured split (yes / no / other)"
      badgeText={plc.missingAll ? 'No data' : `${yesPct}% yes`}
      badgeTone={plc.missingAll ? 'b-unk' : (plc.no > 0 ? 'b-bad' : 'b-ok')}
    >
      {plc.missingAll ? (
        <MissingDataNotice keys={['plc_configured']} />
      ) : (
        <div className="sum-donut-wrap" style={{ padding: 0, gap: 10 }}>
          <svg width="82" height="82" viewBox="0 0 82 82" role="img" aria-label={`PLC configured: ${yesPct}% yes`}>
            <circle cx="41" cy="41" r={radius} fill="none" stroke="var(--surface-2)" strokeWidth="11" />
            <g transform="rotate(-90 41 41)">
              {arcs.map((a) => (
                <circle
                  key={a.key}
                  cx="41"
                  cy="41"
                  r={radius}
                  fill="none"
                  stroke={a.color}
                  strokeWidth="11"
                  strokeDasharray={`${a.len} ${circ}`}
                  strokeDashoffset={-a.offset}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelectPlc(a.key)}
                />
              ))}
            </g>
            <text x="41" y="39" textAnchor="middle" fill="var(--fg)" fontSize="14" fontWeight="700">{yesPct}%</text>
            <text x="41" y="51" textAnchor="middle" fill="var(--muted)" fontSize="9.5">yes</text>
          </svg>
          <div className="sum-donut-legend" style={{ minWidth: 110, gap: 4 }}>
            {segs.map((s) => (
              <button
                key={s.key}
                type="button"
                className={`sum-legend-item${activeChartIds.has(`plc-${s.key}`) ? ' selected' : ''}`}
                style={{ padding: '3px 7px', fontSize: 11.5 }}
                onClick={() => onSelectPlc(s.key)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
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

function TimeCard({ time, activeChartIds, onSelectStatus }) {
  const total = Math.max(1, time.total || 0);
  const segs = [
    { key: 'correct', label: 'Correct', count: time.correct || 0, color: 'var(--ok)' },
    { key: 'wrong', label: 'Wrong', count: time.wrong || 0, color: 'var(--crit)' },
    { key: 'not_reported', label: 'Not reported', count: time.notReported || 0, color: 'var(--warn)' },
  ];
  const radius = 25;
  const circ = 2 * Math.PI * radius;
  let offset = 0;
  const arcs = segs.filter((s) => s.count > 0).map((s) => {
    const len = (s.count / total) * circ;
    const arc = { ...s, len, offset };
    offset += len;
    return arc;
  });
  const correctPct = time.total ? Math.round((time.correct / time.total) * 100) : 0;
  const badgeText = time.missingAll
    ? 'No data'
    : (time.wrong > 0 ? `${time.wrong} wrong` : (time.notReported > 0 ? `${time.notReported} not rep` : 'all correct'));
  const badgeTone = time.missingAll
    ? 'b-unk'
    : (time.wrong > 0 ? 'b-bad' : (time.notReported > 0 ? 'b-warn' : 'b-ok'));
  const fmtDrift = (d) => (d === null || d === undefined ? '—' : `${d > 0 ? `+${d}` : d} s`);

  return (
    <CardShell
      title="Time of bot"
      subtitle={`NTP yes & |drift| ≤ ${time.toleranceSec}s (click card for Wrong bots)`}
      badgeText={badgeText}
      badgeTone={badgeTone}
      selected={activeChartIds.has('time-wrong')}
      clickTitle="Click card to filter Wrong time bots in table"
      onClick={!time.missingAll ? (e) => {
        if (e.target.closest('button')) return;
        onSelectStatus('wrong');
      } : null}
    >
      {time.missingAll ? (
        <MissingDataNotice keys={time.missingKeys} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="sum-donut-wrap" style={{ padding: 0, gap: 10 }}>
            <svg width="70" height="70" viewBox="0 0 70 70" role="img" aria-label={`Time of bot: ${correctPct}% correct`}>
              <circle cx="35" cy="35" r={radius} fill="none" stroke="var(--surface-2)" strokeWidth="10" />
              <g transform="rotate(-90 35 35)">
                {arcs.map((a) => (
                  <circle
                    key={a.key}
                    cx="35"
                    cy="35"
                    r={radius}
                    fill="none"
                    stroke={a.color}
                    strokeWidth="10"
                    strokeDasharray={`${a.len} ${circ}`}
                    strokeDashoffset={-a.offset}
                    style={{ cursor: 'pointer' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectStatus(a.key);
                    }}
                  />
                ))}
              </g>
              <text x="35" y="34" textAnchor="middle" fill="var(--fg)" fontSize="13" fontWeight="700">{correctPct}%</text>
              <text x="35" y="45" textAnchor="middle" fill="var(--muted)" fontSize="8.5">ok</text>
            </svg>
            <div className="sum-donut-legend" style={{ minWidth: 110, gap: 3 }}>
              {segs.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={`sum-legend-item${activeChartIds.has(`time-${s.key}`) ? ' selected' : ''}`}
                  style={{ padding: '2px 7px', fontSize: 11.5 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectStatus(s.key);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span className="sum-legend-dot" style={{ background: s.color }} />
                    <span>{s.label}</span>
                  </span>
                  <strong className="mono">{s.count}</strong>
                </button>
              ))}
            </div>
          </div>

          {time.wrongBots.length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--ok)', fontWeight: 600 }}>
              No wrong-time bots (within ±{time.toleranceSec}s{time.requireNtp ? ' & NTP yes' : ''}).
            </div>
          ) : (
            <div style={{ maxHeight: 78, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
              {time.wrongBots.map((wb) => (
                <button
                  key={wb.id}
                  type="button"
                  className={`v2-bar-row sum-bar-row clickable${activeChartIds.has('time-wrong') ? ' selected' : ''}`}
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, padding: '2px 6px' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectStatus('wrong');
                  }}
                  title={`Bot ${wb.id}: drift ${fmtDrift(wb.drift)}, NTP ${wb.ntp} — click to filter Wrong bots`}
                >
                  <span className="mono bold" style={{ fontSize: 11.5 }}>Bot {wb.id}</span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--crit)' }}>{fmtDrift(wb.drift)}</span>
                  <span className="mono muted" style={{ fontSize: 11 }}>NTP: {wb.ntp}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </CardShell>
  );
}

function CameraRecheckCard({ camRecheck, activeChartIds, onSelectRecheck }) {
  const exp = camRecheck.expected || { enable: '0', position: '700', threshold: '25' };
  const enDiff = camRecheck.missingAll ? 0 : (camRecheck.enabled?.diffCount || 0);
  const posDiff = camRecheck.missingAll ? 0 : (camRecheck.position?.diffCount || 0);
  const threshDiff = camRecheck.missingAll ? 0 : (camRecheck.threshold?.diffCount || 0);
  const totalDiff = enDiff + posDiff + threshDiff;
  const totalNr = camRecheck.missingAll
    ? 0
    : Math.max(camRecheck.enabled?.nrCount || 0, camRecheck.position?.nrCount || 0, camRecheck.threshold?.nrCount || 0);
  const badgeText = camRecheck.missingAll
    ? 'No data'
    : (totalDiff > 0 ? `${totalDiff} differ` : (totalNr > 0 ? `${totalNr} not rep` : 'all match'));
  const badgeTone = camRecheck.missingAll
    ? 'b-unk'
    : (totalDiff > 0 ? 'b-bad' : (totalNr > 0 ? 'b-warn' : 'b-ok'));

  return (
    <CardShell
      title="Camera recheck"
      subtitle={`enable (${exp.enable}), position (${exp.position}), threshold (${exp.threshold})`}
      badgeText={badgeText}
      badgeTone={badgeTone}
    >
      {camRecheck.missingAll ? (
        <MissingDataNotice keys={camRecheck.missingKeys} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div>
            <div className="muted" style={{ fontSize: 10.5, fontWeight: 700, marginBottom: 2 }}>
              enable_camera_recheck (exp {exp.enable})
            </div>
            <BarRows
              items={camRecheck.enabled.items}
              isItemSelected={(it) => activeChartIds.has(`recheck-enable-${it.value}`)}
              onClickItem={(it) => onSelectRecheck('enable', it.value)}
            />
          </div>
          <div className="sum-two-hist">
            <div>
              <div className="muted" style={{ fontSize: 10.5, fontWeight: 700, marginBottom: 2, display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                <span>position ({exp.position})</span>
                <span className={`v2-badge ${posDiff ? 'b-bad' : 'b-ok'}`} style={{ padding: '0 4px', fontSize: 9.5 }}>{posDiff} diff</span>
              </div>
              {camRecheck.position.missingAll ? (
                <MissingDataNotice keys={[CAM_RECHECK_POS_KEY]} />
              ) : (
                <BarRows
                  items={camRecheck.position.items}
                  isItemSelected={(it) => activeChartIds.has(`recheck-position-${it.value}`)}
                  onClickItem={(it) => onSelectRecheck('position', it.value)}
                />
              )}
            </div>
            <div>
              <div className="muted" style={{ fontSize: 10.5, fontWeight: 700, marginBottom: 2, display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                <span>threshold ({exp.threshold})</span>
                <span className={`v2-badge ${threshDiff ? 'b-bad' : 'b-ok'}`} style={{ padding: '0 4px', fontSize: 9.5 }}>{threshDiff} diff</span>
              </div>
              {camRecheck.threshold.missingAll ? (
                <MissingDataNotice keys={[CAM_RECHECK_THRESH_KEY]} />
              ) : (
                <BarRows
                  items={camRecheck.threshold.items}
                  isItemSelected={(it) => activeChartIds.has(`recheck-threshold-${it.value}`)}
                  onClickItem={(it) => onSelectRecheck('threshold', it.value)}
                />
              )}
            </div>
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
  summary = null,
  activeVda,
  activeChartIds = new Set(),
  showDeadBots = true,
  onRevealDeadBots = null,
  onSelectTableFilter,
}) {
  const computed = useMemo(
    () => summary || buildTypeSummary(typeFilter, fleetBots, vdaDistRows, expectedByType),
    [summary, typeFilter, fleetBots, vdaDistRows, expectedByType]
  );
  const s = computed;

  const speedCol = typeFilter === 'HTM' ? HTM_SPEED_COL : VTM_SPEED_COL;
  const lidarSpotlightCols = useMemo(
    () => (typeFilter === 'VTM' ? [...lidarKeysFor(0), ...lidarKeysFor(1)] : lidarKeysFor(0)),
    [typeFilter]
  );

  const emit = (patch) => onSelectTableFilter(patch);

  const vdaCard = (
    <VdaVerticalCard
      vda={s.vda}
      typeFilter={typeFilter}
      activeVda={activeVda}
      onSelectVda={(ver) => emit({
        kind: 'vda',
        group: 'vda',
        key: `vda-${ver}`,
        vda: ver,
        filterText: `VDA = ${ver}`,
        spotlightCols: ['vda_version'],
      })}
    />
  );

  const fwCard = (
    <FwCard
      fw={s.fw}
      activeChartIds={activeChartIds}
      onSelectStatus={(st) => emit({
        kind: 'chart',
        group: 'fw',
        key: `fw-${st}`,
        filterText: `FW = ${st === 'match' ? 'on baseline' : st === 'differs' ? 'wrong' : 'unknown'}`,
        spotlightCols: ['fw_differs'],
        predicate: (b) => !b.is_dead && (st === 'unknown' ? (b.fw_status !== 'match' && b.fw_status !== 'differs') : b.fw_status === st),
      })}
      onSelectComp={(comp) => emit({
        kind: 'fwComp',
        group: 'fwComp',
        key: `fwComp-${comp}`,
        fwComp: comp,
        filterText: `FW comp = ${comp}`,
        spotlightCols: [`${FW_VERSIONS_PREFIX}${comp}`, 'fw_differs'],
      })}
    />
  );

  const speedCard = (
    <DiscreteBarCard
      title="Bot speed"
      subtitle="forward_top_speed across reachable bots"
      summary={s.speed}
      missingKeys={[speedCol]}
      keyPrefix="speed"
      activeChartIds={activeChartIds}
      onSelectValue={(val) => emit({
        kind: 'chart',
        group: 'speed',
        key: `speed-${val}`,
        filterText: `Speed = ${val === NOT_REPORTED ? NOT_REPORTED : `${val} m/s`}`,
        spotlightCols: ['forward_top_speed'],
        predicate: (b) => !b.is_dead && (cleanFieldValue(b.raw_row?.[speedCol]) ?? NOT_REPORTED) === val,
      })}
    />
  );

  const diskRamCard = (
    <DiskRamCard
      diskRam={s.diskRam}
      activeChartIds={activeChartIds}
      onSelectDiskBucket={(bk) => emit({
        kind: 'chart',
        group: 'disk',
        key: `disk-${bk}`,
        filterText: `Disk = ${bk === NOT_REPORTED ? NOT_REPORTED : `${bk}%`}`,
        spotlightCols: ['disk_use', 'ram_use'],
        predicate: (b) => !b.is_dead && pctBucket(parseDiskRootPct(b.raw_row?.['sys.disk_root'])) === bk,
      })}
      onSelectRamBucket={(bk) => emit({
        kind: 'chart',
        group: 'ram',
        key: `ram-${bk}`,
        filterText: `RAM = ${bk === NOT_REPORTED ? NOT_REPORTED : `${bk}%`}`,
        spotlightCols: ['disk_use', 'ram_use'],
        predicate: (b) => !b.is_dead && pctBucket(numFieldValue(b.raw_row?.['sys.mem_used_pct'])) === bk,
      })}
    />
  );

  const plcCard = (
    <PlcDonutCard
      plc={s.plc}
      activeChartIds={activeChartIds}
      onSelectPlc={(key) => emit({
        kind: 'chart',
        group: 'plc',
        key: `plc-${key}`,
        filterText: `PLC = ${key === 'other' ? NOT_REPORTED : key}`,
        spotlightCols: ['plc_status'],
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
      activeChartIds={activeChartIds}
      onSelectStatus={(statusKey) => emit({
        kind: 'chart',
        group: 'time',
        key: `time-${statusKey}`,
        filterText: `Time = ${statusKey === 'not_reported' ? 'Not reported' : (statusKey === 'wrong' ? 'Wrong' : 'Correct')}`,
        spotlightCols: ['bot_time_local', 'time_drift_sec', 'ntp_synced'],
        predicate: (b) => !b.is_dead && b.time_status === statusKey,
      })}
    />
  );

  const lidarCard = (
    <LidarCard
      lidarList={s.lidar}
      activeChartIds={activeChartIds}
      onSelectLidar={(sensorIdx, kind, majority) => emit({
        kind: 'chart',
        group: 'lidar',
        key: `lidar-${sensorIdx}-${kind}`,
        filterText: `lidar[${sensorIdx}] = ${kind}`,
        spotlightCols: lidarSpotlightCols,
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
          <span className="v2-badge b-ok">{s.reachableCount} / {s.totalCount} reachable</span>
          {showDeadBots ? (
            <button
              type="button"
              className={`sum-mini-pill${activeChartIds.has('dead-only') ? ' selected' : ''}`}
              disabled={s.deadCount === 0}
              onClick={() => emit({
                kind: 'chart',
                group: 'dead',
                key: 'dead-only',
                filterText: 'Dead bots only',
                spotlightCols: ['ip', 'vda_version'],
                includesDead: true,
                predicate: (b) => Boolean(b.is_dead),
              })}
              title={s.deadCount ? 'Click to filter dead bots in table' : 'No dead bots'}
            >
              <span>Dead</span>
              <strong>{s.deadCount}</strong>
            </button>
          ) : (
            s.deadCount > 0 ? (
              <button
                type="button"
                className="v2-badge b-unk"
                style={{ cursor: 'pointer' }}
                onClick={onRevealDeadBots || undefined}
                title="Click to turn Show dead bots back on"
              >
                {s.deadCount} dead bot{s.deadCount === 1 ? '' : 's'} hidden
              </button>
            ) : null
          )}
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
            activeChartIds={activeChartIds}
            onSelectMapGroup={(grp) => emit({
              kind: 'chart',
              group: 'map',
              key: `map-${grp}`,
              filterText: `Map = ${grp}`,
              spotlightCols: ['map_group', 'map_modified'],
              predicate: (b) => !b.is_dead && (cleanFieldValue(b.raw_row?.map_group) ?? NOT_REPORTED) === grp,
            })}
            onSelectNotUsual={() => emit({
              kind: 'chart',
              group: 'map',
              key: 'map-not-usual',
              filterText: 'Map = not usual',
              spotlightCols: ['map_group', 'map_modified'],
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
            keyPrefix="obs"
            activeChartIds={activeChartIds}
            onSelectValue={(val) => emit({
              kind: 'chart',
              group: 'obs',
              key: `obs-${val}`,
              filterText: `obs_error_time = ${val}`,
              spotlightCols: [OBS_ERROR_KEY],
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
            keyPrefix="camdist"
            activeChartIds={activeChartIds}
            onSelectValue={(val) => emit({
              kind: 'chart',
              group: 'camdist',
              key: `camdist-${val}`,
              filterText: `camera_to_back_pack_distance = ${val}`,
              spotlightCols: [CAM_DIST_KEY],
              predicate: (b) => !b.is_dead && (cleanFieldValue(b.raw_row?.[CAM_DIST_KEY]) ?? NOT_REPORTED) === val,
            })}
          />
          <CameraRecheckCard
            camRecheck={s.camRecheck}
            activeChartIds={activeChartIds}
            onSelectRecheck={(sub, val) => emit({
              kind: 'chart',
              group: `recheck-${sub}`,
              key: `recheck-${sub}-${val}`,
              filterText: `recheck ${sub} = ${val}`,
              spotlightCols: [CAM_RECHECK_KEY, CAM_RECHECK_POS_KEY, CAM_RECHECK_THRESH_KEY],
              predicate: (b) => {
                if (b.is_dead) return false;
                const k = sub === 'enable'
                  ? CAM_RECHECK_KEY
                  : (sub === 'position' ? CAM_RECHECK_POS_KEY : CAM_RECHECK_THRESH_KEY);
                const raw = cleanFieldValue(b.raw_row?.[k]);
                const norm = raw === null ? NOT_REPORTED : (Number.isFinite(Number(raw)) ? String(Number(raw)) : raw);
                return norm === val;
              },
            })}
          />
          {lidarCard}
        </div>
      )}
    </section>
  );
}
