import { HTM_SPEED_COL, VTM_SPEED_COL, shortLabel } from './constants.js';
import { normalizeExtraColumns } from './extra-columns.js';
import {
  CAM_DIST_KEY,
  CAM_RECHECK_KEY,
  CAM_RECHECK_POS_KEY,
  CAM_RECHECK_THRESH_KEY,
  DEFAULT_VTM_RECHECK_EXPECTED,
  DISK_ALL_KEY,
  DISK_ROOT_KEY,
  MEM_USED_KEY,
  NOT_REPORTED,
  OBS_ERROR_KEY,
  classifyBotTime,
  cleanFieldValue,
  evalBotCamRecheck,
  evalBotDiskRam,
  evalBotMap,
  evalBotPlc,
  evalBotSpeed,
  hasAnyKeyInBots,
  isRealField,
  lidarKeysFor,
  lidarTupleForBot,
  normalizeDiscreteNumStr,
  numFieldValue,
  parseDiskMaxPct,
  parseDiskRootPct,
  sameDiscreteValue,
} from './health-rules.js';

export {
  CAM_DIST_KEY,
  CAM_RECHECK_KEY,
  CAM_RECHECK_POS_KEY,
  CAM_RECHECK_THRESH_KEY,
  NOT_REPORTED,
  OBS_ERROR_KEY,
  classifyBotTime,
  cleanFieldValue,
  hasAnyKeyInBots,
  isRealField,
  lidarKeysFor,
  lidarTupleForBot,
  numFieldValue,
  parseDiskMaxPct,
  parseDiskRootPct,
};

export const DISK_HIST_BUCKETS = [
  { key: '100', label: '100%', tone: 'crit' },
  { key: '95-100', label: '95–100%', tone: 'crit' },
  { key: '90-95', label: '90–95%', tone: 'crit' },
  { key: '80-90', label: '80–90%', tone: 'warn' },
  { key: '70-80', label: '70–80%', tone: 'ok' },
  { key: '<70', label: '<70%', tone: 'ok' },
  { key: NOT_REPORTED, label: 'not reported', tone: 'warn' },
];

export const RAM_HIST_BUCKETS = [
  { key: '50+', label: '50+%', tone: 'warn' },
  { key: '40-50', label: '40–50%', tone: 'ok' },
  { key: '30-40', label: '30–40%', tone: 'ok' },
  { key: '20-30', label: '20–30%', tone: 'ok' },
  { key: '10-20', label: '10–20%', tone: 'ok' },
  { key: '0-10', label: '0–10%', tone: 'ok' },
  { key: NOT_REPORTED, label: 'not reported', tone: 'warn' },
];

export const HIST_BUCKETS = DISK_HIST_BUCKETS;

export const TIME_STATUS_BUCKETS = [
  { key: 'correct', label: 'Correct', tone: 'ok' },
  { key: 'wrong', label: 'Wrong', tone: 'crit' },
  { key: 'not_reported', label: 'Not reported', tone: 'warn' },
];

export function diskBucket(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return NOT_REPORTED;
  if (pct >= 100) return '100';
  if (pct >= 95) return '95-100';
  if (pct > 90) return '90-95';
  if (pct >= 80) return '80-90';
  if (pct >= 70) return '70-80';
  return '<70';
}

export function ramBucket(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return NOT_REPORTED;
  if (pct > 50) return '50+';
  if (pct >= 40) return '40-50';
  if (pct >= 30) return '30-40';
  if (pct >= 20) return '20-30';
  if (pct >= 10) return '10-20';
  return '0-10';
}

export function pctBucket(pct) {
  return diskBucket(pct);
}

/**
 * Summarize a discrete value column across reachable bots, tagging empty/missing values as `not reported`.
 */
export function buildDiscreteSummary(reachBots, getValue, { expected = null, unit = '', isMatch = null } = {}) {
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

  const items = realEntries.map(([val, count]) => ({
    value: val,
    label: unit ? `${val} ${unit}` : val,
    count,
    tone: (isMatch ? isMatch(val, majority) : sameDiscreteValue(val, majority)) ? 'ok' : 'crit',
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

export function buildTypeSummary(typeFilter, fleetBots, vdaDistRows, expectedByType, extraColumns = []) {
  const allTypeBots = fleetBots.filter((b) => b.type === typeFilter);
  const deadCount = allTypeBots.filter((b) => b.is_dead).length;
  const reachBots = allTypeBots.filter((b) => !b.is_dead);
  const exp = expectedByType?.[typeFilter] || {};

  // 1. VDA vertical bars (reachable bots only, matching expected VDA from baseline or fleet usual)
  const vdaCounts = new Map();
  for (const b of reachBots) {
    const clean = cleanFieldValue(b.vda_version ?? b.raw_row?.vda_version);
    const key = clean ?? '(blank)';
    vdaCounts.set(key, (vdaCounts.get(key) || 0) + 1);
  }
  const vdaRows = [...vdaCounts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => {
      if (a.value === '(blank)') return 1;
      if (b.value === '(blank)') return -1;
      return b.count - a.count || a.value.localeCompare(b.value);
    });
  const vdaMax = Math.max(1, ...vdaRows.map((r) => r.count));
  const vdaUsual = vdaRows.find((r) => r.value !== '(blank)')?.value || '';
  const expectedVda = cleanFieldValue(exp.vda) || vdaUsual;
  const vda = {
    expected: expectedVda,
    items: vdaRows.map((r) => ({
      version: r.value,
      count: r.count,
      heightPct: Math.max(4, Math.round((r.count / vdaMax) * 100)),
      isMajor: r.value !== '(blank)' && Boolean(expectedVda) && r.value === expectedVda,
      isBlank: r.value === '(blank)',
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

  // 4. Bot Map (shared evalBotMap rule)
  const mapMissing = !hasAnyKeyInBots(reachBots, ['map_group', 'map_md5', 'map_status']);
  const mapGroupCounts = new Map();
  let mapNotUsual = 0;
  let mapNotReported = 0;
  for (const b of reachBots) {
    const grp = cleanFieldValue(b.raw_row?.map_group);
    const key = grp === null ? NOT_REPORTED : grp;
    mapGroupCounts.set(key, (mapGroupCounts.get(key) || 0) + 1);
    const mRes = evalBotMap(b, { mapMd5: exp.mapMd5, mapGroup: exp.mapGroup });
    if (mRes.status === 'fail') mapNotUsual++;
    else if (mRes.status === 'not_reported') mapNotReported++;
  }
  const mapItemsRaw = [...mapGroupCounts.entries()].sort((a, b) => {
    if (a[0] === NOT_REPORTED) return 1;
    if (b[0] === NOT_REPORTED) return -1;
    return b[1] - a[1];
  });
  const mapMax = Math.max(1, ...mapItemsRaw.map((x) => x[1]));
  const usualGroup = cleanFieldValue(exp.mapGroup) || mapItemsRaw.find(([k]) => k !== NOT_REPORTED)?.[0] || null;
  const map = {
    missingAll: mapMissing,
    notUsual: mapNotUsual,
    notReported: mapNotReported,
    items: mapItemsRaw.map(([grp, count]) => ({
      group: grp,
      count,
      tone: grp === NOT_REPORTED ? 'warn' : (grp === usualGroup ? 'ok' : 'crit'),
      pct: Math.max(4, Math.round((count / mapMax) * 100)),
    })),
  };

  // 5. Speed (respects baseline primary + tolerance via evalBotSpeed)
  const speedKey = typeFilter === 'HTM' ? HTM_SPEED_COL : VTM_SPEED_COL;
  const speedTol = Number.isFinite(Number(exp.speedTolerance)) ? Number(exp.speedTolerance) : 0;
  const speed = !hasAnyKeyInBots(reachBots, [speedKey])
    ? { missingAll: true, missingKeys: [speedKey], items: [] }
    : buildDiscreteSummary(reachBots, (b) => cleanFieldValue(b.raw_row?.[speedKey]), {
        expected: exp.speedPrimary,
        unit: 'm/s',
        isMatch: (val, maj) => {
          const nv = Number(val);
          const nm = Number(maj);
          if (Number.isFinite(nv) && Number.isFinite(nm)) {
            return Math.abs(nv - nm) <= speedTol;
          }
          return sameDiscreteValue(val, maj);
        },
      });
  // Ensure fail/notReported counts match evalBotSpeed (including speedExtras if configured)
  let speedFailCount = 0;
  for (const b of reachBots) {
    if (evalBotSpeed(b, {
      speedCol: speedKey,
      speedPrimary: exp.speedPrimary ?? speed.majority,
      speedTolerance: speedTol,
      speedExtras: exp.speedExtras || [],
    }).status === 'fail') {
      speedFailCount++;
    }
  }
  speed.failCount = speedFailCount;

  // 6. Disk & RAM histograms (shared parseDiskMaxPct + threshold rule)
  const hasDisk = hasAnyKeyInBots(reachBots, [DISK_ROOT_KEY, DISK_ALL_KEY]);
  const hasRam = hasAnyKeyInBots(reachBots, [MEM_USED_KEY]);
  const diskThresh = Number.isFinite(Number(exp.diskThresh)) && Number(exp.diskThresh) > 0 ? Number(exp.diskThresh) : 85;
  const ramThresh = Number.isFinite(Number(exp.ramThresh)) && Number(exp.ramThresh) > 0 ? Number(exp.ramThresh) : 85;
  const diskCounts = Object.fromEntries(DISK_HIST_BUCKETS.map((x) => [x.key, 0]));
  const ramCounts = Object.fromEntries(RAM_HIST_BUCKETS.map((x) => [x.key, 0]));
  let diskOverCount = 0;
  let ramOverCount = 0;
  for (const b of reachBots) {
    const dr = evalBotDiskRam(b, { diskThresh, ramThresh, hasDisk, hasRam });
    if (hasDisk) {
      const dPct = parseDiskMaxPct(b.raw_row?.[DISK_ALL_KEY], b.raw_row?.[DISK_ROOT_KEY]);
      diskCounts[diskBucket(dPct)]++;
      if (dr.diskOver) diskOverCount++;
    }
    if (hasRam) {
      const rPct = numFieldValue(b.raw_row?.[MEM_USED_KEY]);
      ramCounts[ramBucket(rPct)]++;
      if (dr.ramOver) ramOverCount++;
    }
  }
  const diskMax = Math.max(1, ...Object.values(diskCounts));
  const ramMax = Math.max(1, ...Object.values(ramCounts));
  const visibleRamBuckets = RAM_HIST_BUCKETS.filter((bk) => bk.key !== '50+' || ramCounts['50+'] > 0);
  const diskRam = {
    missingDisk: !hasDisk,
    missingRam: !hasRam,
    diskThresh,
    ramThresh,
    diskHigh: diskOverCount,
    ramHigh: ramOverCount,
    disk: DISK_HIST_BUCKETS.map((bk) => ({ ...bk, count: diskCounts[bk.key], pct: diskCounts[bk.key] ? Math.max(4, Math.round((diskCounts[bk.key] / diskMax) * 100)) : 0 })),
    ram: visibleRamBuckets.map((bk) => ({ ...bk, count: ramCounts[bk.key], pct: ramCounts[bk.key] ? Math.max(4, Math.round((ramCounts[bk.key] / ramMax) * 100)) : 0 })),
  };

  // 7. PLC configured donut (shared evalBotPlc rule)
  const hasPlc = hasAnyKeyInBots(reachBots, ['plc_ab_master_ip', 'plc_configured']);
  let plcYes = 0;
  let plcNo = 0;
  let plcOther = 0;
  for (const b of reachBots) {
    const pRes = evalBotPlc(b, exp.plcIp);
    if (pRes.status === 'ok') plcYes++;
    else if (pRes.status === 'fail') plcNo++;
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

  // 9. Time of bot (shared classifyBotTime: NTP yes & |drift| <= toleranceSec)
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
  const notReportedBots = [];
  for (const b of reachBots) {
    const res = classifyBotTime(b, { toleranceSec: timeToleranceSec, requireNtp });
    const botTime = cleanFieldValue(b.raw_row?.bot_time_local ?? b.bot_time_local)
      || cleanFieldValue(b.raw_row?.bot_time_utc ?? b.bot_time_utc)
      || '—';
    if (res.status === 'correct') timeCorrect++;
    else if (res.status === 'wrong') {
      timeWrong++;
      wrongBots.push({
        id: b.id,
        ip: b.ip,
        botTime,
        drift: res.drift,
        absDrift: res.drift !== null ? Math.abs(res.drift) : -1,
        ntp: res.ntp || 'missing',
      });
    } else {
      timeNotReported++;
      notReportedBots.push({
        id: b.id,
        ip: b.ip,
        botTime,
        drift: res.drift,
        ntp: res.ntp || 'missing',
      });
    }
  }
  wrongBots.sort((a, b) => b.absDrift - a.absDrift || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  notReportedBots.sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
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
    notReportedBots,
  };

  // VTM extra cards: Camera to back pack distance + Camera recheck
  const camDist = !hasAnyKeyInBots(reachBots, [CAM_DIST_KEY])
    ? { missingAll: true, missingKeys: [CAM_DIST_KEY], items: [] }
    : buildDiscreteSummary(reachBots, (b) => cleanFieldValue(b.raw_row?.[CAM_DIST_KEY]));

  const recheckKeys = [CAM_RECHECK_KEY, CAM_RECHECK_POS_KEY, CAM_RECHECK_THRESH_KEY];
  const hasEnable = hasAnyKeyInBots(reachBots, [CAM_RECHECK_KEY]);
  const hasPos = hasAnyKeyInBots(reachBots, [CAM_RECHECK_POS_KEY]);
  const hasThresh = hasAnyKeyInBots(reachBots, [CAM_RECHECK_THRESH_KEY]);
  const hasRecheckAny = hasEnable || hasPos || hasThresh;
  const expCam = expectedByType?.VTM?.cameraRecheck || {};
  const expectedEnable = String(expCam.enable ?? DEFAULT_VTM_RECHECK_EXPECTED.enable).trim() || DEFAULT_VTM_RECHECK_EXPECTED.enable;
  const expectedPos = String(expCam.position ?? DEFAULT_VTM_RECHECK_EXPECTED.position).trim() || DEFAULT_VTM_RECHECK_EXPECTED.position;
  const expectedThresh = String(expCam.threshold ?? DEFAULT_VTM_RECHECK_EXPECTED.threshold).trim() || DEFAULT_VTM_RECHECK_EXPECTED.threshold;
  const presence = { hasEnable, hasPos, hasThresh };
  const expectedObj = { enable: expectedEnable, position: expectedPos, threshold: expectedThresh };

  let camRecheck;
  if (!hasRecheckAny) {
    camRecheck = {
      missingAll: true,
      missingKeys: recheckKeys,
      expected: expectedObj,
      presence,
      failBotsCount: 0,
      notReportedBotsCount: reachBots.length,
    };
  } else {
    const enRaw = buildDiscreteSummary(reachBots, (b) => normalizeDiscreteNumStr(b.raw_row?.[CAM_RECHECK_KEY]), { expected: expectedEnable });
    const byVal = new Map(enRaw.items.map((it) => [it.value, it]));
    const reachTotal = Math.max(1, reachBots.length);
    const enItems = [];
    for (const val of ['0', '1']) {
      const existing = byVal.get(val);
      const count = existing ? existing.count : 0;
      const tone = sameDiscreteValue(val, expectedEnable) ? 'ok' : 'crit';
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

    const posSummary = buildDiscreteSummary(reachBots, (b) => normalizeDiscreteNumStr(b.raw_row?.[CAM_RECHECK_POS_KEY]), { expected: expectedPos });
    const threshSummary = buildDiscreteSummary(reachBots, (b) => normalizeDiscreteNumStr(b.raw_row?.[CAM_RECHECK_THRESH_KEY]), { expected: expectedThresh });
    const sumTone = (items, t) => (items || []).filter((x) => x.tone === t).reduce((s, x) => s + x.count, 0);

    let failBotsCount = 0;
    let notReportedBotsCount = 0;
    for (const b of reachBots) {
      const r = evalBotCamRecheck(b, expectedObj, presence);
      if (r.status === 'fail') failBotsCount++;
      else if (r.status === 'not_reported') notReportedBotsCount++;
    }

    camRecheck = {
      missingAll: false,
      expected: expectedObj,
      presence,
      failBotsCount,
      notReportedBotsCount,
      enabled: enSummary,
      position: { ...posSummary, diffCount: sumTone(posSummary.items, 'crit'), nrCount: sumTone(posSummary.items, 'warn') },
      threshold: { ...threshSummary, diffCount: sumTone(threshSummary.items, 'crit'), nrCount: sumTone(threshSummary.items, 'warn') },
    };
  }

  const extraCards = normalizeExtraColumns(extraColumns)
    .filter((col) => col.show.includes('summary'))
    .map((col) => {
      const expected = col.expected || '';
      const hasExpected = expected !== '';
      const summary = buildDiscreteSummary(
        reachBots,
        (b) => cleanFieldValue(b.raw_row?.[col.key]),
        { expected: hasExpected ? expected : null }
      );
      let matchCount = 0;
      let mismatchCount = 0;
      let notReportedCount = 0;
      if (!summary.missingAll) {
        for (const it of summary.items) {
          if (it.value === NOT_REPORTED) {
            notReportedCount += it.count;
          } else if (hasExpected) {
            if (sameDiscreteValue(it.value, expected)) matchCount += it.count;
            else mismatchCount += it.count;
          }
        }
      } else {
        notReportedCount = reachBots.length;
      }
      const uniqueCount = summary.missingAll
        ? 0
        : summary.items.filter((x) => x.value !== NOT_REPORTED).length;
      return {
        key: col.key,
        label: col.label || shortLabel(col.key),
        expected,
        hasExpected,
        matchCount,
        mismatchCount,
        notReportedCount,
        uniqueCount,
        totalReach: reachBots.length,
        summary,
      };
    });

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
    extraCards,
  };
}
