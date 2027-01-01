// Pure data helpers for the Bot Detail Panel. Never invents numbers; missing values stay "missing".
import { FW_VERSIONS_PREFIX, HTM_SPEED_COL, VTM_SPEED_COL } from './constants.js';
import { getColumnMeta, isColumnApplicableToType, labelForType } from './column-meta.js';
import { normalizeExtraColumns } from './extra-columns.js';
import { diffBot } from './diff.js';

const AXES = ['rx', 'ry', 'rz', 'tx', 'ty', 'tz'];

export function isMissingVal(val) {
  if (val === undefined || val === null) return true;
  const s = String(val).trim();
  if (!s) return true;
  const low = s.toLowerCase();
  return low === 'unknown' || low === 'n/a';
}

export function displayVal(val) {
  if (isMissingVal(val)) return 'missing';
  return String(val).trim();
}

export function safeNum(val) {
  if (isMissingVal(val)) return null;
  const s = String(val).trim();
  if (s === 'dead_bot') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function getBotStatusInfo(bot) {
  const raw = bot?.raw_row?.bot_status;
  const s = raw !== undefined && raw !== null ? String(raw).trim() : '';
  const effective = s || (bot?.is_dead ? 'dead_bot' : '');
  if (!effective) return { value: 'missing', tone: 'unk', icon: '—', label: 'missing' };
  const low = effective.toLowerCase();
  if (low === 'ready') return { value: effective, tone: 'ok', icon: '✓', label: 'ready' };
  if (low === 'processing') return { value: effective, tone: 'warn', icon: '◐', label: 'processing' };
  if (low === 'error') return { value: effective, tone: 'bad', icon: '✕', label: 'error' };
  if (low === 'dead_bot') return { value: effective, tone: 'bad', icon: '✕', label: 'dead_bot' };
  return { value: effective, tone: 'unk', icon: '•', label: effective };
}

function parseTimestampMs(raw) {
  if (isMissingVal(raw)) return null;
  const s = String(raw).trim();
  if (s === 'dead_bot') return null;
  const utcMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?\s*(UTC|GMT|Z)$/i.exec(s);
  if (utcMatch) {
    return {
      ms: Date.UTC(+utcMatch[1], +utcMatch[2] - 1, +utcMatch[3], +utcMatch[4], +utcMatch[5], +utcMatch[6]),
      hasTz: true,
    };
  }
  const naiveMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(s);
  if (naiveMatch) {
    return {
      ms: Date.UTC(+naiveMatch[1], +naiveMatch[2] - 1, +naiveMatch[3], +naiveMatch[4], +naiveMatch[5], +naiveMatch[6]),
      hasTz: false,
    };
  }
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    return { ms: parsed, hasTz: /(?:Z|[+-]\d{2}:?\d{2}|UTC|GMT)$/i.test(s) };
  }
  return null;
}

/**
 * Format collected_at relative to current time as "x minutes ago" (without inventing timestamps).
 */
export function formatCollectedAgo(collectedAt, collectionTzOffsetMs = 0, nowMs = Date.now()) {
  if (isMissingVal(collectedAt)) {
    return { exact: 'missing', relative: 'missing', isMissing: true };
  }
  const exact = String(collectedAt).trim();
  const parsed = parseTimestampMs(exact);
  if (!parsed) {
    return { exact, relative: 'time unparsed', isMissing: false };
  }
  const utcMs = parsed.hasTz ? parsed.ms : parsed.ms + (Number(collectionTzOffsetMs) || 0);
  const diffMin = Math.round((nowMs - utcMs) / 60000);
  let relative;
  if (diffMin < 0) {
    relative = 'just now';
  } else if (diffMin === 0) {
    relative = '0 minutes ago';
  } else if (diffMin === 1) {
    relative = '1 minute ago';
  } else if (diffMin < 60) {
    relative = `${diffMin} minutes ago`;
  } else if (diffMin < 1440) {
    const hrs = Math.floor(diffMin / 60);
    const rem = diffMin % 60;
    relative = `${diffMin} minutes ago (${hrs}h ${rem}m)`;
  } else {
    const days = Math.floor(diffMin / 1440);
    const hrs = Math.floor((diffMin % 1440) / 60);
    relative = `${days}d ${hrs}h ago (${diffMin.toLocaleString()} min)`;
  }
  return { exact, relative, isMissing: false };
}

/**
 * Map a bot alert to an actionable card with severity, short title, and what to check.
 */
export function buildAlertCard(alert, bot, expectedPlcIp, baselineName) {
  const bName = baselineName || 'Baseline 1.0';
  const ip = displayVal(bot?.ip);
  switch (alert.code) {
    case 'dead_bot':
      return {
        severity: 'critical',
        title: 'Bot unreachable (dead_bot)',
        detail: alert.text,
        whatToCheck: `Check battery/power, Wi-Fi connectivity, and SSH access to ${ip}.`,
      };
    case 'fw_differs':
      return {
        severity: alert.severity || 'warning',
        title: `Firmware differs (${bot.fw_wrong_diffs?.length || alert.text})`,
        detail: alert.text,
        whatToCheck: `Review the mismatching components under Firmware vs ${bName} and redeploy the baseline versions.`,
      };
    case 'fw_unreadable':
      return {
        severity: alert.severity || 'warning',
        title: 'Firmware list unreadable',
        detail: bot.fw_error ? `firmware_configs_error: ${bot.fw_error}` : alert.text,
        whatToCheck: 'Verify PTS version files on the bot and re-run collection.',
      };
    case 'vda_unusual':
      return {
        severity: alert.severity || 'warning',
        title: 'VDA version mismatch',
        detail: `Running ${displayVal(bot.vda_version)}, expected ${displayVal(bot.usual_vda)}`,
        whatToCheck: `Confirm whether Bot ${bot.id} missed a VDA upgrade or is running a test build.`,
      };
    case 'disk_ram_high':
      return {
        severity: alert.severity || 'warning',
        title: alert.severity === 'critical' ? 'Critical disk / RAM usage' : 'Elevated disk / RAM usage',
        detail: bot.checks?.diskRam?.detail || alert.text,
        whatToCheck: 'Inspect mount bars in System Health; clear old logs in /userdata or /app if disk is near full.',
      };
    case 'map_issue':
      return {
        severity: alert.severity || 'warning',
        title: 'Map mismatch or error',
        detail: bot.checks?.map?.detail || alert.text,
        whatToCheck: 'Check map_status, map_group, and map_md5 in Map & PLC; re-push the fleet map if outdated.',
      };
    case 'plc_issue':
      return {
        severity: alert.severity || 'warning',
        title: 'PLC configuration mismatch',
        detail: bot.checks?.plc?.detail || alert.text,
        whatToCheck: `Verify plc_configured=yes and plc_ab_master_ip=${expectedPlcIp || 'expected IP'} on the bot.`,
      };
    case 'speed_unusual':
      return {
        severity: alert.severity || 'warning',
        title: 'Speed config mismatch',
        detail: bot.checks?.speed?.detail || alert.text,
        whatToCheck: 'Compare BOOTS forward_top_speed in This Bot vs the Fleet and check movement parameters.',
      };
    case 'time_mismatch':
      return {
        severity: alert.severity || 'warning',
        title: 'Clock drift or NTP issue',
        detail: bot.checks?.time?.detail || alert.text,
        whatToCheck: 'Check NTP sync status and clock drift in the Time section; restart ntpdate/chrony if needed.',
      };
    default:
      return {
        severity: alert.severity || 'warning',
        title: alert.code || 'Alert',
        detail: alert.text,
        whatToCheck: 'Inspect the corresponding telemetry section below.',
      };
  }
}

export function getFwStats(bot) {
  const items = bot?.fw_items || [];
  let match = 0;
  let mismatch = 0;
  let notInstalled = 0;
  for (const it of items) {
    if (it.result === 'match') match++;
    else if (it.result === 'mismatch') mismatch++;
    else notInstalled++;
  }
  return {
    items,
    total: items.length,
    match,
    mismatch,
    notInstalled,
  };
}

/**
 * Compute per-component fleet version distribution across reachable bots of the same type.
 */
export function buildFwFleetDistributions(bot, reachableSameType, expectedFwMap = {}) {
  const items = bot?.fw_items || [];
  const totalBots = reachableSameType.length;
  const byComponent = new Map();

  for (const it of items) {
    const comp = it.component;
    const fwCol = FW_VERSIONS_PREFIX + comp;
    const legacyCol = 'app_' + comp.toLowerCase().replace(/-/g, '_');
    const counts = new Map();

    for (const peer of reachableSameType) {
      if (peer.fw_status === 'unreadable') continue;
      const raw = peer.raw_row?.[fwCol] ?? peer.raw_row?.[legacyCol];
      const ver = raw !== undefined && raw !== null && String(raw).trim() !== ''
        ? String(raw).trim()
        : 'not installed';
      counts.set(ver, (counts.get(ver) || 0) + 1);
    }

    const thisRaw = bot.raw_row?.[fwCol] ?? bot.raw_row?.[legacyCol];
    const thisVer = thisRaw !== undefined && thisRaw !== null && String(thisRaw).trim() !== ''
      ? String(thisRaw).trim()
      : 'not installed';

    const expRaw = expectedFwMap[comp];
    const expNorm = expRaw === 'absent' ? 'not installed' : expRaw;

    const totalReadable = [...counts.values()].reduce((a, b) => a + b, 0);
    const segments = [...counts.entries()]
      .map(([version, count]) => ({
        version,
        count,
        pct: totalReadable > 0 ? (count / totalReadable) * 100 : 0,
        isThisBot: version === thisVer,
        isBaseline: expNorm !== undefined ? version === expNorm : false,
      }))
      .sort((a, b) => {
        if (a.isThisBot !== b.isThisBot) return a.isThisBot ? -1 : 1;
        if (b.count !== a.count) return b.count - a.count;
        return a.version.localeCompare(b.version);
      });

    byComponent.set(comp, {
      component: comp,
      thisVersion: thisVer,
      thisCount: counts.get(thisVer) || 0,
      totalReadable,
      segments,
    });
  }

  // Overall fleet FW compliance summary for same type
  let matchAll = 0;
  let differs = 0;
  let unreadable = 0;
  for (const peer of reachableSameType) {
    if (peer.fw_status === 'unreadable') unreadable++;
    else if (peer.fw_status === 'match') matchAll++;
    else differs++;
  }
  const overallSegments = [
    { key: 'match', label: 'All match baseline', count: matchAll, tone: 'ok', isThisBot: bot?.fw_status === 'match' },
    { key: 'differs', label: 'Has FW mismatch/missing', count: differs, tone: 'bad', isThisBot: bot?.fw_status === 'differs' || bot?.fw_status === 'unknown' },
    { key: 'unreadable', label: 'Unreadable', count: unreadable, tone: 'warn', isThisBot: bot?.fw_status === 'unreadable' },
  ].filter((s) => s.count > 0 || s.isThisBot).map((s) => ({
    ...s,
    pct: totalBots > 0 ? (s.count / totalBots) * 100 : 0,
  }));

  return { byComponent, overallSegments, totalBots };
}

function mostCommonNonMissing(values) {
  const counts = new Map();
  for (const v of values) {
    if (v === 'missing') continue;
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  let best = null;
  let bestCount = -1;
  for (const [val, cnt] of [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    if (cnt > bestCount) {
      bestCount = cnt;
      best = val;
    }
  }
  return best;
}

/**
 * Build fleet distribution bar charts for tracked config values (lidar, camera distance, obs_error_time, speeds).
 */
export function buildConfigDistributions(bot, reachableSameType, fwBaselineCtx = null, expectedByType = null, extraColumns = []) {
  const camExp = expectedByType?.VTM?.cameraRecheck || { enable: '0', position: '700', threshold: '25' };
  const CAM_RECHECK_EXPECTED = {
    'fw.system.nav.config.enable_camera_recheck': String(camExp.enable ?? '0'),
    'fw.system.nav.config.camera_recheck_position': String(camExp.position ?? '700'),
    'fw.system.nav.config.camera_recheck_threshold': String(camExp.threshold ?? '25'),
  };

  const extraList = normalizeExtraColumns(extraColumns);
  const extraByKey = new Map(extraList.map((e) => [e.key, e]));

  const baseTracked = [
    { key: HTM_SPEED_COL, label: 'M5FBOOTS forward_top_speed (m/s)', group: 'Speed' },
    { key: VTM_SPEED_COL, label: 'C56BOOTS forward_top_speed (m/s)', group: 'Speed' },
    { key: 'fw.hardware.basic.camera_to_back_pack_distance', label: 'camera_to_back_pack_distance', group: 'Config' },
    { key: 'fw.system.nav.config.enable_camera_recheck', label: 'enable_camera_recheck', group: 'Config' },
    { key: 'fw.system.nav.config.camera_recheck_position', label: 'camera_recheck_position', group: 'Config' },
    { key: 'fw.system.nav.config.camera_recheck_threshold', label: 'camera_recheck_threshold', group: 'Config' },
    { key: 'fw.system.nav.config.barrier_params.obs_error_time', label: 'obs_error_time', group: 'Config' },
    ...AXES.map((a) => ({ key: `fw.hardware.sensors.lidar.lidar[0].sensor_pos.${a}`, label: `Lidar 0 ${a}`, group: 'Lidar 0' })),
    ...AXES.map((a) => ({ key: `fw.hardware.sensors.lidar.lidar[1].sensor_pos.${a}`, label: `Lidar 1 ${a}`, group: 'Lidar 1' })),
  ];

  // Include any additional speed.* columns present in fleet
  const seenKeys = new Set(baseTracked.map((t) => t.key));
  for (const peer of [bot, ...reachableSameType]) {
    if (!peer?.raw_row) continue;
    for (const k of Object.keys(peer.raw_row)) {
      if (k.startsWith('speed.') && !k.endsWith('_error') && !k.endsWith('_dir') && !seenKeys.has(k)) {
        const exCfg = extraByKey.get(k);
        if (exCfg && !exCfg.show.includes('drawer')) continue;
        seenKeys.add(k);
        const parts = k.split('.');
        baseTracked.push({ key: k, label: parts.slice(-2).join('.'), group: 'Speed' });
      }
    }
  }

  for (const ex of extraList) {
    if (!ex.show.includes('drawer')) continue;
    if (seenKeys.has(ex.key)) {
      const existing = baseTracked.find((t) => t.key === ex.key);
      if (existing) {
        if (ex.label) {
          existing.label = ex.label;
          existing.customLabel = true;
        }
        if (ex.expected) existing.expectedValue = ex.expected;
      }
    } else {
      seenKeys.add(ex.key);
      baseTracked.push({
        key: ex.key,
        label: ex.label || getColumnMeta(ex.key, { activeType: bot?.type }).label,
        customLabel: Boolean(ex.label),
        group: 'Extra',
        expectedValue: ex.expected || null,
      });
    }
  }

  const sameNumOrStr = (a, b) => {
    if (a === b) return true;
    const na = Number(a);
    const nb = Number(b);
    return Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '' && na === nb;
  };

  const metrics = [];
  for (const item of baseTracked) {
    if (bot?.type && !isColumnApplicableToType(item.key, bot.type, fwBaselineCtx)) continue;
    const isCamRecheck = item.key in CAM_RECHECK_EXPECTED;
    const missingText = isCamRecheck ? 'not reported' : 'missing';
    const rawPeerVals = reachableSameType.map((p) => displayVal(p.raw_row?.[item.key]));
    const peerVals = isCamRecheck ? rawPeerVals.map((v) => (v === 'missing' ? 'not reported' : v)) : rawPeerVals;
    const rawBotVal = displayVal(bot?.raw_row?.[item.key]);
    const botVal = isCamRecheck && rawBotVal === 'missing' ? 'not reported' : rawBotVal;
    const hasAnyValue = isCamRecheck || botVal !== missingText || peerVals.some((v) => v !== missingText);
    if (!hasAnyValue) continue;

    const counts = new Map();
    for (const v of peerVals) {
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    const modeValue = mostCommonNonMissing(rawPeerVals);
    const expectedValue = isCamRecheck ? CAM_RECHECK_EXPECTED[item.key] : (item.expectedValue || null);
    const totalPeers = reachableSameType.length;
    const maxCount = Math.max(1, ...counts.values());

    let status = 'ok';
    if (expectedValue !== null) {
      if (botVal === missingText) status = isCamRecheck ? 'not_reported' : 'missing';
      else if (!sameNumOrStr(botVal, expectedValue)) status = 'bad';
    } else {
      if (botVal === 'missing') status = 'missing';
      else if (modeValue !== null && botVal !== modeValue) status = 'differs';
    }

    const bars = [...counts.entries()]
      .sort((a, b) => {
        if (a[0] === missingText && b[0] !== missingText) return 1;
        if (b[0] === missingText && a[0] !== missingText) return -1;
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0], undefined, { numeric: true });
      })
      .map(([val, cnt]) => ({
        value: val,
        count: cnt,
        pctOfMax: (cnt / maxCount) * 100,
        pctOfFleet: totalPeers > 0 ? (cnt / totalPeers) * 100 : 0,
        isThisBot: val === botVal,
        isMode: expectedValue !== null ? sameNumOrStr(val, expectedValue) : (modeValue !== null && val === modeValue),
      }));

    metrics.push({
      key: item.key,
      label: item.customLabel ? item.label : labelForType(item.label, bot?.type),
      group: item.group,
      botValue: botVal,
      modeValue: modeValue ?? missingText,
      expectedValue,
      status,
      totalPeers,
      bars,
    });
  }

  return metrics;
}

/**
 * Extract Lidar 0 and Lidar 1 6-DoF values plus fleet-mode comparison.
 */
export function extractLidarData(bot, reachableSameType) {
  const buildSensor = (idx) => {
    const sampleKey = `fw.hardware.sensors.lidar.lidar[${idx}].sensor_pos.tx`;
    const applicable = !bot?.type || isColumnApplicableToType(sampleKey, bot.type);
    const axes = AXES.map((axis) => {
      const key = `fw.hardware.sensors.lidar.lidar[${idx}].sensor_pos.${axis}`;
      const raw = displayVal(bot?.raw_row?.[key]);
      const num = safeNum(bot?.raw_row?.[key]);
      const peerMode = mostCommonNonMissing(reachableSameType.map((p) => displayVal(p.raw_row?.[key])));
      const differs = raw !== 'missing' && peerMode !== null && raw !== peerMode;
      return { axis, key, raw, num, peerMode: peerMode ?? 'missing', differs };
    });
    const hasAnyValue = axes.some((a) => a.raw !== 'missing');
    const anyPeerHas = reachableSameType.some((p) =>
      AXES.some((axis) => !isMissingVal(p.raw_row?.[`fw.hardware.sensors.lidar.lidar[${idx}].sensor_pos.${axis}`]))
    );
    const byAxis = Object.fromEntries(axes.map((a) => [a.axis, a]));
    const canPlot = byAxis.tx.num !== null && byAxis.ty.num !== null;
    return {
      index: idx,
      label: `Lidar ${idx}`,
      presentOnType: applicable && (hasAnyValue || anyPeerHas || idx === 0),
      hasAnyValue,
      canPlot,
      axes,
      byAxis,
      anyDiffers: axes.some((a) => a.differs),
    };
  };

  return [buildSensor(0), buildSensor(1)].filter((s) => s.presentOnType);
}

/**
 * Parse system health: cpu_temp_c, memory, disk mounts ("used/total (77%)"), and any other numeric sys.* fields.
 */
export function parseSystemHealth(bot, thresholds = { diskPct: 85, ramPct: 85, cpuTempWarn: 60, cpuTempCrit: 75 }) {
  const raw = bot?.raw_row || {};
  const cpuTemp = safeNum(raw['sys.cpu_temp_c']);
  const cpuWarn = Number(thresholds?.cpuTempWarn) || 60;
  const cpuCrit = Number(thresholds?.cpuTempCrit) || 75;
  let cpuTone = 'unk';
  let cpuStatus = 'missing';
  if (cpuTemp !== null) {
    if (cpuTemp < cpuWarn) {
      cpuTone = 'ok';
      cpuStatus = `Normal (<${cpuWarn}°C)`;
    } else if (cpuTemp <= cpuCrit) {
      cpuTone = 'warn';
      cpuStatus = `Warm (${cpuWarn}–${cpuCrit}°C)`;
    } else {
      cpuTone = 'bad';
      cpuStatus = `Hot (>${cpuCrit}°C)`;
    }
  }

  const diskThresh = Number(thresholds?.diskPct) || 85;
  const ramThresh = Number(thresholds?.ramPct) || 85;

  const memRaw = raw['sys.mem_used_pct'];
  const memMatch = typeof memRaw === 'string' ? /([^\s()]+?\/[^\s()]+?)\s*\((\d+(?:\.\d+)?)%\)/.exec(memRaw) : null;
  const memPct = memMatch ? Number(memMatch[2]) : safeNum(memRaw);
  const memDetail = memMatch ? memMatch[1] : null;
  const memTone = memPct === null ? 'unk' : (memPct > ramThresh ? 'bad' : 'ok');

  // Parse disk mounts from sys.disk_all ("/=8.8G/12G(78%) /app=991M/5.0G(20%) ...")
  const diskBars = [];
  const diskAllRaw = raw['sys.disk_all'];
  if (!isMissingVal(diskAllRaw)) {
    const str = String(diskAllRaw).trim();
    const re = /(?:([^\s=]+)=)?([^\s()]+?\/[^\s()]+?)\s*\((\d+(?:\.\d+)?)%\)/g;
    let m;
    while ((m = re.exec(str)) !== null) {
      const mount = m[1] || `Disk ${diskBars.length + 1}`;
      const usedTotal = m[2];
      const pct = Number(m[3]);
      if (Number.isFinite(pct)) {
        const tone = pct >= 95 ? 'bad' : (pct > diskThresh ? 'warn' : 'ok');
        diskBars.push({ label: `Disk ${mount}`, usedTotal, pct, tone });
      }
    }
  }
  // Fallback to sys.disk_root if sys.disk_all yielded nothing
  if (diskBars.length === 0 && !isMissingVal(raw['sys.disk_root'])) {
    const r = String(raw['sys.disk_root']).trim();
    const useM = /use=(\d+(?:\.\d+)?)%/.exec(r);
    const usedM = /used=([^\s]+)/.exec(r);
    const sizeM = /size=([^\s]+)/.exec(r);
    if (useM) {
      const pct = Number(useM[1]);
      const tone = pct >= 95 ? 'bad' : (pct > diskThresh ? 'warn' : 'ok');
      diskBars.push({
        label: 'Disk /',
        usedTotal: usedM && sizeM ? `${usedM[1]}/${sizeM[1]}` : r,
        pct,
        tone,
      });
    }
  }

  // Scan any other numeric or "used/total (pct%)" sys.* values
  const handled = new Set(['sys.cpu_temp_c', 'sys.mem_used_pct', 'sys.disk_all', 'sys.disk_root', 'sys.uptime']);
  const otherNumeric = [];
  for (const [k, v] of Object.entries(raw).sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!k.startsWith('sys.') || handled.has(k)) continue;
    const str = isMissingVal(v) ? null : String(v).trim();
    if (!str) continue;
    const parsedRatio = /([^\s()]+?\/[^\s()]+?)\s*\((\d+(?:\.\d+)?)%\)/.exec(str);
    if (parsedRatio) {
      const pct = Number(parsedRatio[2]);
      otherNumeric.push({
        key: k,
        label: k.slice(4),
        isPct: true,
        pct,
        display: `${parsedRatio[1]} (${pct}%)`,
        tone: pct >= 90 ? 'bad' : (pct >= 75 ? 'warn' : 'ok'),
      });
      continue;
    }
    const pctOnly = /^(\d+(?:\.\d+)?)%$/.exec(str);
    if (pctOnly) {
      const pct = Number(pctOnly[1]);
      otherNumeric.push({
        key: k,
        label: k.slice(4),
        isPct: true,
        pct,
        display: `${pct}%`,
        tone: pct >= 90 ? 'bad' : (pct >= 75 ? 'warn' : 'ok'),
      });
      continue;
    }
    const n = safeNum(str);
    if (n !== null) {
      otherNumeric.push({
        key: k,
        label: k.slice(4),
        isPct: false,
        value: n,
        display: String(n),
        tone: 'info',
      });
    }
  }

  return {
    cpuTemp,
    cpuTone,
    cpuStatus,
    memPct,
    memDetail,
    memTone,
    ramThresh,
    diskThresh,
    diskBars,
    otherNumeric,
    uptime: displayVal(raw['sys.uptime']),
  };
}

/**
 * Extract Map and PLC chips and compare against most common values in reachable same-type fleet.
 */
export function extractMapAndPlc(bot, reachableSameType) {
  const fields = [
    { key: 'map_group', label: 'map_group', group: 'Map', compareFleet: true },
    { key: 'map_status', label: 'map_status', group: 'Map', compareFleet: true },
    { key: 'map_md5', label: 'map_md5', group: 'Map', compareFleet: true },
    { key: 'map_modified', label: 'map_modified', group: 'Map', compareFleet: false },
    { key: 'map_size_bytes', label: 'map_size_bytes', group: 'Map', compareFleet: true },
    { key: 'plc_configured', label: 'plc_configured', group: 'PLC', compareFleet: true },
    { key: 'plc_ab_master_ip', label: 'plc_ab_master_ip', group: 'PLC', compareFleet: true },
  ];

  const chips = fields.map((f) => {
    const val = displayVal(bot?.raw_row?.[f.key] ?? bot?.[f.key]);
    const peerVals = reachableSameType.map((p) => displayVal(p.raw_row?.[f.key] ?? p[f.key]));
    const mode = f.compareFleet ? mostCommonNonMissing(peerVals) : null;
    const isMissing = val === 'missing';
    const differsFromFleet = f.compareFleet && !isMissing && mode !== null && val !== mode;
    return {
      ...f,
      value: val,
      fleetMode: mode ?? 'missing',
      isMissing,
      differsFromFleet,
    };
  });

  return {
    mapChips: chips.filter((c) => c.group === 'Map'),
    plcChips: chips.filter((c) => c.group === 'PLC'),
    anyDiffers: chips.some((c) => c.differsFromFleet),
    anyMissing: chips.some((c) => c.isMissing),
  };
}

/**
 * Build status blocks and consecutive import diffs for Section 9 (History).
 */
export function buildBotHistoryView(historyItems = []) {
  if (!Array.isArray(historyItems) || historyItems.length <= 1) {
    return { hasHistory: false, blocks: [], transitions: [] };
  }

  const blocks = historyItems.slice(-24).map((h) => {
    const rec = h.record || {};
    const dead = rec.bot_status === 'dead_bot' || rec.vda_version === 'dead_bot';
    const rawStatus = dead ? 'dead_bot' : (rec.bot_status ? String(rec.bot_status).trim() : 'missing');
    const low = rawStatus.toLowerCase();
    let tone = 'unk';
    if (low === 'ready') tone = 'ok';
    else if (low === 'processing') tone = 'warn';
    else if (low === 'error' || low === 'dead_bot') tone = 'bad';
    return {
      importId: h.import.id,
      fileName: h.import.fileName,
      createdAt: h.import.createdAt,
      status: rawStatus,
      tone,
      vda: displayVal(rec.vda_version),
    };
  });

  const transitions = [];
  for (let i = 1; i < historyItems.length; i++) {
    const prev = historyItems[i - 1];
    const next = historyItems[i];
    const changes = diffBot(prev.record || {}, next.record || {}, { htm: {}, vtm: {} }, []);
    const prevStatus = displayVal(prev.record?.bot_status);
    const nextStatus = displayVal(next.record?.bot_status);
    const hasReachability = changes.some((c) => c.key === 'reachability');
    if (prevStatus !== nextStatus && !hasReachability) {
      changes.unshift({
        key: 'bot_status',
        label: 'bot_status',
        kind: 'status',
        from: prevStatus,
        to: nextStatus,
      });
    }
    if (changes.length > 0) {
      transitions.push({
        fromImport: prev.import,
        toImport: next.import,
        changes,
      });
    }
  }
  transitions.reverse();

  return {
    hasHistory: true,
    blocks,
    transitions,
  };
}
