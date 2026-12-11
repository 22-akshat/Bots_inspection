import { HTM_SPEED_COL, VTM_SPEED_COL } from './constants.js';

export const NOT_REPORTED = 'not reported';
const AXES = ['rx', 'ry', 'rz', 'tx', 'ty', 'tz'];

export const OBS_ERROR_KEY = 'fw.system.nav.config.barrier_params.obs_error_time';
export const CAM_DIST_KEY = 'fw.hardware.basic.camera_to_back_pack_distance';
export const CAM_RECHECK_KEY = 'fw.system.nav.config.enable_camera_recheck';
export const CAM_RECHECK_POS_KEY = 'fw.system.nav.config.camera_recheck_position';
export const CAM_RECHECK_THRESH_KEY = 'fw.system.nav.config.camera_recheck_threshold';

export const HIST_BUCKETS = [
  { key: '0-50', label: '0–50%', tone: 'ok' },
  { key: '50-70', label: '50–70%', tone: 'ok' },
  { key: '70-85', label: '70–85%', tone: 'warn' },
  { key: '85-100', label: '85–100%', tone: 'crit' },
  { key: NOT_REPORTED, label: 'not reported', tone: 'warn' },
];

export const TIME_STATUS_BUCKETS = [
  { key: 'correct', label: 'Correct', tone: 'ok' },
  { key: 'wrong', label: 'Wrong', tone: 'crit' },
  { key: 'not_reported', label: 'Not reported', tone: 'warn' },
];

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

export function pctBucket(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return NOT_REPORTED;
  if (pct < 50) return '0-50';
  if (pct < 70) return '50-70';
  if (pct <= 85) return '70-85';
  return '85-100';
}

/**
 * Classify a reachable bot's time health into `correct`, `wrong`, or `not_reported`
 * using `ntp_synced` and `|time_drift_sec| <= toleranceSec`.
 */
export function classifyBotTime(botOrRaw, { toleranceSec = 60, requireNtp = true } = {}) {
  const raw = botOrRaw && typeof botOrRaw === 'object' && 'raw_row' in botOrRaw ? botOrRaw.raw_row : botOrRaw;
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

export function lidarKeysFor(sensorIdx) {
  return AXES.map((a) => `fw.hardware.sensors.lidar.lidar[${sensorIdx}].sensor_pos.${a}`);
}

export function lidarTupleForBot(bot, sensorIdx) {
  const raw = bot?.raw_row || {};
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
    const raw = b?.raw_row || {};
    for (const k of keys) {
      if (raw[k] !== undefined && String(raw[k]).trim() !== '') return true;
    }
  }
  return false;
}

/**
 * Summarize a discrete value column across reachable bots, tagging empty/missing values as `not reported`.
 */
export function buildDiscreteSummary(reachBots, getValue, { expected = null, unit = '' } = {}) {
  const counts = new Map();
  let realCount = 0;
  for (const b of reachBots) {
    const v = getValue(b);
    const key = v === null ? NOT_REPORTED : String(v);
    if (v !== null) realCount++;
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  if (realCount === 0) {
    return { missingAll: true, items: [], majority: null };
  }

  const realEntries = [...counts.entries()]
    .filter(([k]) => k !== NOT_REPORTED)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], undefined, { numeric: true }));

  const majority = expected !== null && expected !== undefined && String(expected) !== ''
    ? String(expected)
    : (realEntries[0]?.[0] ?? null);

  const isSameVal = (a, b) => {
    if (a === b) return true;
    const na = Number(a);
    const nb = Number(b);
    return Number.isFinite(na) && Number.isFinite(nb) && a !== '' && b !== '' && na === nb;
  };

  const items = realEntries.map(([val, count]) => ({
    value: val,
    label: unit ? `${val} ${unit}` : val,
    count,
    tone: isSameVal(val, majority) ? 'ok' : 'crit',
  }));

  const nr = counts.get(NOT_REPORTED) || 0;
  if (nr > 0) {
    items.push({ value: NOT_REPORTED, label: NOT_REPORTED, count: nr, tone: 'warn' });
  }

  const max = Math.max(1, ...items.map((x) => x.count));
  return {
    missingAll: false,
    majority,
    items: items.map((x) => ({ ...x, pct: Math.max(4, Math.round((x.count / max) * 100)) })),
  };
}

export function buildLidarSummary(reachBots, sensorIndices) {
  return sensorIndices.map((idx) => {
    const keys = lidarKeysFor(idx);
    if (!hasAnyKeyInBots(reachBots, keys)) {
      return { index: idx, missingAll: true, missingKeys: keys };
    }
    const tuples = new Map();
    const botTuple = new Map();
    for (const b of reachBots) {
      const t = lidarTupleForBot(b, idx);
      botTuple.set(b.id, t);
      if (t !== null) tuples.set(t, (tuples.get(t) || 0) + 1);
    }
    const sorted = [...tuples.entries()].sort((a, b) => b[1] - a[1]);
    const majority = sorted[0]?.[0] ?? null;
    if (majority === null) {
      return { index: idx, missingAll: true, missingKeys: keys };
    }

    let match = 0;
    let diff = 0;
    let notReported = 0;
    for (const b of reachBots) {
      const t = botTuple.get(b.id);
      if (t === null) notReported++;
      else if (t === majority) match++;
      else diff++;
    }
    const total = Math.max(1, reachBots.length);
    return {
      index: idx,
      missingAll: false,
      majority,
      match,
      diff,
      notReported,
      items: [
        { key: 'match', label: 'Match', count: match, tone: 'ok', pct: match ? Math.max(4, Math.round((match / total) * 100)) : 0 },
        { key: 'diff', label: 'Different', count: diff, tone: 'crit', pct: diff ? Math.max(4, Math.round((diff / total) * 100)) : 0 },
        ...(notReported > 0 ? [{ key: NOT_REPORTED, label: NOT_REPORTED, count: notReported, tone: 'warn', pct: Math.max(4, Math.round((notReported / total) * 100)) }] : []),
      ],
    };
  });
}

export function buildTypeSummary(typeFilter, fleetBots, vdaDistRows, expectedByType) {
  const allTypeBots = fleetBots.filter((b) => b.type === typeFilter);
  const deadCount = allTypeBots.filter((b) => b.is_dead).length;
  const reachBots = allTypeBots.filter((b) => !b.is_dead);
  const exp = expectedByType?.[typeFilter] || {};

  // 1. VDA vertical bars from lib/analysis.js distributions(model, ...).vda[typeFilter]
  // Note: exclude dead_bot rows; if analysis.js included carried-forward, keep reachBots count alignment
  const reachVdaSet = new Set(reachBots.map((b) => b.vda_version));
  const vdaRows = (vdaDistRows || []).filter((r) => r.value !== 'dead_bot' && (reachVdaSet.size === 0 || reachVdaSet.has(r.value) || r.value === '(blank)'));
  const vdaMax = Math.max(1, ...vdaRows.map((r) => r.count));
  const vdaMajor = vdaRows[0]?.count || 0;
  const vda = {
    items: vdaRows.map((r) => ({
      version: r.value,
      count: r.count,
      heightPct: Math.max(4, Math.round((r.count / vdaMax) * 100)),
      isMajor: r.count === vdaMajor && vdaMajor > 0,
    })),
    maxCount: vdaMax,
    midTick: Math.round(vdaMax / 2),
  };

  // 2. FW summary + wrong components (reachable bots only)
  let fwMatch = 0;
  let fwWrong = 0;
  let fwUnknown = 0;
  const fwMap = new Map();
  for (const b of reachBots) {
    if (b.fw_status === 'match') fwMatch++;
    else if (b.fw_status === 'differs') fwWrong++;
    else fwUnknown++;

    for (const df of (b.fw_wrong_diffs || [])) {
      if (!fwMap.has(df.component)) fwMap.set(df.component, { count: 0, expected: df.usual });
      fwMap.get(df.component).count++;
    }
  }
  const fwCompsRaw = [...fwMap.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
  const fwMax = Math.max(1, ...fwCompsRaw.map((x) => x[1].count));
  const fw = {
    match: fwMatch,
    wrong: fwWrong,
    unknown: fwUnknown,
    wrongComponents: fwCompsRaw.map(([component, info]) => ({
      component,
      count: info.count,
      expected: info.expected,
      pct: Math.max(4, Math.round((info.count / fwMax) * 100)),
    })),
  };

  // 3. Lidar
  const lidar = buildLidarSummary(reachBots, typeFilter === 'VTM' ? [0, 1] : [0]);

  // 4. Bot Map
  const mapMissing = !hasAnyKeyInBots(reachBots, ['map_group', 'map_md5', 'map_status']);
  const mapGroupCounts = new Map();
  let mapNotUsual = 0;
  for (const b of reachBots) {
    const grp = cleanFieldValue(b.raw_row?.map_group);
    const key = grp === null ? NOT_REPORTED : grp;
    mapGroupCounts.set(key, (mapGroupCounts.get(key) || 0) + 1);
    if (b.map_unusual) mapNotUsual++;
  }
  const mapItemsRaw = [...mapGroupCounts.entries()].sort((a, b) => {
    if (a[0] === NOT_REPORTED) return 1;
    if (b[0] === NOT_REPORTED) return -1;
    return b[1] - a[1];
  });
  const mapMax = Math.max(1, ...mapItemsRaw.map((x) => x[1]));
  const usualGroup = mapItemsRaw.find(([k]) => k !== NOT_REPORTED)?.[0] || null;
  const map = {
    missingAll: mapMissing,
    notUsual: mapNotUsual,
    items: mapItemsRaw.map(([grp, count]) => ({
      group: grp,
      count,
      tone: grp === NOT_REPORTED ? 'warn' : (grp === usualGroup ? 'ok' : 'crit'),
      pct: Math.max(4, Math.round((count / mapMax) * 100)),
    })),
  };

  // 5. Speed
  const speedKey = typeFilter === 'HTM' ? HTM_SPEED_COL : VTM_SPEED_COL;
  const speed = !hasAnyKeyInBots(reachBots, [speedKey])
    ? { missingAll: true, missingKeys: [speedKey], items: [] }
    : buildDiscreteSummary(reachBots, (b) => cleanFieldValue(b.raw_row?.[speedKey]), {
        expected: exp.speedPrimary,
        unit: 'm/s',
      });

  // 6. Disk & RAM histograms
  const hasDisk = hasAnyKeyInBots(reachBots, ['sys.disk_root']);
  const hasRam = hasAnyKeyInBots(reachBots, ['sys.mem_used_pct']);
  const diskCounts = Object.fromEntries(HIST_BUCKETS.map((x) => [x.key, 0]));
  const ramCounts = Object.fromEntries(HIST_BUCKETS.map((x) => [x.key, 0]));
  for (const b of reachBots) {
    if (hasDisk) diskCounts[pctBucket(parseDiskRootPct(b.raw_row?.['sys.disk_root']))]++;
    if (hasRam) ramCounts[pctBucket(numFieldValue(b.raw_row?.['sys.mem_used_pct']))]++;
  }
  const diskMax = Math.max(1, ...Object.values(diskCounts));
  const ramMax = Math.max(1, ...Object.values(ramCounts));
  const diskRam = {
    missingDisk: !hasDisk,
    missingRam: !hasRam,
    diskHigh: diskCounts['85-100'] || 0,
    ramHigh: ramCounts['85-100'] || 0,
    disk: HIST_BUCKETS.map((bk) => ({ ...bk, count: diskCounts[bk.key], pct: diskCounts[bk.key] ? Math.max(4, Math.round((diskCounts[bk.key] / diskMax) * 100)) : 0 })),
    ram: HIST_BUCKETS.map((bk) => ({ ...bk, count: ramCounts[bk.key], pct: ramCounts[bk.key] ? Math.max(4, Math.round((ramCounts[bk.key] / ramMax) * 100)) : 0 })),
  };

  // 7. PLC configured donut
  const hasPlc = hasAnyKeyInBots(reachBots, ['plc_configured']);
  let plcYes = 0;
  let plcNo = 0;
  let plcOther = 0;
  for (const b of reachBots) {
    const raw = cleanFieldValue(b.raw_row?.plc_configured);
    const low = raw ? raw.toLowerCase() : '';
    if (low === 'yes') plcYes++;
    else if (low === 'no') plcNo++;
    else plcOther++;
  }
  const plc = {
    missingAll: !hasPlc,
    yes: plcYes,
    no: plcNo,
    other: plcOther,
    total: reachBots.length,
  };

  // 8. Obstacle error time (HTM)
  const obsError = !hasAnyKeyInBots(reachBots, [OBS_ERROR_KEY])
    ? { missingAll: true, missingKeys: [OBS_ERROR_KEY], items: [] }
    : buildDiscreteSummary(reachBots, (b) => cleanFieldValue(b.raw_row?.[OBS_ERROR_KEY]));

  // 9. Time of bot (Correct / Wrong / Not reported + Wrong bots list)
  const hasDrift = hasAnyKeyInBots(reachBots, ['time_drift_sec']);
  const hasNtp = hasAnyKeyInBots(reachBots, ['ntp_synced']);
  const timeToleranceSec = Number.isFinite(Number(exp.timeToleranceSec)) && Number(exp.timeToleranceSec) >= 0
    ? Number(exp.timeToleranceSec)
    : 60;
  const requireNtp = exp.requireNtp !== false;
  let timeCorrect = 0;
  let timeWrong = 0;
  let timeNotReported = 0;
  const wrongBots = [];
  for (const b of reachBots) {
    const res = classifyBotTime(b, { toleranceSec: timeToleranceSec, requireNtp });
    if (res.status === 'correct') timeCorrect++;
    else if (res.status === 'wrong') {
      timeWrong++;
      wrongBots.push({
        id: b.id,
        ip: b.ip,
        drift: res.drift,
        absDrift: res.drift !== null ? Math.abs(res.drift) : -1,
        ntp: res.ntp || 'missing',
      });
    } else {
      timeNotReported++;
    }
  }
  wrongBots.sort((a, b) => b.absDrift - a.absDrift || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  const time = {
    missingAll: !hasDrift && !hasNtp,
    missingKeys: [...(!hasDrift ? ['time_drift_sec'] : []), ...(!hasNtp ? ['ntp_synced'] : [])],
    toleranceSec: timeToleranceSec,
    requireNtp,
    total: reachBots.length,
    correct: timeCorrect,
    wrong: timeWrong,
    notReported: timeNotReported,
    wrongBots,
  };

  // VTM extra cards: Camera to back pack distance + Enable camera recheck
  const camDist = !hasAnyKeyInBots(reachBots, [CAM_DIST_KEY])
    ? { missingAll: true, missingKeys: [CAM_DIST_KEY], items: [] }
    : buildDiscreteSummary(reachBots, (b) => cleanFieldValue(b.raw_row?.[CAM_DIST_KEY]));

  const recheckKeys = [CAM_RECHECK_KEY, CAM_RECHECK_POS_KEY, CAM_RECHECK_THRESH_KEY];
  const hasRecheckAny = hasAnyKeyInBots(reachBots, recheckKeys);
  const expCam = expectedByType?.VTM?.cameraRecheck || {};
  const expectedEnable = String(expCam.enable ?? '0').trim() || '0';
  const expectedPos = String(expCam.position ?? '700').trim() || '700';
  const expectedThresh = String(expCam.threshold ?? '25').trim() || '25';
  const normRecheckNum = (val) => {
    const s = cleanFieldValue(val);
    if (s === null) return null;
    const n = Number(s);
    return Number.isFinite(n) ? String(n) : s;
  };
  const sameVal = (a, b) => {
    if (a === b) return true;
    const na = Number(a);
    const nb = Number(b);
    return Number.isFinite(na) && Number.isFinite(nb) && a !== '' && b !== '' && na === nb;
  };
  let camRecheck;
  if (!hasRecheckAny) {
    camRecheck = {
      missingAll: true,
      missingKeys: recheckKeys,
      expected: { enable: expectedEnable, position: expectedPos, threshold: expectedThresh },
    };
  } else {
    const enRaw = buildDiscreteSummary(reachBots, (b) => normRecheckNum(b.raw_row?.[CAM_RECHECK_KEY]), { expected: expectedEnable });
    // Ensure explicit 0 / 1 / not reported split is always visible; green matches expectedEnable, red differs
    const byVal = new Map(enRaw.items.map((it) => [it.value, it]));
    const reachTotal = Math.max(1, reachBots.length);
    const enItems = [];
    for (const val of ['0', '1']) {
      const existing = byVal.get(val);
      const count = existing ? existing.count : 0;
      const tone = sameVal(val, expectedEnable) ? 'ok' : 'crit';
      enItems.push({ value: val, label: val, count, tone, pct: count ? Math.max(4, Math.round((count / reachTotal) * 100)) : 0 });
      byVal.delete(val);
    }
    for (const [val, it] of byVal.entries()) {
      if (val !== NOT_REPORTED) enItems.push(it);
    }
    const nrIt = byVal.get(NOT_REPORTED);
    enItems.push({
      value: NOT_REPORTED,
      label: NOT_REPORTED,
      count: nrIt ? nrIt.count : 0,
      tone: 'warn',
      pct: nrIt && nrIt.count ? Math.max(4, Math.round((nrIt.count / reachTotal) * 100)) : 0,
    });
    const enMax = Math.max(1, ...enItems.map((x) => x.count));
    const enSummary = {
      missingAll: enRaw.missingAll,
      majority: expectedEnable,
      diffCount: enItems.filter((x) => x.tone === 'crit').reduce((s, x) => s + x.count, 0),
      nrCount: nrIt ? nrIt.count : 0,
      items: enItems.map((x) => ({ ...x, pct: x.count ? Math.max(4, Math.round((x.count / enMax) * 100)) : 0 })),
    };

    const posSummary = buildDiscreteSummary(reachBots, (b) => normRecheckNum(b.raw_row?.[CAM_RECHECK_POS_KEY]), { expected: expectedPos });
    const threshSummary = buildDiscreteSummary(reachBots, (b) => normRecheckNum(b.raw_row?.[CAM_RECHECK_THRESH_KEY]), { expected: expectedThresh });
    const sumTone = (items, t) => (items || []).filter((x) => x.tone === t).reduce((s, x) => s + x.count, 0);

    camRecheck = {
      missingAll: false,
      expected: { enable: expectedEnable, position: expectedPos, threshold: expectedThresh },
      enabled: enSummary,
      position: { ...posSummary, diffCount: sumTone(posSummary.items, 'crit'), nrCount: sumTone(posSummary.items, 'warn') },
      threshold: { ...threshSummary, diffCount: sumTone(threshSummary.items, 'crit'), nrCount: sumTone(threshSummary.items, 'warn') },
    };
  }

  return {
    typeFilter,
    totalCount: allTypeBots.length,
    reachableCount: reachBots.length,
    deadCount,
    vda,
    fw,
    lidar,
    map,
    speed,
    diskRam,
    plc,
    obsError,
    time,
    camDist,
    camRecheck,
  };
}
