import { HTM_SPEED_COL, VTM_SPEED_COL } from './constants.js';

export const NOT_REPORTED = 'not reported';
export const LIDAR_AXES = ['rx', 'ry', 'rz', 'tx', 'ty', 'tz'];

export const OBS_ERROR_KEY = 'fw.system.nav.config.barrier_params.obs_error_time';
export const CAM_DIST_KEY = 'fw.hardware.basic.camera_to_back_pack_distance';
export const CAM_RECHECK_KEY = 'fw.system.nav.config.enable_camera_recheck';
export const CAM_RECHECK_POS_KEY = 'fw.system.nav.config.camera_recheck_position';
export const CAM_RECHECK_THRESH_KEY = 'fw.system.nav.config.camera_recheck_threshold';
export const DISK_ALL_KEY = 'sys.disk_all';
export const DISK_ROOT_KEY = 'sys.disk_root';
export const MEM_USED_KEY = 'sys.mem_used_pct';

export const DEFAULT_VTM_RECHECK_EXPECTED = {
  enable: '0',
  position: '700',
  threshold: '25',
};

export function compareBotIds(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const na = /^\d+$/.test(sa) ? Number(sa) : null;
  const nb = /^\d+$/.test(sb) ? Number(sb) : null;
  if (na !== null && nb !== null) return na - nb;
  if (na !== null) return -1;
  if (nb !== null) return 1;
  return sa.localeCompare(sb, undefined, { numeric: true });
}

export function isRealField(val) {
  if (val === undefined || val === null) return false;
  const s = String(val).trim();
  if (!s) return false;
  const low = s.toLowerCase();
  if (low === 'unknown' || low === 'dead_bot' || low === 'n/a' || low.startsWith('error:')) return false;
  return true;
}

export function cleanFieldValue(val) {
  return isRealField(val) ? String(val).trim() : null;
}

export function numFieldValue(val) {
  const s = cleanFieldValue(val);
  if (s === null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function sameDiscreteValue(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  const sa = String(a).trim();
  const sb = String(b).trim();
  if (sa === sb) return true;
  if (!sa || !sb) return false;
  const na = Number(sa);
  const nb = Number(sb);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

export function normalizeDiscreteNumStr(val) {
  const s = cleanFieldValue(val);
  if (s === null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? String(n) : s;
}

export function parseDiskRootPct(rawDiskRoot) {
  const s = cleanFieldValue(rawDiskRoot);
  if (s === null) return null;
  const m = /use=(\d+(?:\.\d+)?)%/.exec(s);
  if (m) {
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : null;
  }
  const direct = Number(s.replace(/%$/, ''));
  return Number.isFinite(direct) ? direct : null;
}

const PCT_ALL_RE = /\((\d+(?:\.\d+)?)%\)/g;

export function parseDiskMaxPct(diskAll, diskRoot) {
  const s = cleanFieldValue(diskAll);
  if (s !== null) {
    const matches = [];
    PCT_ALL_RE.lastIndex = 0;
    let m;
    while ((m = PCT_ALL_RE.exec(s)) !== null) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) matches.push(n);
    }
    if (matches.length) return Math.max(...matches);
  }
  return parseDiskRootPct(diskRoot);
}

export function lidarKeysFor(sensorIdx) {
  return LIDAR_AXES.map((a) => `fw.hardware.sensors.lidar.lidar[${sensorIdx}].sensor_pos.${a}`);
}

export function lidarTupleForBot(botOrRaw, sensorIdx) {
  const raw = rawRowOf(botOrRaw);
  const vals = [];
  for (const k of lidarKeysFor(sensorIdx)) {
    const v = cleanFieldValue(raw[k]);
    if (v === null) return null;
    vals.push(v);
  }
  return vals.join(', ');
}

export function hasAnyKeyInBots(bots, keys) {
  for (const b of bots) {
    const raw = rawRowOf(b);
    for (const k of keys) {
      if (raw[k] !== undefined && String(raw[k]).trim() !== '') return true;
    }
  }
  return false;
}

export function rawRowOf(botOrRaw) {
  if (botOrRaw && typeof botOrRaw === 'object' && 'raw_row' in botOrRaw) {
    return botOrRaw.raw_row || {};
  }
  return botOrRaw || {};
}

export function mostCommonValue(values) {
  const counts = new Map();
  let best = null;
  let bestCount = -1;
  for (const v of values) {
    const c = (counts.get(v) || 0) + 1;
    counts.set(v, c);
    if (c > bestCount) {
      bestCount = c;
      best = v;
    }
  }
  return best;
}

/**
 * Classify a reachable bot's time health into `correct`, `wrong`, or `not_reported`
 * using `ntp_synced` and `|time_drift_sec| <= toleranceSec`.
 */
export function classifyBotTime(botOrRaw, { toleranceSec = 60, requireNtp = true } = {}) {
  const raw = rawRowOf(botOrRaw);
  const drift = numFieldValue(raw?.time_drift_sec);
  const ntpRaw = cleanFieldValue(raw?.ntp_synced);
  const ntpNorm = ntpRaw ? ntpRaw.toLowerCase() : null;
  const tol = Number.isFinite(Number(toleranceSec)) && Number(toleranceSec) >= 0 ? Number(toleranceSec) : 60;
  const reqNtp = requireNtp !== false;

  if ((reqNtp && ntpNorm === 'no') || (drift !== null && Math.abs(drift) > tol)) {
    return { status: 'wrong', drift, ntp: ntpNorm, ntpRaw };
  }
  if (drift === null || (reqNtp && ntpNorm !== 'yes')) {
    return { status: 'not_reported', drift, ntp: ntpNorm, ntpRaw };
  }
  return { status: 'correct', drift, ntp: ntpNorm, ntpRaw };
}

export function evalBotVda(bot, expectedVda) {
  const raw = rawRowOf(bot);
  const actual = cleanFieldValue(bot?.vda_version ?? raw?.vda_version);
  const exp = cleanFieldValue(expectedVda);
  if (actual === null) {
    return { status: 'not_reported', actual: 'unknown', expected: exp || '', detail: 'VDA version missing' };
  }
  if (!exp) {
    return { status: 'not_reported', actual, expected: '', detail: 'No expected VDA configured' };
  }
  if (actual === exp) {
    return { status: 'ok', actual, expected: exp, detail: `Matches expected ${exp}` };
  }
  return { status: 'fail', actual, expected: exp, detail: `Running ${actual}, expected ${exp}` };
}

export function evalBotFw(bot) {
  if (bot?.fw_status === 'match') {
    return { status: 'ok', detail: 'All FW components match' };
  }
  if (bot?.fw_status === 'differs') {
    const cnt = bot?.fw_diff_count || (bot?.fw_wrong_diffs?.length ?? 1);
    return { status: 'fail', detail: `${cnt} FW component(s) differ` };
  }
  return { status: 'not_reported', detail: bot?.fw_status === 'unreadable' ? 'Firmware unreadable' : 'FW component missing' };
}

export function evalBotSpeed(bot, { speedCol, speedPrimary = null, speedTolerance = 0, speedExtras = [] } = {}) {
  const raw = rawRowOf(bot);
  const primaryVal = bot?.forward_top_speed !== undefined && bot?.forward_top_speed !== null
    ? bot.forward_top_speed
    : numFieldValue(raw?.[speedCol]);
  const expP = speedPrimary !== null && speedPrimary !== undefined && speedPrimary !== '' && Number.isFinite(Number(speedPrimary))
    ? Number(speedPrimary)
    : null;
  const tol = Number.isFinite(Number(speedTolerance)) && Number(speedTolerance) >= 0 ? Number(speedTolerance) : 0;

  const diffs = [];
  let missing = false;
  if (expP !== null) {
    if (primaryVal === null) missing = true;
    else if (Math.abs(primaryVal - expP) > tol) {
      diffs.push({
        field: 'forward_top_speed',
        actual: `${primaryVal}`,
        expected: `${expP}${tol ? ` ±${tol}` : ''}`,
      });
    }
  }
  for (const ex of speedExtras || []) {
    const expVal = numFieldValue(ex?.expected);
    if (expVal === null) continue;
    const actVal = numFieldValue(raw?.[ex.column]);
    const exTol = Number.isFinite(Number(ex?.tolerance)) ? Number(ex.tolerance) : 0;
    if (actVal === null) missing = true;
    else if (Math.abs(actVal - expVal) > exTol) {
      diffs.push({
        field: String(ex.column).split('.').pop(),
        actual: `${actVal}`,
        expected: `${expVal}${exTol ? ` ±${exTol}` : ''}`,
      });
    }
  }

  if (diffs.length > 0) {
    return {
      status: 'fail',
      diffs,
      actual: primaryVal,
      expected: expP,
      detail: `Speed ${diffs.map((d) => `${d.field}=${d.actual} (exp ${d.expected})`).join(', ')}`,
    };
  }
  if (missing || primaryVal === null) {
    return { status: 'not_reported', diffs: [], actual: null, expected: expP, detail: 'Speed value missing' };
  }
  return {
    status: 'ok',
    diffs: [],
    actual: primaryVal,
    expected: expP ?? primaryVal,
    detail: `Speed ${primaryVal} m/s matches`,
  };
}

export function evalBotTime(bot, { toleranceSec = 60, requireNtp = true } = {}) {
  const res = classifyBotTime(bot, { toleranceSec, requireNtp });
  if (res.status === 'correct') {
    return { ...res, status: 'ok', detail: `Drift ${res.drift}s, NTP ${res.ntp}` };
  }
  if (res.status === 'wrong') {
    const tol = Number.isFinite(Number(toleranceSec)) && Number(toleranceSec) >= 0 ? Number(toleranceSec) : 60;
    const reason = res.drift !== null && Math.abs(res.drift) > tol
      ? `Drift ${res.drift > 0 ? `+${res.drift}` : res.drift}s (> ±${tol}s)`
      : `NTP ${res.ntp || 'missing'}`;
    return { ...res, status: 'fail', detail: reason };
  }
  return { ...res, status: 'not_reported', detail: 'Time drift or NTP sync not reported' };
}

export function evalBotDiskRam(bot, { diskThresh = 85, ramThresh = 85, hasDisk = true, hasRam = true } = {}) {
  const raw = rawRowOf(bot);
  const disk = parseDiskMaxPct(raw?.[DISK_ALL_KEY], raw?.[DISK_ROOT_KEY]);
  const ram = numFieldValue(raw?.[MEM_USED_KEY]);
  const dLim = Number.isFinite(Number(diskThresh)) && Number(diskThresh) > 0 ? Number(diskThresh) : 85;
  const rLim = Number.isFinite(Number(ramThresh)) && Number(ramThresh) > 0 ? Number(ramThresh) : 85;
  const diskOver = disk !== null && disk > dLim;
  const ramOver = ram !== null && ram > rLim;

  if (diskOver || ramOver) {
    const parts = [];
    if (diskOver) parts.push(`Disk ${Math.round(disk)}%`);
    if (ramOver) parts.push(`RAM ${ram.toFixed(1)}%`);
    return {
      status: 'fail',
      disk,
      ram,
      diskOver,
      ramOver,
      detail: `${parts.join(' · ')} > limit`,
    };
  }
  if ((disk === null && ram === null) || (hasDisk && disk === null) || (hasRam && ram === null)) {
    return { status: 'not_reported', disk, ram, diskOver: false, ramOver: false, detail: 'Disk or RAM telemetry missing' };
  }
  return { status: 'ok', disk, ram, diskOver: false, ramOver: false, detail: 'Disk & RAM within limits' };
}

export function evalBotPlc(bot, expectedPlcIp = '10.70.0.76') {
  const raw = rawRowOf(bot);
  const expIp = expectedPlcIp !== undefined && expectedPlcIp !== null ? String(expectedPlcIp).trim() : '';
  const ipClean = cleanFieldValue(raw?.plc_ab_master_ip) || '';
  const cfgClean = (cleanFieldValue(raw?.plc_configured) || '').toLowerCase();

  if (!expIp) {
    return { status: 'ok', plcStatus: 'yes', ipTrim: ipClean, detail: 'PLC check disabled in baseline' };
  }
  if (ipClean === expIp) {
    return { status: 'ok', plcStatus: 'yes', ipTrim: ipClean, detail: `PLC IP matches ${expIp}` };
  }
  if (!ipClean && !cfgClean) {
    return { status: 'not_reported', plcStatus: 'unknown', ipTrim: ipClean, detail: 'PLC IP unknown or empty' };
  }
  return {
    status: 'fail',
    plcStatus: 'no',
    ipTrim: ipClean,
    detail: `PLC IP ${ipClean || 'empty'} != ${expIp}`,
  };
}

export function evalBotMap(bot, { mapMd5 = '', mapGroup = '' } = {}) {
  const raw = rawRowOf(bot);
  const st = cleanFieldValue(raw?.map_status);
  const grp = cleanFieldValue(raw?.map_group);
  const md5 = cleanFieldValue(raw?.map_md5);
  const expMd5 = cleanFieldValue(mapMd5);
  const expGrp = cleanFieldValue(mapGroup);

  if (st === null && grp === null && md5 === null) {
    return { status: 'not_reported', detail: 'Map telemetry missing' };
  }
  if (st === null) {
    return { status: 'not_reported', detail: 'map_status unknown' };
  }
  if (st.toLowerCase() !== 'ok') {
    return { status: 'fail', detail: `map_status = ${st}` };
  }
  if ((expMd5 && md5 === null) || (expGrp && grp === null)) {
    return { status: 'not_reported', detail: 'Map MD5 or group missing' };
  }
  const md5Mismatch = Boolean(expMd5) && md5 !== expMd5;
  const grpMismatch = Boolean(expGrp) && grp !== expGrp;
  if (md5Mismatch || grpMismatch) {
    return {
      status: 'fail',
      detail: md5Mismatch ? `Map MD5 ${md5} != ${expMd5}` : `Map group ${grp} != ${expGrp}`,
    };
  }
  return { status: 'ok', detail: `Map matches (${grp || 'ok'})` };
}

export function evalBotDiscrete(bot, colKey, expectedValue, { normalizeNum = false } = {}) {
  const raw = rawRowOf(bot);
  const val = normalizeNum ? normalizeDiscreteNumStr(raw?.[colKey]) : cleanFieldValue(raw?.[colKey]);
  if (val === null) {
    return { status: 'not_reported', value: null, expected: expectedValue ?? null, detail: 'Not reported' };
  }
  if (expectedValue !== null && expectedValue !== undefined && expectedValue !== '' && !sameDiscreteValue(val, expectedValue)) {
    return { status: 'fail', value: val, expected: String(expectedValue), detail: `Has ${val}, expected ${expectedValue}` };
  }
  return { status: 'ok', value: val, expected: expectedValue ?? val, detail: `Matches ${expectedValue ?? val}` };
}

export function evalBotCamRecheck(
  bot,
  expected = DEFAULT_VTM_RECHECK_EXPECTED,
  presence = { hasEnable: true, hasPos: true, hasThresh: true }
) {
  const raw = rawRowOf(bot);
  const expEn = String(expected?.enable ?? DEFAULT_VTM_RECHECK_EXPECTED.enable).trim() || DEFAULT_VTM_RECHECK_EXPECTED.enable;
  const expPos = String(expected?.position ?? DEFAULT_VTM_RECHECK_EXPECTED.position).trim() || DEFAULT_VTM_RECHECK_EXPECTED.position;
  const expThresh = String(expected?.threshold ?? DEFAULT_VTM_RECHECK_EXPECTED.threshold).trim() || DEFAULT_VTM_RECHECK_EXPECTED.threshold;

  if (!presence.hasEnable && !presence.hasPos && !presence.hasThresh) {
    return { status: 'not_reported', detail: 'Camera recheck not reported' };
  }

  const enVal = normalizeDiscreteNumStr(raw?.[CAM_RECHECK_KEY]);
  const posVal = normalizeDiscreteNumStr(raw?.[CAM_RECHECK_POS_KEY]);
  const threshVal = normalizeDiscreteNumStr(raw?.[CAM_RECHECK_THRESH_KEY]);

  const diffs = [];
  if (presence.hasEnable && enVal !== null && !sameDiscreteValue(enVal, expEn)) {
    diffs.push(`enable=${enVal} (exp ${expEn})`);
  }
  if (presence.hasPos && posVal !== null && !sameDiscreteValue(posVal, expPos)) {
    diffs.push(`pos=${posVal} (exp ${expPos})`);
  }
  if (presence.hasThresh && threshVal !== null && !sameDiscreteValue(threshVal, expThresh)) {
    diffs.push(`thresh=${threshVal} (exp ${expThresh})`);
  }
  if (diffs.length > 0) {
    return { status: 'fail', detail: diffs.join(', ') };
  }

  if (
    (presence.hasEnable && enVal === null) ||
    (presence.hasPos && posVal === null) ||
    (presence.hasThresh && threshVal === null)
  ) {
    return { status: 'not_reported', detail: 'Camera recheck value missing' };
  }

  return { status: 'ok', detail: `Matches expected (${expEn})` };
}

export function evalBotLidar(bot, lidarSummaryList = []) {
  const activeSensors = (lidarSummaryList || []).filter((s) => !s.missingAll && s.majority !== null);
  if (activeSensors.length === 0) {
    return { status: 'not_reported', detail: 'Lidar data not reported' };
  }

  const diffSensors = [];
  let hasMissing = false;
  for (const s of activeSensors) {
    const t = lidarTupleForBot(bot, s.index);
    if (t === null) {
      hasMissing = true;
    } else if (t !== s.majority) {
      diffSensors.push(`lidar[${s.index}]`);
    }
  }
  if (diffSensors.length > 0) {
    return { status: 'fail', detail: `${diffSensors.join(', ')} differs from usual` };
  }
  if (hasMissing) {
    return { status: 'not_reported', detail: 'Lidar axis missing' };
  }
  return { status: 'ok', detail: 'Matches fleet usual' };
}

export function healthCardDomId(typeFilter, cardKey) {
  return `health-card-${typeFilter}-${cardKey}`;
}

export const HEALTH_CHECK_DEFS = {
  HTM: [
    { key: 'vda', label: 'VDA', cardKey: 'vda', spotlightCols: ['vda_version'] },
    { key: 'fw', label: 'FW', cardKey: 'fw', spotlightCols: ['fw_differs'] },
    { key: 'lidar', label: 'Lidar', cardKey: 'lidar', spotlightCols: lidarKeysFor(0) },
    { key: 'map', label: 'Map', cardKey: 'map', spotlightCols: ['map_group', 'map_md5', 'map_status'] },
    { key: 'speed', label: 'Speed', cardKey: 'speed', spotlightCols: ['forward_top_speed'] },
    { key: 'diskRam', label: 'Disk/RAM', cardKey: 'disk-ram', spotlightCols: ['disk_use', 'ram_use'] },
    { key: 'plc', label: 'PLC', cardKey: 'plc', spotlightCols: ['plc_status', 'plc_ab_master_ip'] },
    { key: 'obsError', label: 'Obstacle error time', cardKey: 'obs-error', spotlightCols: [OBS_ERROR_KEY] },
    { key: 'time', label: 'Time of bot', cardKey: 'time', spotlightCols: ['bot_time_local', 'time_drift_sec', 'ntp_synced'] },
  ],
  VTM: [
    { key: 'vda', label: 'VDA', cardKey: 'vda', spotlightCols: ['vda_version'] },
    { key: 'fw', label: 'FW', cardKey: 'fw', spotlightCols: ['fw_differs'] },
    { key: 'speed', label: 'Speed', cardKey: 'speed', spotlightCols: ['forward_top_speed'] },
    { key: 'time', label: 'Time', cardKey: 'time', spotlightCols: ['bot_time_local', 'time_drift_sec', 'ntp_synced'] },
    { key: 'diskRam', label: 'Disk/RAM', cardKey: 'disk-ram', spotlightCols: ['disk_use', 'ram_use'] },
    { key: 'plc', label: 'PLC', cardKey: 'plc', spotlightCols: ['plc_status', 'plc_ab_master_ip'] },
    { key: 'camDist', label: 'Camera to backpack', cardKey: 'cam-dist', spotlightCols: [CAM_DIST_KEY] },
    { key: 'camRecheck', label: 'Camera recheck', cardKey: 'cam-recheck', spotlightCols: [CAM_RECHECK_KEY, CAM_RECHECK_POS_KEY, CAM_RECHECK_THRESH_KEY] },
    { key: 'lidar', label: 'Lidar', cardKey: 'lidar', spotlightCols: [...lidarKeysFor(0), ...lidarKeysFor(1)] },
  ],
};

/**
 * Evaluate a single named health check on a reachable bot using the exact shared rule
 * and summary expectations for that bot type.
 */
export function evaluateBotHealthCheck(checkKey, bot, typeFilter, summary, exp) {
  const speedCol = typeFilter === 'HTM' ? HTM_SPEED_COL : VTM_SPEED_COL;
  switch (checkKey) {
    case 'vda':
      return evalBotVda(bot, exp?.vda || summary?.vda?.expected);
    case 'fw':
      return evalBotFw(bot);
    case 'lidar':
      return evalBotLidar(bot, summary?.lidar || []);
    case 'map':
      return evalBotMap(bot, { mapMd5: exp?.mapMd5, mapGroup: exp?.mapGroup });
    case 'speed':
      return evalBotSpeed(bot, {
        speedCol,
        speedPrimary: exp?.speedPrimary ?? summary?.speed?.majority,
        speedTolerance: exp?.speedTolerance ?? 0,
        speedExtras: exp?.speedExtras || [],
      });
    case 'diskRam':
      return evalBotDiskRam(bot, {
        diskThresh: exp?.diskThresh ?? 85,
        ramThresh: exp?.ramThresh ?? 85,
        hasDisk: !summary?.diskRam?.missingDisk,
        hasRam: !summary?.diskRam?.missingRam,
      });
    case 'plc':
      return evalBotPlc(bot, exp?.plcIp);
    case 'obsError':
      return evalBotDiscrete(bot, OBS_ERROR_KEY, summary?.obsError?.majority);
    case 'time':
      return evalBotTime(bot, {
        toleranceSec: exp?.timeToleranceSec ?? 60,
        requireNtp: exp?.requireNtp !== false,
      });
    case 'camDist':
      return evalBotDiscrete(bot, CAM_DIST_KEY, summary?.camDist?.majority);
    case 'camRecheck':
      return evalBotCamRecheck(
        bot,
        summary?.camRecheck?.expected || exp?.cameraRecheck || DEFAULT_VTM_RECHECK_EXPECTED,
        summary?.camRecheck?.presence || {
          hasEnable: Boolean(summary?.camRecheck && !summary.camRecheck.missingAll),
          hasPos: Boolean(summary?.camRecheck && !summary.camRecheck.missingAll && !summary.camRecheck.position?.missingAll),
          hasThresh: Boolean(summary?.camRecheck && !summary.camRecheck.missingAll && !summary.camRecheck.threshold?.missingAll),
        }
      );
    default:
      return { status: 'ok', detail: '' };
  }
}

/**
 * Evaluate the complete Health Strip model (verdict, ordered check chips, dead bots, needs-attention list)
 * for one bot type (`HTM` or `VTM`).
 */
export function evaluateTypeHealth(typeFilter, fleetBots, summary, expectedByType) {
  const defs = HEALTH_CHECK_DEFS[typeFilter] || HEALTH_CHECK_DEFS.HTM;
  const allTypeBots = (fleetBots || []).filter((b) => b.type === typeFilter);
  const deadBots = allTypeBots
    .filter((b) => Boolean(b.is_dead))
    .sort((a, b) => compareBotIds(a.id, b.id));
  const reachBots = allTypeBots
    .filter((b) => !b.is_dead)
    .sort((a, b) => compareBotIds(a.id, b.id));
  const exp = expectedByType?.[typeFilter] || {};
  const extraSpeedCols = (exp.speedExtras || []).map((e) => e.column).filter(Boolean);

  const checkBuckets = defs.map((def) => ({
    ...def,
    spotlightCols: def.key === 'speed' && extraSpeedCols.length
      ? [...def.spotlightCols, ...extraSpeedCols]
      : def.spotlightCols,
    passCount: 0,
    failCount: 0,
    notReportedCount: 0,
    failBotIds: new Set(),
    notReportedBotIds: new Set(),
  }));

  const needsAttention = [];
  for (const bot of reachBots) {
    const failedChecks = [];
    for (const bucket of checkBuckets) {
      const res = evaluateBotHealthCheck(bucket.key, bot, typeFilter, summary, exp);
      if (res.status === 'fail') {
        bucket.failCount++;
        bucket.failBotIds.add(bot.id);
        failedChecks.push({
          key: bucket.key,
          label: bucket.label,
          detail: res.detail,
          cardKey: bucket.cardKey,
          spotlightCols: bucket.spotlightCols,
        });
      } else if (res.status === 'not_reported') {
        bucket.notReportedCount++;
        bucket.notReportedBotIds.add(bot.id);
      } else {
        bucket.passCount++;
      }
    }
    if (failedChecks.length > 0) {
      needsAttention.push({
        id: bot.id,
        ip: bot.ip,
        bot,
        failedChecks,
      });
    }
  }

  needsAttention.sort((a, b) => b.failedChecks.length - a.failedChecks.length || compareBotIds(a.id, b.id));

  const checks = checkBuckets.map((b) => {
    const state = b.failCount > 0 ? 'fail' : (b.notReportedCount > 0 ? 'not_reported' : 'ok');
    return { ...b, state };
  });

  const failBotCount = needsAttention.length;
  const notReportedCheckCount = checks.filter((c) => c.state === 'not_reported' || c.notReportedCount > 0).length;

  let verdict;
  if (reachBots.length === 0) {
    verdict = {
      status: 'empty',
      headline: `No reachable ${typeFilter} bots`,
      failBotCount: 0,
      notReportedCheckCount: 0,
      reachableCount: 0,
      totalCount: allTypeBots.length,
    };
  } else if (failBotCount > 0) {
    verdict = {
      status: 'fail',
      headline: `${failBotCount} ${failBotCount === 1 ? 'bot needs' : 'bots need'} attention`,
      failBotCount,
      notReportedCheckCount,
      reachableCount: reachBots.length,
      totalCount: allTypeBots.length,
    };
  } else if (notReportedCheckCount > 0) {
    verdict = {
      status: 'warn',
      headline: 'All reported checks pass',
      failBotCount: 0,
      notReportedCheckCount,
      reachableCount: reachBots.length,
      totalCount: allTypeBots.length,
    };
  } else {
    verdict = {
      status: 'ok',
      headline: 'All good',
      failBotCount: 0,
      notReportedCheckCount: 0,
      reachableCount: reachBots.length,
      totalCount: allTypeBots.length,
    };
  }

  return {
    typeFilter,
    totalCount: allTypeBots.length,
    reachableCount: reachBots.length,
    deadBots,
    deadCount: deadBots.length,
    checks,
    needsAttention,
    verdict,
  };
}
