'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { buildFwBaselineContext, isColumnApplicableToType } from '@/lib/column-meta';
import {
  buildAlertCard,
  buildBotHistoryView,
  buildConfigDistributions,
  buildFwFleetDistributions,
  displayVal,
  extractLidarData,
  extractMapAndPlc,
  formatCollectedAgo,
  getBotStatusInfo,
  getFwStats,
  isMissingVal,
  parseSystemHealth,
} from '@/lib/bot-detail';
import { fmtDate } from '@/lib/useApi';

function ToneBadge({ tone, icon, children, title }) {
  const cls = tone === 'ok' ? 'b-ok' : (tone === 'warn' ? 'b-warn' : (tone === 'bad' ? 'b-bad' : 'b-unk'));
  return (
    <span className={`v2-badge ${cls}`} title={title || undefined}>
      {icon ? <span aria-hidden="true">{icon}</span> : null}
      {children}
    </span>
  );
}

function SectionCard({ id, title, takeaway, badgeNode, defaultOpen = true, children }) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = `bd-sec-${id}`;
  return (
    <section className="bd-card" aria-labelledby={`bd-title-${id}`}>
      <div className="bd-card-head">
        <div className="bd-card-head-main">
          <div className="bd-card-title-row">
            <h3 id={`bd-title-${id}`} className="bd-card-title">{title}</h3>
            {badgeNode}
          </div>
          {takeaway ? <p className="bd-takeaway">{takeaway}</p> : null}
        </div>
        <button
          type="button"
          className="small bd-collapse-btn"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Collapse' : 'Expand'}
        </button>
      </div>
      {open ? (
        <div id={bodyId} className="bd-card-body">
          {children}
        </div>
      ) : null}
    </section>
  );
}

function FwDonutChart({ match, mismatch, notInstalled, total }) {
  const [hoverSeg, setHoverSeg] = useState(null);
  const size = 124;
  const stroke = 16;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;

  const segments = [
    { key: 'match', label: 'Match', count: match, color: 'var(--ok)', cls: 'ok' },
    { key: 'mismatch', label: 'Mismatch', count: mismatch, color: 'var(--crit)', cls: 'bad' },
    { key: 'missing', label: 'Not installed', count: notInstalled, color: 'var(--unk)', cls: 'unk' },
  ];

  let offsetAcc = 0;
  const arcs = total > 0
    ? segments.filter((s) => s.count > 0).map((s) => {
        const len = (s.count / total) * circ;
        const arc = { ...s, len, offset: -offsetAcc, pct: Math.round((s.count / total) * 100) };
        offsetAcc += len;
        return arc;
      })
    : [];

  return (
    <div className="bd-donut-wrap">
      <div className="bd-donut-svg-box">
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={`Firmware match ${match} of ${total}`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--surface-2)"
            strokeWidth={stroke}
          />
          <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
            {arcs.map((a) => (
              <circle
                key={a.key}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={a.color}
                strokeWidth={hoverSeg?.key === a.key ? stroke + 2 : stroke}
                strokeDasharray={`${a.len} ${circ - a.len}`}
                strokeDashoffset={a.offset}
                style={{ cursor: 'pointer', transition: 'stroke-width 0.12s' }}
                tabIndex={0}
                onMouseEnter={() => setHoverSeg(a)}
                onMouseLeave={() => setHoverSeg(null)}
                onFocus={() => setHoverSeg(a)}
                onBlur={() => setHoverSeg(null)}
                onClick={() => setHoverSeg((prev) => (prev?.key === a.key ? null : a))}
              >
                <title>{`${a.label}: ${a.count} of ${total} (${a.pct}%)`}</title>
              </circle>
            ))}
          </g>
          <text x="50%" y="48%" textAnchor="middle" dominantBaseline="central" className="bd-donut-center-num">
            {total > 0 ? `${match}/${total}` : 'missing'}
          </text>
          <text x="50%" y="67%" textAnchor="middle" dominantBaseline="central" className="bd-donut-center-sub">
            match
          </text>
        </svg>
      </div>
      <div className="bd-donut-legend">
        {segments.map((s) => {
          const pct = total > 0 ? Math.round((s.count / total) * 100) : 0;
          const active = hoverSeg?.key === s.key;
          return (
            <button
              key={s.key}
              type="button"
              className={`bd-legend-row${active ? ' active' : ''}`}
              onMouseEnter={() => setHoverSeg({ ...s, pct })}
              onMouseLeave={() => setHoverSeg(null)}
              onClick={() => setHoverSeg((prev) => (prev?.key === s.key ? null : { ...s, pct }))}
              title={`${s.label}: ${s.count} of ${total} (${pct}%)`}
            >
              <span className="bd-dot" style={{ background: s.color }} aria-hidden="true" />
              <span className="bd-legend-label">{s.label}</span>
              <span className="mono bd-legend-val">{s.count} ({pct}%)</span>
            </button>
          );
        })}
        {hoverSeg ? (
          <div className="bd-tooltip-readout" role="status">
            <strong>{hoverSeg.label}:</strong> <span className="mono">{hoverSeg.count}/{total} ({hoverSeg.pct}%)</span>
          </div>
        ) : (
          <div className="bd-tooltip-hint">Hover or tap a slice for exact counts</div>
        )}
      </div>
    </div>
  );
}

const OTHER_PALETTE = ['var(--info)', 'var(--accent)', 'var(--soft)', 'var(--unk)'];

function FleetStackedBar({ dist, botType, label }) {
  const [tip, setTip] = useState(null);
  if (!dist || !dist.segments || dist.segments.length === 0) {
    return <div className="muted" style={{ fontSize: 12 }}>No fleet data for {botType}.</div>;
  }

  let otherIdx = 0;
  const colored = dist.segments.map((seg) => {
    let color;
    if (seg.isBaseline) color = 'var(--ok)';
    else if (seg.isThisBot) color = 'var(--crit)';
    else {
      color = OTHER_PALETTE[otherIdx % OTHER_PALETTE.length];
      otherIdx++;
    }
    return { ...seg, color };
  });

  return (
    <div className="bd-stacked-wrap">
      <div className="bd-stacked-meta">
        <span>{label || `${botType} fleet (${dist.totalReadable} bots)`}:</span>
        <span className="mono">
          <strong>{dist.thisCount}/{dist.totalReadable}</strong> have this bot&apos;s version
        </span>
      </div>
      <div className="bd-stacked-track" role="group" aria-label={`${dist.component} fleet version distribution`}>
        {colored.map((seg) => {
          const text = `${seg.version}: ${seg.count}/${dist.totalReadable} ${botType} bots (${Math.round(seg.pct)}%)${seg.isThisBot ? ' — This bot' : ''}${seg.isBaseline ? ' — Baseline' : ''}`;
          return (
            <button
              key={seg.version}
              type="button"
              className={`bd-stacked-seg${seg.isThisBot ? ' is-bot' : ''}`}
              style={{ width: `${Math.max(seg.pct, 2)}%`, background: seg.color }}
              title={text}
              aria-label={text}
              onMouseEnter={() => setTip(text)}
              onMouseLeave={() => setTip(null)}
              onFocus={() => setTip(text)}
              onBlur={() => setTip(null)}
              onClick={() => setTip((prev) => (prev === text ? null : text))}
            />
          );
        })}
      </div>
      <div className="bd-stacked-legend">
        {colored.slice(0, 5).map((seg) => (
          <span key={seg.version} className={`bd-stacked-chip${seg.isThisBot ? ' is-bot' : ''}`}>
            <span className="bd-dot" style={{ background: seg.color }} aria-hidden="true" />
            <span className="mono bd-wrap-any">{seg.version}</span>
            <strong className="mono">{seg.count}</strong>
            {seg.isThisBot ? <span className="bd-mini-tag">this bot</span> : null}
            {seg.isBaseline ? <span className="bd-mini-tag ok">baseline</span> : null}
          </span>
        ))}
        {colored.length > 5 ? <span className="muted" style={{ fontSize: 11 }}>+{colored.length - 5} more</span> : null}
      </div>
      {tip ? <div className="bd-tooltip-readout mono">{tip}</div> : null}
    </div>
  );
}

function OverallFwFleetBar({ segments, totalBots, botType }) {
  const [tip, setTip] = useState(null);
  if (!totalBots) return null;
  const colorMap = { ok: 'var(--ok)', bad: 'var(--crit)', warn: 'var(--warn)' };
  return (
    <div className="bd-stacked-wrap" style={{ marginTop: 10 }}>
      <div className="bd-stacked-meta">
        <span>Reachable {botType} fleet firmware status ({totalBots} bots):</span>
      </div>
      <div className="bd-stacked-track">
        {segments.map((s) => {
          const text = `${s.label}: ${s.count}/${totalBots} ${botType} bots (${Math.round(s.pct)}%)${s.isThisBot ? ' — includes this bot' : ''}`;
          return (
            <button
              key={s.key}
              type="button"
              className={`bd-stacked-seg${s.isThisBot ? ' is-bot' : ''}`}
              style={{ width: `${Math.max(s.pct, 2)}%`, background: colorMap[s.tone] || 'var(--unk)' }}
              title={text}
              aria-label={text}
              onMouseEnter={() => setTip(text)}
              onMouseLeave={() => setTip(null)}
              onClick={() => setTip((prev) => (prev === text ? null : text))}
            />
          );
        })}
      </div>
      <div className="bd-stacked-legend">
        {segments.map((s) => (
          <span key={s.key} className={`bd-stacked-chip${s.isThisBot ? ' is-bot' : ''}`}>
            <span className="bd-dot" style={{ background: colorMap[s.tone] || 'var(--unk)' }} aria-hidden="true" />
            <span>{s.label}</span>
            <strong className="mono">{s.count}</strong>
            {s.isThisBot ? <span className="bd-mini-tag">this bot</span> : null}
          </span>
        ))}
      </div>
      {tip ? <div className="bd-tooltip-readout">{tip}</div> : null}
    </div>
  );
}

function ConfigDistChart({ metric, botType }) {
  const [tip, setTip] = useState(null);
  const badgeTone = metric.status === 'ok'
    ? 'ok'
    : (metric.status === 'bad' ? 'bad' : (metric.status === 'differs' || metric.status === 'not_reported' ? 'warn' : 'unk'));
  const badgeIcon = metric.status === 'ok'
    ? '✓'
    : (metric.status === 'bad' ? '✕' : (metric.status === 'differs' ? '⚠' : (metric.status === 'not_reported' ? '?' : '—')));
  const badgeText = metric.status === 'ok'
    ? (metric.expectedValue !== null && metric.expectedValue !== undefined
      ? `Matches (${metric.expectedValue})`
      : 'Matches mode')
    : (metric.status === 'bad'
      ? `Differs (exp: ${metric.expectedValue})`
      : (metric.status === 'differs'
        ? `Differs (mode: ${metric.modeValue})`
        : (metric.status === 'not_reported' ? 'not reported' : 'missing')));

  const dotColorForStatus = (st) => {
    if (st === 'ok') return 'var(--ok)';
    if (st === 'bad') return 'var(--crit)';
    if (st === 'differs' || st === 'not_reported') return 'var(--warn)';
    return 'var(--unk)';
  };

  return (
    <div className={`bd-dist-card${metric.status === 'differs' || metric.status === 'bad' ? ' is-diff' : ''}`}>
      <div className="bd-dist-head">
        <span className="bd-dist-label mono">{metric.label}</span>
        <ToneBadge tone={badgeTone} icon={badgeIcon}>{badgeText}</ToneBadge>
      </div>
      <div className="bd-dist-bars">
        {metric.bars.map((b) => {
          const botColor = dotColorForStatus(metric.status);
          const dotColor = b.isThisBot ? botColor : null;
          const fillColor = b.isThisBot
            ? botColor
            : (b.isMode ? 'var(--accent)' : 'var(--soft)');
          const tipText = `${metric.label} = ${b.value}: ${b.count}/${metric.totalPeers} ${botType} bots (${Math.round(b.pctOfFleet)}%)${b.isThisBot ? ' — This bot' : ''}`;

          return (
            <button
              key={b.value}
              type="button"
              className={`bd-dist-row${b.isThisBot ? ' is-bot' : ''}`}
              title={tipText}
              onMouseEnter={() => setTip(tipText)}
              onMouseLeave={() => setTip(null)}
              onFocus={() => setTip(tipText)}
              onBlur={() => setTip(null)}
              onClick={() => setTip((prev) => (prev === tipText ? null : tipText))}
            >
              <span className="bd-dist-val mono" title={b.value}>{b.value}</span>
              <span className="bd-dist-track">
                <span className="bd-dist-fill" style={{ width: `${Math.max(b.pctOfMax, 4)}%`, background: fillColor }} />
                {b.isThisBot ? (
                  <span
                    className="bd-bot-dot"
                    style={{
                      left: `calc(${Math.min(Math.max(b.pctOfMax, 6), 96)}% - 6px)`,
                      background: dotColor,
                    }}
                    aria-label="This bot's value"
                  />
                ) : null}
              </span>
              <span className="bd-dist-cnt mono">
                {b.count}
                {b.isThisBot ? <span className="bd-mini-tag" style={{ marginLeft: 4 }}>you</span> : null}
              </span>
            </button>
          );
        })}
      </div>
      {tip ? <div className="bd-tooltip-readout mono">{tip}</div> : null}
    </div>
  );
}

function LidarInfographic({ sensors, botType }) {
  const [activeTip, setActiveTip] = useState(null);
  const valid = sensors.filter((s) => s.canPlot);
  const maxTx = Math.max(0.32, ...valid.map((s) => Math.abs(s.byAxis.tx.num)));
  const maxTy = Math.max(0.25, ...valid.map((s) => Math.abs(s.byAxis.ty.num)));

  const cx = 130;
  const cy = 148;
  const scaleY = 72 / maxTx;
  const scaleX = 44 / maxTy;

  return (
    <div className="bd-lidar-grid">
      <div className="bd-lidar-svg-box">
        <svg viewBox="0 0 260 284" width="260" height="284" role="img" aria-label="Top-down lidar placement diagram">
          {/* Forward arrow above body */}
          <line x1={cx} y1={52} x2={cx} y2={20} stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" />
          <polygon points={`${cx},12 ${cx - 6},24 ${cx + 6},24`} fill="var(--accent)" />
          <text x={cx} y={9} textAnchor="middle" fill="var(--accent)" fontSize="10" fontWeight="700">FWD (+X)</text>

          {/* Left / Right axis labels */}
          <text x={14} y={cy} textAnchor="start" fill="var(--muted)" fontSize="9.5">+Y Left</text>
          <text x={246} y={cy} textAnchor="end" fill="var(--muted)" fontSize="9.5">-Y Right</text>

          {/* Bot body rectangle */}
          <rect x={75} y={62} width={110} height={172} rx={14} fill="var(--surface-2)" stroke="var(--border-strong)" strokeWidth="2" />
          {/* Subtle wheel markers */}
          <rect x={69} y={124} width={6} height={48} rx={2} fill="var(--soft)" opacity="0.55" />
          <rect x={185} y={124} width={6} height={48} rx={2} fill="var(--soft)" opacity="0.55" />
          {/* Center crosshair */}
          <line x1={cx} y1={72} x2={cx} y2={224} stroke="var(--line)" strokeDasharray="3 3" />
          <line x1={84} y1={cy} x2={176} y2={cy} stroke="var(--line)" strokeDasharray="3 3" />
          <text x={cx} y={cy + 3} textAnchor="middle" fill="var(--soft)" fontSize="10" fontWeight="600">{botType}</text>

          {valid.map((s) => {
            const tx = s.byAxis.tx.num;
            const ty = s.byAxis.ty.num;
            const rz = s.byAxis.rz.num ?? 0;
            const svgX = cx - ty * scaleX;
            const svgY = cy - tx * scaleY;
            const rotDeg = -(rz * 180) / Math.PI;
            const color = s.anyDiffers ? 'var(--warn)' : 'var(--ok)';
            const labelDx = svgX >= cx ? 14 : -14;
            const anchor = svgX >= cx ? 'start' : 'end';
            const tip = `${s.label}: tx=${tx}, ty=${ty}, tz=${s.byAxis.tz.raw}, rz=${s.byAxis.rz.raw} rad (${Math.round((rz * 180) / Math.PI)}°)`;

            return (
              <g
                key={s.index}
                style={{ cursor: 'pointer' }}
                tabIndex={0}
                onMouseEnter={() => setActiveTip(tip)}
                onMouseLeave={() => setActiveTip(null)}
                onFocus={() => setActiveTip(tip)}
                onBlur={() => setActiveTip(null)}
                onClick={() => setActiveTip((prev) => (prev === tip ? null : tip))}
              >
                <title>{tip}</title>
                {/* Orientation arrow rotated by rz */}
                <g transform={`translate(${svgX}, ${svgY}) rotate(${rotDeg})`}>
                  <path d="M 0 0 L -8 -24 A 25 25 0 0 1 8 -24 Z" fill={color} opacity="0.22" />
                  <line x1={0} y1={0} x2={0} y2={-24} stroke={color} strokeWidth="2.5" strokeLinecap="round" />
                  <polygon points="0,-29 -4.5,-20 4.5,-20" fill={color} />
                </g>
                <circle cx={svgX} cy={svgY} r={6.5} fill={color} stroke="var(--panel)" strokeWidth="2" />
                <text
                  x={svgX + labelDx}
                  y={svgY + 4}
                  textAnchor={anchor}
                  fill="var(--fg)"
                  fontSize="11"
                  fontWeight="700"
                >
                  {s.label}
                </text>
              </g>
            );
          })}

          {valid.length === 0 ? (
            <text x={cx} y={cy + 24} textAnchor="middle" fill="var(--muted)" fontSize="11">Lidar coordinates missing</text>
          ) : null}
        </svg>
        {activeTip ? (
          <div className="bd-tooltip-readout mono">{activeTip}</div>
        ) : (
          <div className="bd-tooltip-hint">Hover or tap a sensor dot for coordinates</div>
        )}
      </div>

      <div className="bd-lidar-tables">
        {sensors.map((s) => (
          <div key={s.index} className="bd-lidar-box">
            <div className="bd-lidar-box-head">
              <strong>{s.label}</strong>
              {!s.hasAnyValue ? (
                <ToneBadge tone="unk" icon="—">missing</ToneBadge>
              ) : s.anyDiffers ? (
                <ToneBadge tone="warn" icon="⚠">Differs from {botType} mode</ToneBadge>
              ) : (
                <ToneBadge tone="ok" icon="✓">Matches {botType} mode</ToneBadge>
              )}
            </div>
            <table className="v2-mini-table bd-table-wrap-cells">
              <thead>
                <tr><th>Axis</th><th>Value</th><th>{botType} mode</th></tr>
              </thead>
              <tbody>
                {s.axes.map((ax) => (
                  <tr key={ax.axis} className={ax.differs ? 'bd-row-warn' : undefined}>
                    <td className="mono bold">{ax.axis}</td>
                    <td className="mono">
                      {ax.raw === 'missing' ? <span className="muted">missing</span> : ax.raw}
                    </td>
                    <td className="mono muted">{ax.peerMode}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}

function CpuTempGauge({ cpuTemp, cpuTone, cpuStatus }) {
  const [showTip, setShowTip] = useState(false);
  const cx = 80;
  const cy = 74;
  const r = 56;
  const maxTemp = 100;
  const clamped = cpuTemp !== null ? Math.min(Math.max(cpuTemp, 0), maxTemp) : 0;
  const halfCirc = Math.PI * r;
  const fillLen = cpuTemp !== null ? (clamped / maxTemp) * halfCirc : 0;
  const color = cpuTone === 'ok' ? 'var(--ok)' : (cpuTone === 'warn' ? 'var(--warn)' : (cpuTone === 'bad' ? 'var(--crit)' : 'var(--unk)'));
  const tipText = cpuTemp !== null
    ? `CPU Temp: ${cpuTemp.toFixed(1)}°C (${cpuStatus}) · Green <60°C, Amber 60–75°C, Red >75°C`
    : 'CPU Temp: missing';

  return (
    <div
      className="bd-gauge-card"
      tabIndex={0}
      title={tipText}
      onMouseEnter={() => setShowTip(true)}
      onMouseLeave={() => setShowTip(false)}
      onFocus={() => setShowTip(true)}
      onBlur={() => setShowTip(false)}
      onClick={() => setShowTip((v) => !v)}
    >
      <div className="bd-gauge-title">CPU Temperature</div>
      <svg viewBox="0 0 160 94" width="160" height="94" role="img" aria-label={tipText}>
        {/* Semicircle background */}
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="var(--surface-2)"
          strokeWidth="12"
          strokeLinecap="round"
        />
        {/* Active arc */}
        {cpuTemp !== null && fillLen > 0 ? (
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke={color}
            strokeWidth="12"
            strokeLinecap="round"
            strokeDasharray={`${fillLen} ${halfCirc}`}
          />
        ) : null}
        <text x={cx} y={cy - 14} textAnchor="middle" className="bd-gauge-val" fill="var(--fg)">
          {cpuTemp !== null ? `${cpuTemp.toFixed(1)}°C` : 'missing'}
        </text>
        <text x={cx} y={cy + 6} textAnchor="middle" className="bd-gauge-sub" fill={color}>
          {cpuStatus}
        </text>
        <text x={cx - r} y={cy + 16} textAnchor="middle" fontSize="9.5" fill="var(--muted)">0°</text>
        <text x={cx + r} y={cy + 16} textAnchor="middle" fontSize="9.5" fill="var(--muted)">100°</text>
      </svg>
      {showTip ? <div className="bd-tooltip-readout">{tipText}</div> : null}
    </div>
  );
}

function SystemProgressBar({ label, detail, pct, tone, thresh, valueLabel }) {
  const [showTip, setShowTip] = useState(false);
  const color = tone === 'ok' ? 'var(--ok)' : (tone === 'warn' ? 'var(--warn)' : (tone === 'bad' ? 'var(--crit)' : (tone === 'info' ? 'var(--info)' : 'var(--unk)')));
  const clamped = pct !== null && pct !== undefined ? Math.min(Math.max(pct, 0), 100) : 0;
  const tip = `${label}: ${valueLabel || (pct !== null ? `${pct}%` : 'missing')}${detail ? ` (${detail})` : ''}${thresh ? ` · Threshold ≤${thresh}%` : ''}`;

  return (
    <div
      className="bd-prog-row"
      tabIndex={0}
      title={tip}
      onMouseEnter={() => setShowTip(true)}
      onMouseLeave={() => setShowTip(false)}
      onClick={() => setShowTip((v) => !v)}
    >
      <div className="bd-prog-head">
        <span className="bold">{label}</span>
        <span className="mono bd-prog-nums">
          {detail ? <span className="muted" style={{ marginRight: 6 }}>{detail}</span> : null}
          <strong style={{ color }}>{valueLabel || (pct !== null && pct !== undefined ? `${pct}%` : 'missing')}</strong>
        </span>
      </div>
      <div className="bd-prog-track">
        {pct !== null && pct !== undefined ? (
          <div className="bd-prog-fill" style={{ width: `${clamped}%`, background: color }} />
        ) : null}
        {thresh ? (
          <div className="bd-prog-thresh" style={{ left: `${Math.min(thresh, 100)}%` }} title={`Threshold: ${thresh}%`} />
        ) : null}
      </div>
      {showTip ? <div className="bd-tooltip-readout mono">{tip}</div> : null}
    </div>
  );
}

function TimeSectionContent({ bot, toleranceSec = 60 }) {
  const [showTip, setShowTip] = useState(false);
  const botLocal = displayVal(bot.bot_time_local);
  const collected = displayVal(bot.collected_at);
  const ntp = displayVal(bot.ntp_synced);
  const rawDrift = bot.time_drift_sec;
  const calcDrift = bot.checks?.time?.diffSec ?? null;
  const drift = rawDrift !== null && rawDrift !== undefined ? rawDrift : calcDrift;

  const isMissingDrift = drift === null || drift === undefined;
  const exceedsTol = !isMissingDrift && Math.abs(drift) > toleranceSec;
  const ntpBad = ntp !== 'missing' && ntp.toLowerCase() !== 'yes';

  let driftTone = 'unk';
  let driftIcon = '—';
  let driftText = 'missing';
  if (!isMissingDrift) {
    const sign = drift > 0 ? '+' : '';
    const rounded = Number.isInteger(drift) ? drift : Number(drift).toFixed(2);
    driftText = `${sign}${rounded} s`;
    if (exceedsTol) {
      driftTone = 'bad';
      driftIcon = '✕';
    } else if (ntpBad) {
      driftTone = 'warn';
      driftIcon = '⚠';
    } else {
      driftTone = 'ok';
      driftIcon = '✓';
    }
  }

  // Timeline marker position: center = 0s, range = [-120s, +120s]
  const clampedSec = isMissingDrift ? 0 : Math.max(-120, Math.min(120, drift));
  const markerPct = 50 + (clampedSec / 120) * 46;
  const markerColor = driftTone === 'bad' ? 'var(--crit)' : (driftTone === 'warn' ? 'var(--warn)' : (driftTone === 'ok' ? 'var(--ok)' : 'var(--unk)'));
  const tipText = `bot_time_local: ${botLocal} | collected_at: ${collected} | drift: ${driftText} | NTP: ${ntp}`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="bd-time-endpoints">
        <div className="bd-time-box">
          <div className="bd-time-k">Bot local time (bot_time_local)</div>
          <div className="mono bd-time-v">{botLocal}</div>
        </div>
        <div className="bd-time-center">
          <ToneBadge tone={driftTone} icon={driftIcon}>{driftText}</ToneBadge>
          <ToneBadge tone={ntp.toLowerCase() === 'yes' ? 'ok' : (ntp === 'missing' ? 'unk' : 'warn')} icon={ntp.toLowerCase() === 'yes' ? '✓' : '⚠'}>
            NTP: {ntp}
          </ToneBadge>
        </div>
        <div className="bd-time-box">
          <div className="bd-time-k">Collected at (collected_at)</div>
          <div className="mono bd-time-v">{collected}</div>
        </div>
      </div>

      <div
        className="bd-timeline-box"
        tabIndex={0}
        title={tipText}
        onMouseEnter={() => setShowTip(true)}
        onMouseLeave={() => setShowTip(false)}
        onClick={() => setShowTip((v) => !v)}
      >
        <div className="bd-timeline-scale mono">
          <span>-120s</span>
          <span className="ok">-{toleranceSec}s .. +{toleranceSec}s safe</span>
          <span>+120s</span>
        </div>
        <div className="bd-timeline-track">
          {/* Safe ±tolerance band */}
          {(() => {
            const halfW = Math.min(46, (toleranceSec / 120) * 46);
            return <div className="bd-timeline-safe" style={{ left: `${50 - halfW}%`, width: `${halfW * 2}%` }} />;
          })()}
          <div className="bd-timeline-zero" style={{ left: '50%' }} />
          {!isMissingDrift ? (
            <>
              <div
                className="bd-timeline-delta"
                style={{
                  left: `${Math.min(50, markerPct)}%`,
                  width: `${Math.abs(markerPct - 50)}%`,
                  background: markerColor,
                }}
              />
              <div
                className="bd-timeline-dot"
                style={{ left: `calc(${markerPct}% - 7px)`, background: markerColor }}
                aria-label={`Clock drift ${driftText}`}
              />
            </>
          ) : null}
        </div>
        <div className="bd-timeline-caption">
          <span>collected_at (0s ref)</span>
          <span>{isMissingDrift ? 'Clock drift missing' : `Bot clock offset: ${driftText}${exceedsTol ? ` (exceeds ${toleranceSec}s!)` : ''}`}</span>
        </div>
        {showTip ? <div className="bd-tooltip-readout mono">{tipText}</div> : null}
      </div>
    </div>
  );
}

function HistorySection({ botId, importsCount }) {
  const [historyData, setHistoryData] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!botId) return undefined;
    if (importsCount > 0 && importsCount <= 1) {
      setHistoryData([]);
      return undefined;
    }
    let live = true;
    setLoading(true);
    fetch(`/api/bots/${encodeURIComponent(botId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => { if (live) setHistoryData(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (live) setHistoryData([]); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [botId, importsCount]);

  const [hoverBlk, setHoverBlk] = useState(null);
  const view = useMemo(() => buildBotHistoryView(historyData || []), [historyData]);

  if (loading || !view.hasHistory) return null;

  const blockColor = { ok: 'var(--ok)', warn: 'var(--warn)', bad: 'var(--crit)', unk: 'var(--unk)' };
  const takeaway = view.transitions.length > 0
    ? `Tracked across ${view.blocks.length} imports with ${view.transitions.length} import-to-import change event(s).`
    : `Tracked across ${view.blocks.length} imports with no config or firmware changes.`;

  return (
    <SectionCard
      id="history"
      title="History"
      takeaway={takeaway}
      badgeNode={<ToneBadge tone="unk">{view.blocks.length} imports</ToneBadge>}
      defaultOpen
    >
      <div className="bd-hist-strip-wrap">
        <div className="bd-hist-strip" role="list" aria-label="Status across recent imports">
          {view.blocks.map((blk) => {
            const tip = `#${blk.importId} · ${fmtDate(blk.createdAt)} · status: ${blk.status} · VDA: ${blk.vda}`;
            return (
              <button
                key={blk.importId}
                type="button"
                role="listitem"
                className="bd-hist-block"
                style={{ background: blockColor[blk.tone] || 'var(--unk)' }}
                title={tip}
                aria-label={tip}
                onMouseEnter={() => setHoverBlk(tip)}
                onMouseLeave={() => setHoverBlk(null)}
                onClick={() => setHoverBlk((prev) => (prev === tip ? null : tip))}
              >
                <span className="mono">#{blk.importId}</span>
              </button>
            );
          })}
        </div>
        <div className="bd-stacked-legend" style={{ marginTop: 6 }}>
          <span className="bd-stacked-chip"><span className="bd-dot" style={{ background: 'var(--ok)' }} /> ready</span>
          <span className="bd-stacked-chip"><span className="bd-dot" style={{ background: 'var(--warn)' }} /> processing</span>
          <span className="bd-stacked-chip"><span className="bd-dot" style={{ background: 'var(--crit)' }} /> error / dead_bot</span>
          <span className="bd-stacked-chip"><span className="bd-dot" style={{ background: 'var(--unk)' }} /> missing</span>
        </div>
        {hoverBlk ? <div className="bd-tooltip-readout mono">{hoverBlk}</div> : null}
      </div>

      {view.transitions.length > 0 ? (
        <div className="bd-hist-changes">
          {view.transitions.map((tr) => (
            <div key={`${tr.fromImport.id}-${tr.toImport.id}`} className="bd-hist-chg-item">
              <div className="bd-hist-chg-head">
                <strong>#{tr.fromImport.id} &rarr; #{tr.toImport.id}</strong>
                <span className="muted">{fmtDate(tr.toImport.createdAt)}</span>
              </div>
              <table className="v2-mini-table bd-table-wrap-cells">
                <thead>
                  <tr><th>Field</th><th>Before</th><th>After</th></tr>
                </thead>
                <tbody>
                  {tr.changes.map((c) => (
                    <tr key={c.key}>
                      <td className="mono bold">{c.label}</td>
                      <td className="mono muted">{c.from}</td>
                      <td className="mono" style={{ color: 'var(--warn)' }}>{c.to}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ) : (
        <div className="muted" style={{ fontSize: 12.5 }}>No status, firmware, VDA, or config changes between saved imports.</div>
      )}
    </SectionCard>
  );
}

export function BotDetailDrawer({
  bot,
  fleetBots = [],
  baselines,
  baselineName,
  collectionTzOffsetMs = 0,
  importsCount = 0,
  localThresholds = null,
  extraColumns = [],
  onClose,
}) {
  const drawerRef = useRef(null);
  const openerRef = useRef(null);
  const [rawQuery, setRawQuery] = useState('');
  const [showAllFw, setShowAllFw] = useState(false);

  // Capture the clicked row/button on open and restore focus when closed
  useEffect(() => {
    if (!bot) return undefined;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRawQuery('');
    setShowAllFw(false);
    const t = setTimeout(() => {
      drawerRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => {
      clearTimeout(t);
      const opener = openerRef.current;
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [bot?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!bot) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bot, onClose]);

  const reachableSameType = useMemo(() => {
    if (!bot) return [];
    const source = fleetBots.length ? fleetBots : [bot];
    const live = source.filter((b) => b.type === bot.type && !b.is_dead);
    return live.length ? live : source.filter((b) => b.type === bot.type && !b.no_live_data);
  }, [fleetBots, bot]);

  const fwBaselineCtx = useMemo(
    () => buildFwBaselineContext(baselines?.expected_by_type?.HTM?.fw, baselines?.expected_by_type?.VTM?.fw),
    [baselines]
  );

  const rawEntries = useMemo(() => {
    if (!bot?.raw_row) return [];
    return Object.entries(bot.raw_row)
      .filter(([k]) => Boolean(k) && k !== '_stale_from' && isColumnApplicableToType(k, bot.type, fwBaselineCtx))
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => ({
        key: k,
        value: v === undefined || v === null || String(v).trim() === '' ? 'missing' : String(v),
        isMissing: v === undefined || v === null || String(v).trim() === '',
      }));
  }, [bot, fwBaselineCtx]);

  const filteredRawEntries = useMemo(() => {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return rawEntries;
    return rawEntries.filter((e) => e.key.toLowerCase().includes(q) || e.value.toLowerCase().includes(q));
  }, [rawEntries, rawQuery]);

  const fwStats = useMemo(() => getFwStats(bot), [bot]);
  const expectedFwMap = baselines?.expected_by_type?.[bot?.type]?.fw || {};
  const expectedPlcIp = baselines?.expected_by_type?.[bot?.type]?.plcIp || '';
  const thresholds = baselines?.expected_by_type?.[bot?.type] || { diskThresh: 85, ramThresh: 85, timeToleranceSec: 60 };
  const cpuWarn = localThresholds?.cpuTempWarn ?? 60;
  const cpuCrit = localThresholds?.cpuTempCrit ?? 75;
  const timeTolSec = localThresholds?.clockDriftWarn ?? thresholds.timeToleranceSec ?? 60;

  const fwFleet = useMemo(
    () => (bot && !bot.no_live_data ? buildFwFleetDistributions(bot, reachableSameType, expectedFwMap) : null),
    [bot, reachableSameType, expectedFwMap]
  );

  const configMetrics = useMemo(
    () => (bot && !bot.no_live_data ? buildConfigDistributions(bot, reachableSameType, fwBaselineCtx, baselines?.expected_by_type, extraColumns) : []),
    [bot, reachableSameType, fwBaselineCtx, baselines?.expected_by_type, extraColumns]
  );

  const lidarSensors = useMemo(
    () => (bot && !bot.no_live_data ? extractLidarData(bot, reachableSameType) : []),
    [bot, reachableSameType]
  );

  const sysHealth = useMemo(
    () => (bot && !bot.no_live_data ? parseSystemHealth(bot, {
      diskPct: localThresholds?.diskWarn ?? thresholds.diskThresh,
      ramPct: localThresholds?.ramWarn ?? thresholds.ramThresh,
      cpuTempWarn: cpuWarn,
      cpuTempCrit: cpuCrit,
    }) : null),
    [bot, localThresholds, thresholds.diskThresh, thresholds.ramThresh, cpuWarn, cpuCrit]
  );

  const mapPlc = useMemo(
    () => (bot && !bot.no_live_data ? extractMapAndPlc(bot, reachableSameType) : null),
    [bot, reachableSameType]
  );

  if (!bot) return null;

  const statusInfo = getBotStatusInfo(bot);
  const collectedInfo = formatCollectedAgo(bot.collected_at, collectionTzOffsetMs);
  const bName = baselineName || 'Baseline 1.0';
  const ipDisp = displayVal(bot.ip);

  // VDA chip tone
  let vdaChip = { tone: 'unk', icon: '—', label: `VDA: ${displayVal(bot.vda_version)}` };
  if (!bot.no_live_data && !isMissingVal(bot.vda_version)) {
    if (bot.vda_status === 'match') vdaChip = { tone: 'ok', icon: '✓', label: `VDA: ${bot.vda_version}` };
    else if (bot.vda_status === 'differs') vdaChip = { tone: 'warn', icon: '⚠', label: `VDA: ${bot.vda_version}` };
  }

  const alertCards = (bot.alerts || []).map((a) => buildAlertCard(a, bot, expectedPlcIp, bName));
  const critCount = alertCards.filter((c) => c.severity === 'critical').length;
  const warnCount = alertCards.length - critCount;

  // Section takeaways
  const alertsTakeaway = alertCards.length === 0
    ? (statusInfo.value === 'error'
        ? 'No baseline check alerts, though bot_status currently reports error.'
        : 'All baseline and threshold checks are clear.')
    : `${alertCards.length} active alert${alertCards.length === 1 ? '' : 's'} (${critCount ? `${critCount} critical` : ''}${critCount && warnCount ? ', ' : ''}${warnCount ? `${warnCount} warning` : ''}).`;

  const fwTakeaway = bot.fw_status === 'unreadable'
    ? `Firmware list unreadable (${bot.fw_error || 'error'}).`
    : fwStats.total === 0
      ? 'No firmware components tracked in baseline.'
      : fwStats.mismatch === 0 && fwStats.notInstalled === 0
        ? `All ${fwStats.total} of ${fwStats.total} firmware components match ${bName}.`
        : `${fwStats.match} of ${fwStats.total} firmware components match ${bName}${fwStats.mismatch ? `, ${fwStats.mismatch} mismatch` : ''}${fwStats.notInstalled ? `, ${fwStats.notInstalled} not installed` : ''}.`;

  const nonMatchingFw = fwStats.items.filter((it) => it.result !== 'match');

  const cfgDiffers = configMetrics.filter((m) => m.status === 'differs' || m.status === 'bad');
  const cfgMissing = configMetrics.filter((m) => m.status === 'missing' || m.status === 'not_reported');
  const cfgHasBad = configMetrics.some((m) => m.status === 'bad');
  const cfgTakeaway = configMetrics.length === 0
    ? 'No tracked config fields available.'
    : cfgDiffers.length === 0 && cfgMissing.length === 0
      ? `All ${configMetrics.length} tracked config values match expected / ${bot.type} mode.`
      : `${cfgDiffers.length} of ${configMetrics.length} config values differ${cfgMissing.length ? ` (${cfgMissing.length} not reported)` : ''}.`;

  const lidarDiffSensors = lidarSensors.filter((s) => s.anyDiffers);
  const lidarTakeaway = lidarSensors.every((s) => !s.hasAnyValue)
    ? 'Lidar position parameters are missing for this bot.'
    : lidarDiffSensors.length > 0
      ? `${lidarDiffSensors.map((s) => s.label).join(' and ')} differ from the ${bot.type} fleet norm.`
      : `${lidarSensors.map((s) => s.label).join(' and ')} match the ${bot.type} fleet norm.`;

  const maxDiskPct = sysHealth?.diskBars.length ? Math.max(...sysHealth.diskBars.map((d) => d.pct)) : null;
  const sysTakeaway = sysHealth
    ? `CPU ${sysHealth.cpuTemp !== null ? `${sysHealth.cpuTemp.toFixed(1)}°C` : 'missing'}, RAM ${sysHealth.memPct !== null ? `${sysHealth.memPct.toFixed(1)}%` : 'missing'}, max disk ${maxDiskPct !== null ? `${maxDiskPct}%` : 'missing'}.`
    : 'System metrics unavailable.';

  const driftVal = bot.time_drift_sec !== null && bot.time_drift_sec !== undefined ? bot.time_drift_sec : bot.checks?.time?.diffSec;
  const timeTakeaway = driftVal === null || driftVal === undefined
    ? 'Clock drift is missing.'
    : Math.abs(driftVal) > timeTolSec
      ? `Clock drift is ${driftVal > 0 ? '+' : ''}${driftVal} s — exceeds ±${timeTolSec}s tolerance.`
      : `Clock drift is ${driftVal > 0 ? '+' : ''}${driftVal} s (within ±${timeTolSec}s); NTP is ${displayVal(bot.ntp_synced)}.`;

  const mapPlcDiffLabels = mapPlc ? [...mapPlc.mapChips, ...mapPlc.plcChips].filter((c) => c.differsFromFleet).map((c) => c.label) : [];
  const mapPlcTakeaway = mapPlcDiffLabels.length > 0
    ? `Differs from ${bot.type} fleet mode on: ${mapPlcDiffLabels.join(', ')}.`
    : `Map and PLC values match the most common ${bot.type} fleet values.`;

  return (
    <>
      <div className="v2-backdrop" onClick={onClose} />
      <aside
        ref={drawerRef}
        tabIndex={-1}
        className="v2-drawer v2-drawer-bot"
        role="dialog"
        aria-modal="true"
        aria-label={`Bot ${bot.id} details`}
      >
        {/* Sticky Header */}
        <header className="v2-drawer-head bd-sticky-head">
          <div className="bd-head-left">
            <div className="bd-head-title-row">
              <strong className="bd-head-title">Bot {bot.id} ({bot.type})</strong>
              <span className="mono bd-ip-pill">{ipDisp}</span>
            </div>
            <div className="bd-head-chips">
              <ToneBadge tone={statusInfo.tone} icon={statusInfo.icon} title={`bot_status: ${statusInfo.label}`}>
                {statusInfo.label}
              </ToneBadge>
              <ToneBadge tone={vdaChip.tone} icon={vdaChip.icon} title={bot.checks?.version?.detail}>
                {vdaChip.label}
              </ToneBadge>
            </div>
          </div>
          <div className="bd-head-actions">
            <Link className="btn small" href={'/bots/' + encodeURIComponent(bot.id)}>History</Link>
            <button type="button" className="small" onClick={onClose}>Close (Esc)</button>
          </div>
        </header>

        <div className="bd-body">
          {/* 8. ALERTS — right at the top under the header */}
          <SectionCard
            id="alerts"
            title="Alerts"
            takeaway={alertsTakeaway}
            badgeNode={
              alertCards.length
                ? <ToneBadge tone={critCount ? 'bad' : 'warn'} icon={critCount ? '✕' : '⚠'}>{alertCards.length} active</ToneBadge>
                : <ToneBadge tone="ok" icon="✓">0 alerts</ToneBadge>
            }
            defaultOpen
          >
            {alertCards.length === 0 ? (
              <div className={`bd-alert-card ${statusInfo.value === 'error' ? 'sev-critical' : 'sev-ok'}`}>
                <div className="bd-alert-top">
                  <ToneBadge tone={statusInfo.value === 'error' ? 'bad' : 'ok'} icon={statusInfo.value === 'error' ? '✕' : '✓'}>
                    {statusInfo.value === 'error' ? 'STATUS ERROR' : 'ALL CLEAR'}
                  </ToneBadge>
                  <strong>{statusInfo.value === 'error' ? 'bot_status is error' : 'No active alerts'}</strong>
                </div>
                <p className="bd-alert-check">
                  {statusInfo.value === 'error'
                    ? 'What to check: Baseline checks pass, but bot_status reports error. Inspect active robot faults and error_mapper logs.'
                    : 'All compliance checks and system thresholds are within baseline limits.'}
                </p>
              </div>
            ) : (
              <div className="bd-alert-list">
                {alertCards.map((c, idx) => (
                  <div key={idx} className={`bd-alert-card sev-${c.severity}`}>
                    <div className="bd-alert-top">
                      <ToneBadge tone={c.severity === 'critical' ? 'bad' : 'warn'} icon={c.severity === 'critical' ? '✕' : '⚠'}>
                        {c.severity === 'critical' ? 'CRITICAL' : 'WARNING'}
                      </ToneBadge>
                      <strong>{c.title}</strong>
                    </div>
                    <div className="mono bd-alert-detail">{c.detail}</div>
                    <div className="bd-alert-check">
                      <strong>What to check:</strong> {c.whatToCheck}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          {/* Special dead_bot state only when no earlier snapshot exists */}
          {bot.no_live_data ? (
            <section className="bd-card bd-dead-state" aria-label="No data from this bot">
              <div className="bd-dead-icon" aria-hidden="true">✕</div>
              <h3 className="bd-dead-title">No data from this bot</h3>
              <p className="muted">
                This bot was unreachable during collection (<code>dead_bot</code>). Firmware, sensor, system health, and fleet comparison charts are hidden instead of showing empty data.
              </p>
              <div className="bd-dead-grid">
                <div className="bd-stat-tile">
                  <span className="bd-stat-k">IP Address</span>
                  <strong className="mono bd-stat-v">{ipDisp}</strong>
                </div>
                <div className="bd-stat-tile">
                  <span className="bd-stat-k">Status</span>
                  <strong className="bd-stat-v" style={{ color: 'var(--crit)' }}>{statusInfo.label}</strong>
                </div>
                <div className="bd-stat-tile">
                  <span className="bd-stat-k">Last seen</span>
                  <strong className="bd-stat-v">{collectedInfo.relative}</strong>
                  <span className="mono muted" style={{ fontSize: 11 }}>{collectedInfo.exact}</span>
                </div>
              </div>
            </section>
          ) : (
            <>
              {bot.has_cached_data ? (
                <section className="bd-card" style={{ borderColor: 'var(--warn-bd)', background: 'var(--warn-bg)', padding: '10px 14px' }}>
                  <strong style={{ color: 'var(--warn)' }}>Bot unreachable (dead_bot) in this snapshot</strong>
                  <p className="muted" style={{ marginTop: 4 }}>
                    Showing last known data from import #{bot.stale_from.importId} ({bot.stale_from.fileName} · {collectedInfo.exact}) until new data is collected from this bot.
                  </p>
                </section>
              ) : null}
              {/* 1. SUMMARY ROW (4 stat tiles) */}
              <SectionCard
                id="summary"
                title="Summary"
                takeaway={`Status: ${statusInfo.label} · ${bot.type} · ${reachableSameType.length} reachable ${bot.type} peers in fleet.`}
                defaultOpen
              >
                <div className="bd-summary-grid">
                  <div className="bd-stat-tile">
                    <span className="bd-stat-k">Firmware match</span>
                    <strong
                      className="bd-stat-v"
                      style={{
                        color: bot.fw_status === 'unreadable'
                          ? 'var(--warn)'
                          : (fwStats.mismatch > 0 ? 'var(--crit)' : (fwStats.notInstalled > 0 ? 'var(--warn)' : 'var(--ok)')),
                      }}
                    >
                      {bot.fw_status === 'unreadable' ? 'unreadable' : (fwStats.total > 0 ? `${fwStats.match}/${fwStats.total}` : 'missing')}
                    </strong>
                    <span className="bd-stat-sub">
                      {bot.fw_status === 'unreadable'
                        ? 'FW unreadable'
                        : (fwStats.mismatch > 0
                            ? `✕ ${fwStats.mismatch} mismatch`
                            : (fwStats.notInstalled > 0 ? `? ${fwStats.notInstalled} missing` : '✓ All match'))}
                    </span>
                  </div>

                  <div className="bd-stat-tile">
                    <span className="bd-stat-k">VDA</span>
                    <strong
                      className="bd-stat-v"
                      style={{
                        color: bot.vda_status === 'match'
                          ? 'var(--ok)'
                          : (bot.vda_status === 'differs' ? 'var(--warn)' : 'var(--muted)'),
                      }}
                    >
                      {bot.vda_status === 'match'
                        ? 'match'
                        : (bot.vda_status === 'differs' ? 'differs' : 'missing')}
                    </strong>
                    <span className="mono bd-stat-sub">{displayVal(bot.vda_version)}</span>
                  </div>

                  <div className="bd-stat-tile">
                    <span className="bd-stat-k">Alerts</span>
                    <strong
                      className="bd-stat-v"
                      style={{ color: critCount ? 'var(--crit)' : (warnCount ? 'var(--warn)' : 'var(--ok)') }}
                    >
                      {bot.alert_count}
                    </strong>
                    <span className="bd-stat-sub">
                      {bot.alert_count === 0 ? '✓ None active' : `${critCount} crit · ${warnCount} warn`}
                    </span>
                  </div>

                  <div className="bd-stat-tile">
                    <span className="bd-stat-k">Last seen</span>
                    <strong className="bd-stat-v bd-stat-v-sm">{collectedInfo.relative}</strong>
                    <span className="mono bd-stat-sub">{collectedInfo.exact}</span>
                  </div>
                </div>
              </SectionCard>

              {/* 2. FIRMWARE VS BASELINE 1.0 */}
              <SectionCard
                id="firmware"
                title={`Firmware vs ${bName}`}
                takeaway={fwTakeaway}
                badgeNode={
                  bot.fw_status === 'unreadable'
                    ? <ToneBadge tone="warn" icon="?">Unreadable</ToneBadge>
                    : fwStats.mismatch > 0
                      ? <ToneBadge tone="bad" icon="✕">{fwStats.mismatch} mismatch</ToneBadge>
                      : <ToneBadge tone="ok" icon="✓">{fwStats.match}/{fwStats.total}</ToneBadge>
                }
                defaultOpen
              >
                {bot.fw_status === 'unreadable' ? (
                  <div className="bd-alert-card sev-warning">
                    <strong>Firmware unreadable</strong>
                    <div className="mono">{bot.fw_error || 'missing'}</div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <FwDonutChart
                      match={fwStats.match}
                      mismatch={fwStats.mismatch}
                      notInstalled={fwStats.notInstalled}
                      total={fwStats.total}
                    />

                    {/* Overall fleet firmware status stacked bar */}
                    {fwFleet ? (
                      <OverallFwFleetBar
                        segments={fwFleet.overallSegments}
                        totalBots={fwFleet.totalBots}
                        botType={bot.type}
                      />
                    ) : null}

                    {/* List of ONLY mismatching / not-installed components */}
                    {nonMatchingFw.length > 0 ? (
                      <div className="bd-fw-mismatch-list">
                        <div className="bd-subhead">
                          Mismatching components ({nonMatchingFw.length})
                        </div>
                        {nonMatchingFw.map((it) => {
                          const compDist = fwFleet?.byComponent.get(it.component);
                          const isMismatch = it.result === 'mismatch';
                          return (
                            <div key={it.component} className={`bd-fw-mismatch-item ${isMismatch ? 'is-bad' : 'is-unk'}`}>
                              <div className="bd-fw-mismatch-top">
                                <span className="mono bold bd-wrap-any">{it.component}</span>
                                <ToneBadge tone={isMismatch ? 'bad' : 'warn'} icon={isMismatch ? '✕' : '?'}>
                                  {isMismatch ? 'Mismatch' : 'Not installed'}
                                </ToneBadge>
                              </div>
                              <div className="bd-fw-versions-compare">
                                <div>
                                  <span className="bd-fw-ver-label">Running:</span>{' '}
                                  <span className={`mono bd-wrap-any ${isMismatch ? 'bd-text-bad' : 'bd-text-warn'}`}>{it.actual}</span>
                                </div>
                                <div>
                                  <span className="bd-fw-ver-label">Baseline:</span>{' '}
                                  <span className="mono muted bd-wrap-any">{it.expected}</span>
                                </div>
                              </div>
                              {compDist ? (
                                <FleetStackedBar
                                  dist={compDist}
                                  botType={bot.type}
                                  label={`${bot.type} fleet for ${it.component}`}
                                />
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="bd-all-match-note">
                        <ToneBadge tone="ok" icon="✓">All {fwStats.total} components match {bName}</ToneBadge>
                      </div>
                    )}

                    {/* Collapsed "show all N components" table */}
                    <div className="bd-sub-collapse">
                      <button
                        type="button"
                        className="small bd-show-all-btn"
                        aria-expanded={showAllFw}
                        onClick={() => setShowAllFw((v) => !v)}
                      >
                        {showAllFw ? `Hide all ${fwStats.total} components` : `Show all ${fwStats.total} components`}
                      </button>
                      {showAllFw ? (
                        <table className="v2-mini-table bd-table-wrap-cells" style={{ marginTop: 8 }}>
                          <thead>
                            <tr>
                              <th>Component</th>
                              <th>Running</th>
                              <th>Baseline</th>
                              <th>Result</th>
                              <th>{bot.type} Fleet</th>
                            </tr>
                          </thead>
                          <tbody>
                            {fwStats.items.map((it) => {
                              const compDist = fwFleet?.byComponent.get(it.component);
                              return (
                                <tr key={it.component} className={it.result === 'mismatch' ? 'kv-bad' : (it.result === 'match' ? 'kv-ok' : '')}>
                                  <td className="mono bold">{it.component}</td>
                                  <td className="mono">{it.actual}</td>
                                  <td className="mono muted">{it.expected}</td>
                                  <td>
                                    <ToneBadge
                                      tone={it.result === 'match' ? 'ok' : (it.result === 'mismatch' ? 'bad' : 'warn')}
                                      icon={it.result === 'match' ? '✓' : (it.result === 'mismatch' ? '✕' : '?')}
                                    >
                                      {it.result === 'match' ? 'Match' : (it.result === 'mismatch' ? 'Mismatch' : 'Not installed')}
                                    </ToneBadge>
                                  </td>
                                  <td className="mono">{compDist ? `${compDist.thisCount}/${compDist.totalReadable}` : 'missing'}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      ) : null}
                    </div>
                  </div>
                )}
              </SectionCard>

              {/* 3. THIS BOT VS THE FLEET */}
              <SectionCard
                id="fleet-cfg"
                title={`This Bot vs the ${bot.type} Fleet`}
                takeaway={cfgTakeaway}
                badgeNode={
                  cfgDiffers.length > 0
                    ? <ToneBadge tone={cfgHasBad ? 'bad' : 'warn'} icon={cfgHasBad ? '✕' : '⚠'}>{cfgDiffers.length} differ</ToneBadge>
                    : (cfgMissing.length > 0
                      ? <ToneBadge tone="warn" icon="?">{cfgMissing.length} not rep</ToneBadge>
                      : <ToneBadge tone="ok" icon="✓">Matches</ToneBadge>)
                }
                defaultOpen
              >
                {configMetrics.length === 0 ? (
                  <div className="muted">No tracked config metrics present.</div>
                ) : (
                  <div className="bd-dist-grid">
                    {configMetrics.map((m) => (
                      <ConfigDistChart key={m.key} metric={m} botType={bot.type} />
                    ))}
                  </div>
                )}
              </SectionCard>

              {/* 4. LIDAR INFOGRAPHIC */}
              <SectionCard
                id="lidar"
                title="Lidar Infographic"
                takeaway={lidarTakeaway}
                badgeNode={
                  lidarDiffSensors.length > 0
                    ? <ToneBadge tone="warn" icon="⚠">{lidarDiffSensors.length} differs</ToneBadge>
                    : <ToneBadge tone="ok" icon="✓">Aligned</ToneBadge>
                }
                defaultOpen
              >
                <LidarInfographic sensors={lidarSensors} botType={bot.type} />
              </SectionCard>

              {/* 5. SYSTEM HEALTH */}
              <SectionCard
                id="system"
                title="System Health"
                takeaway={sysTakeaway}
                badgeNode={
                  bot.checks?.diskRam?.status === 'mismatch' || sysHealth?.cpuTone === 'bad'
                    ? <ToneBadge tone="bad" icon="✕">Check resources</ToneBadge>
                    : (sysHealth?.cpuTone === 'warn' ? <ToneBadge tone="warn" icon="⚠">Warm</ToneBadge> : <ToneBadge tone="ok" icon="✓">Healthy</ToneBadge>)
                }
                defaultOpen
              >
                {sysHealth ? (
                  <div className="bd-sys-grid">
                    <CpuTempGauge cpuTemp={sysHealth.cpuTemp} cpuTone={sysHealth.cpuTone} cpuStatus={sysHealth.cpuStatus} />
                    <div className="bd-sys-bars">
                      <SystemProgressBar
                        label="Memory (RAM)"
                        detail={sysHealth.memDetail}
                        pct={sysHealth.memPct}
                        tone={sysHealth.memTone}
                        thresh={sysHealth.ramThresh}
                        valueLabel={sysHealth.memPct !== null ? `${sysHealth.memPct.toFixed(1)}%` : 'missing'}
                      />
                      {sysHealth.diskBars.length > 0 ? (
                        sysHealth.diskBars.map((d) => (
                          <SystemProgressBar
                            key={d.label}
                            label={d.label}
                            detail={d.usedTotal}
                            pct={d.pct}
                            tone={d.tone}
                            thresh={sysHealth.diskThresh}
                            valueLabel={`${d.pct}%`}
                          />
                        ))
                      ) : (
                        <SystemProgressBar label="Disk usage" pct={null} tone="unk" valueLabel="missing" />
                      )}
                      {sysHealth.otherNumeric.map((m) => (
                        <SystemProgressBar
                          key={m.key}
                          label={m.label}
                          pct={m.isPct ? m.pct : 100}
                          tone={m.tone}
                          valueLabel={m.display}
                        />
                      ))}
                      <div className="bd-uptime-row">
                        <span className="muted">Uptime:</span>
                        <span className="mono">{sysHealth.uptime}</span>
                      </div>
                    </div>
                  </div>
                ) : null}
              </SectionCard>

              {/* 6. TIME */}
              <SectionCard
                id="time"
                title="Time"
                takeaway={timeTakeaway}
                badgeNode={
                  driftVal === null || driftVal === undefined
                    ? <ToneBadge tone="unk" icon="—">missing</ToneBadge>
                    : Math.abs(driftVal) > timeTolSec
                      ? <ToneBadge tone="bad" icon="✕">Drift &gt; {timeTolSec}s</ToneBadge>
                      : <ToneBadge tone="ok" icon="✓">In sync</ToneBadge>
                }
                defaultOpen
              >
                <TimeSectionContent bot={bot} toleranceSec={timeTolSec} />
              </SectionCard>

              {/* 7. MAP and PLC */}
              <SectionCard
                id="map-plc"
                title="Map and PLC"
                takeaway={mapPlcTakeaway}
                badgeNode={
                  mapPlc?.anyDiffers
                    ? <ToneBadge tone="warn" icon="⚠">Differs from mode</ToneBadge>
                    : <ToneBadge tone="ok" icon="✓">Matches mode</ToneBadge>
                }
                defaultOpen
              >
                {mapPlc ? (
                  <div className="bd-map-plc-groups">
                    <div>
                      <div className="bd-subhead">Map</div>
                      <div className="bd-chip-grid">
                        {mapPlc.mapChips.map((c) => {
                          const tone = c.isMissing ? 'unk' : (!c.compareFleet ? 'unk' : (c.differsFromFleet ? 'warn' : 'ok'));
                          const icon = c.isMissing ? '—' : (!c.compareFleet ? null : (c.differsFromFleet ? '⚠' : '✓'));
                          const badgeTxt = c.isMissing ? 'missing' : (!c.compareFleet ? 'timestamp' : (c.differsFromFleet ? 'differs' : 'match'));
                          return (
                            <div key={c.key} className={`bd-kv-chip tone-${tone}`} title={c.compareFleet ? `Fleet mode: ${c.fleetMode}` : undefined}>
                              <div className="bd-kv-chip-top">
                                <span className="bd-kv-chip-k">{c.label}</span>
                                <ToneBadge tone={tone} icon={icon}>
                                  {badgeTxt}
                                </ToneBadge>
                              </div>
                              <div className="mono bd-kv-chip-v bd-wrap-any">{c.value}</div>
                              {c.differsFromFleet ? (
                                <div className="mono muted" style={{ fontSize: 11 }}>Fleet mode: {c.fleetMode}</div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="bd-subhead">PLC</div>
                      <div className="bd-chip-grid">
                        {mapPlc.plcChips.map((c) => {
                          const tone = c.isMissing ? 'unk' : (c.differsFromFleet ? 'warn' : 'ok');
                          const icon = c.isMissing ? '—' : (c.differsFromFleet ? '⚠' : '✓');
                          return (
                            <div key={c.key} className={`bd-kv-chip tone-${tone}`} title={`Fleet mode: ${c.fleetMode}`}>
                              <div className="bd-kv-chip-top">
                                <span className="bd-kv-chip-k">{c.label}</span>
                                <ToneBadge tone={tone} icon={icon}>
                                  {c.isMissing ? 'missing' : (c.differsFromFleet ? 'differs' : 'match')}
                                </ToneBadge>
                              </div>
                              <div className="mono bd-kv-chip-v bd-wrap-any">{c.value}</div>
                              {c.differsFromFleet ? (
                                <div className="mono muted" style={{ fontSize: 11 }}>Fleet mode: {c.fleetMode}</div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : null}
              </SectionCard>
            </>
          )}

          {/* 9. HISTORY (only rendered if multi-import history exists) */}
          <HistorySection botId={bot.id} importsCount={importsCount} />

          {/* 10. RAW DATA — collapsed by default */}
          <SectionCard
            id="raw-data"
            title={`All fields (${rawEntries.length})`}
            takeaway="Complete key/value dump from this bot's collected snapshot."
            defaultOpen={false}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                <input
                  type="search"
                  value={rawQuery}
                  onChange={(e) => setRawQuery(e.target.value)}
                  placeholder="Search keys or values..."
                  aria-label="Search all fields"
                  style={{ flex: 1, minWidth: 200 }}
                />
                <span className="muted" style={{ fontSize: 12 }}>
                  Showing {filteredRawEntries.length} of {rawEntries.length}
                </span>
              </div>
              <table className="v2-mini-table bd-table-wrap-cells bd-raw-table">
                <thead>
                  <tr><th>Field</th><th>Value</th></tr>
                </thead>
                <tbody>
                  {filteredRawEntries.length === 0 ? (
                    <tr><td colSpan={2} className="empty">No matching fields.</td></tr>
                  ) : filteredRawEntries.map((entry) => (
                    <tr key={entry.key}>
                      <td className="mono bold">{entry.key}</td>
                      <td className={`mono${entry.isMissing ? ' muted' : ''}`}>{entry.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      </aside>
    </>
  );
}

export { default as TableSettingsDrawer } from './TableSettingsDrawer';
