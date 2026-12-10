// Fleet Health v2 baseline comparison & compliance engine for Next.js + Postgres.
import { FW_VERSIONS_PREFIX, HTM_SPEED_COL, VTM_SPEED_COL } from './constants.js';
import { DEFAULT_VTM_CAMERA_RECHECK, createDefaultBaselinesStore } from './baselines.js';
import {
  TABLE_COLUMN_LABELS,
  buildGetColumnsForType,
  classifyColumnGroup as classifyColGroup,
  getColumnMeta,
} from './column-meta.js';

export const EXPECTED_PLC_IP = '10.70.0.76';
export const DEFAULT_DISK_THRESHOLD = 85;
export const DEFAULT_RAM_THRESHOLD = 85;
export const CRITICAL_DISK_PCT = 95;

export const DEFAULT_VISIBLE_COLUMNS = [
  'id',
  'type',
  'ip',
  'vda_version',
  'fw_differs',
  'bot_time_local',
  'map_group',
  'map_modified',
  'plc_status',
  'plc_ab_master_ip',
  'ram_use',
  'disk_use',
  'forward_top_speed',
];

export const COMPUTED_COLUMN_META = [
  'type',
  'fw_differs',
  'plc_status',
  'ram_use',
  'disk_use',
  'forward_top_speed',
].map((name) => getColumnMeta(name));

export const COLUMN_LABELS = TABLE_COLUMN_LABELS;

export const CHECK_META = [
  { key: 'version', label: 'Version (VDA)' },
  { key: 'fw', label: 'FW' },
  { key: 'speed', label: 'Speed' },
  { key: 'time', label: 'Time' },
  { key: 'plc', label: 'PLC' },
  { key: 'map', label: 'Map' },
  { key: 'diskRam', label: 'Disk / RAM' },
];

const PCT_ALL_RE = /\((\d+(?:\.\d+)?)%\)/g;
const PCT_ROOT_FB_RE = /use=(\d+(?:\.\d+)?)%/;

function safeFloat(val) {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s || s === 'unknown' || s === 'dead_bot' || s === 'n/a') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseDiskMaxPct(diskAll, diskRoot) {
  const s = String(diskAll || '').trim();
  if (s && s !== 'unknown' && s !== 'dead_bot') {
    const matches = [];
    PCT_ALL_RE.lastIndex = 0;
    let m;
    while ((m = PCT_ALL_RE.exec(s)) !== null) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) matches.push(n);
    }
    if (matches.length) return Math.max(...matches);
  }
  const r = String(diskRoot || '').trim();
  const rm = PCT_ROOT_FB_RE.exec(r);
  if (rm) {
    const n = Number(rm[1]);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function parseTimestampMs(raw) {
  const s = String(raw || '').trim();
  if (!s || s === 'unknown' || s === 'dead_bot' || s === 'n/a') return null;
  // e.g. "2026-12-05 22:52:33 UTC" or "2026-12-05 16:52:34"
  const utcMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?\s*(UTC|GMT|Z)$/i.exec(s);
  if (utcMatch) {
    const ms = Date.UTC(+utcMatch[1], +utcMatch[2] - 1, +utcMatch[3], +utcMatch[4], +utcMatch[5], +utcMatch[6]);
    return { ms, hasTz: true };
  }
  const naiveMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(s);
  if (naiveMatch) {
    const ms = Date.UTC(+naiveMatch[1], +naiveMatch[2] - 1, +naiveMatch[3], +naiveMatch[4], +naiveMatch[5], +naiveMatch[6]);
    return { ms, hasTz: false };
  }
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    const hasTz = /(?:Z|[+-]\d{2}:?\d{2}|UTC|GMT)$/i.test(s);
    return { ms: parsed, hasTz };
  }
  return null;
}

function inferCollectionTzOffsetMs(bots) {
  const diffs = [];
  for (const b of bots) {
    if (b.is_dead) continue;
    const bt = parseTimestampMs(b.bot_time_utc);
    const ct = parseTimestampMs(b.collected_at);
    if (bt && ct && !ct.hasTz) {
      diffs.push(bt.ms - ct.ms);
    }
  }
  if (!diffs.length) return 0;
  diffs.sort((a, b) => a - b);
  const median = diffs[Math.floor(diffs.length / 2)];
  // Round to nearest 30 minutes (1800s) to separate fetch-host timezone from clock drift.
  return Math.round(median / 1800000) * 1800000;
}

export function idSortKey(botId) {
  const s = String(botId || '');
  return /^\d+$/.test(s) ? [0, Number(s), ''] : [1, 0, s];
}

export function compareIds(a, b) {
  const ka = idSortKey(a);
  const kb = idSortKey(b);
  if (ka[0] !== kb[0]) return ka[0] - kb[0];
  if (ka[1] !== kb[1]) return ka[1] - kb[1];
  return String(ka[2]).localeCompare(String(kb[2]));
}

export function classifyColumnGroup(colName) {
  return classifyColGroup(colName);
}

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null;
  let bestCount = -1;
  for (const [val, cnt] of counts.entries()) {
    if (cnt > bestCount) {
      bestCount = cnt;
      best = val;
    }
  }
  return best;
}

function getStr(rec, key) {
  const v = rec ? rec[key] : undefined;
  return v === undefined || v === null ? '' : String(v);
}

/**
 * Compute the 5 top-level KPI card counts for a given (possibly filtered) list of bots.
 */
export function computeKpisV2(bots) {
  const total = bots.length;
  let htm = 0;
  let vtm = 0;
  let dead = 0;
  let fwWrong = 0;
  let fwUnknown = 0;
  let mapUnusual = 0;
  let plcYes = 0;
  let plcNo = 0;
  for (const b of bots) {
    if (b.type === 'HTM') htm++;
    else if (b.type === 'VTM') vtm++;
    if (b.is_dead) dead++;
    if (b.fw_status === 'differs') fwWrong++;
    else if (b.fw_status === 'unreadable' || b.fw_status === 'unknown') fwUnknown++;
    if (b.map_unusual) mapUnusual++;
    if (b.plc_status === 'yes') plcYes++;
    else if (b.plc_status === 'no') plcNo++;
  }
  return {
    total,
    reachable: total - dead,
    htm,
    vtm,
    dead,
    fw_wrong: fwWrong,
    fw_unknown: fwUnknown,
    fw_unreadable: fwUnknown,
    fw_differs: fwWrong,
    map_unusual: mapUnusual,
    plc_yes: plcYes,
    plc_no: plcNo,
    plc_other: total - plcYes - plcNo,
  };
}

/**
 * Compute Compliance summary counts for a scoped bot list.
 */
export function computeComplianceSummary(bots) {
  const summary = {
    total: bots.length,
    reachable: 0,
    dead: 0,
    fullyMatching: 0,
    withMismatch: 0,
    withUnknown: 0,
    perCheck: { version: 0, fw: 0, speed: 0, time: 0, plc: 0, map: 0, diskRam: 0 },
  };
  for (const b of bots) {
    if (b.is_dead) summary.dead++;
    if (b.no_live_data) continue;
    summary.reachable++;
    if (b.complianceStatus === 'match') summary.fullyMatching++;
    if (b.hasMismatch) summary.withMismatch++;
    if (b.complianceStatus === 'unknown') summary.withUnknown++;
    for (const c of CHECK_META) {
      if (b.checks?.[c.key]?.status === 'mismatch') summary.perCheck[c.key]++;
    }
  }
  return summary;
}

/**
 * Build the complete v2 dashboard & compliance model from saved snapshot records + active baseline.
 */
export function analyzeFleetV2(records, opts = {}) {
  const defaultBaseline = createDefaultBaselinesStore().items[0];
  const baseline = opts.baseline || defaultBaseline;
  const importCreatedAt = opts.importCreatedAt || null;

  const headerSet = new Set();
  for (const rec of records) {
    Object.keys(rec || {}).forEach((k) => {
      if (k && k !== 'bot_status') headerSet.add(k);
    });
  }
  const headers = [...headerSet];
  const fwCols = headers.filter((h) => h.startsWith(FW_VERSIONS_PREFIX)).sort();

  const prelimBots = records.map((raw, idx) => {
    const botId = getStr(raw, 'id') || `row-${idx + 1}`;
    const apiVersion = getStr(raw, 'api_version') || 'unknown';
    const botType = apiVersion.toUpperCase().startsWith('HTM') ? 'HTM' : 'VTM';
    const rawStatus = getStr(raw, 'bot_status');
    const vdaVersion = getStr(raw, 'vda_version') || 'unknown';
    const isDead = rawStatus === 'dead_bot' || vdaVersion === 'dead_bot';
    const staleFrom = raw && typeof raw._stale_from === 'object' && raw._stale_from !== null ? raw._stale_from : null;
    const hasCachedData = Boolean(staleFrom);
    const noLiveData = isDead && !hasCachedData;

    const plcRawCfg = getStr(raw, 'plc_configured');
    const plcIp = getStr(raw, 'plc_ab_master_ip');

    const speedCol = botType === 'HTM' ? HTM_SPEED_COL : VTM_SPEED_COL;
    const fwdSpeed = safeFloat(getStr(raw, speedCol));
    const ramUse = safeFloat(getStr(raw, 'sys.mem_used_pct'));
    const diskUse = parseDiskMaxPct(getStr(raw, 'sys.disk_all'), getStr(raw, 'sys.disk_root'));
    const sizeNum = safeFloat(getStr(raw, 'map_size_bytes'));

    return {
      raw_row: raw || {},
      id: botId,
      type: botType,
      ip: getStr(raw, 'ip') || 'unknown',
      api_version: apiVersion,
      vda_version: vdaVersion,
      is_dead: isDead,
      stale_from: staleFrom,
      has_cached_data: hasCachedData,
      no_live_data: noLiveData,
      collected_at: getStr(raw, 'collected_at') || 'unknown',
      bot_time_local: getStr(raw, 'bot_time_local') || 'unknown',
      bot_time_utc: getStr(raw, 'bot_time_utc') || 'unknown',
      time_drift_sec: safeFloat(getStr(raw, 'time_drift_sec')),
      ntp_synced: getStr(raw, 'ntp_synced') || 'unknown',
      map_status: getStr(raw, 'map_status') || 'unknown',
      map_group: getStr(raw, 'map_group') || 'unknown',
      map_md5: getStr(raw, 'map_md5') || 'unknown',
      map_modified: getStr(raw, 'map_modified') || 'unknown',
      map_size_bytes: sizeNum !== null ? Math.round(sizeNum) : null,
      plc_raw_cfg: plcRawCfg,
      plc_ab_master_ip: plcIp || (isDead ? 'n/a' : 'unknown'),
      plc_ip_raw: plcIp,
      ram_use: ramUse,
      disk_use: diskUse,
      forward_top_speed: fwdSpeed,
      fw_error: getStr(raw, 'firmware_configs_error'),
    };
  });

  const collectionTzOffsetMs = inferCollectionTzOffsetMs(prelimBots);

  // Compute per-type fleet usual values (used as fallback when a baseline field is left empty)
  const usualVda = {};
  const usualMapMd5 = {};
  const usualSpeed = {};
  const usualFw = { HTM: {}, VTM: {} };

  for (const typ of ['HTM', 'VTM']) {
    const liveReach = prelimBots.filter((b) => b.type === typ && !b.is_dead);
    const reach = liveReach.length ? liveReach : prelimBots.filter((b) => b.type === typ && !b.no_live_data);
    usualVda[typ] = mostCommon(reach.map((b) => b.vda_version).filter((v) => v !== 'unknown' && v !== 'dead_bot'));
    usualMapMd5[typ] = mostCommon(reach.filter((b) => b.map_status === 'ok' && b.map_md5 !== 'unknown' && b.map_md5 !== '').map((b) => b.map_md5));
    usualSpeed[typ] = mostCommon(reach.map((b) => b.forward_top_speed).filter((v) => v !== null));

    const readable = reach.filter((b) => !(b.fw_error && b.fw_error !== 'dead_bot'));
    if (readable.length) {
      for (const fwCol of fwCols) {
        const vals = readable.map((b) => getStr(b.raw_row, fwCol));
        if (vals.some((v) => v !== '')) {
          usualFw[typ][fwCol] = mostCommon(vals);
        }
      }
    }
  }

  // Resolve effective expected values from baseline (falling back to fleet usual if blank)
  const expectedByType = {};
  for (const typ of ['HTM', 'VTM']) {
    const cfg = baseline?.[typ.toLowerCase()] || {};
    const fwExpected = {};
    const cfgFw = cfg.fwVersions || {};
    if (Object.keys(cfgFw).length > 0) {
      for (const [comp, ver] of Object.entries(cfgFw)) {
        const v = String(ver ?? '').trim();
        if (!v || v.toLowerCase() === 'ignore') continue;
        fwExpected[comp] = v;
      }
    } else {
      for (const [fwCol, val] of Object.entries(usualFw[typ])) {
        fwExpected[fwCol.slice(FW_VERSIONS_PREFIX.length)] = val || 'absent';
      }
    }

    const timeOpt = opts.timeToleranceSec && typeof opts.timeToleranceSec === 'object'
      ? opts.timeToleranceSec[typ]
      : opts.timeToleranceSec;
    const diskOpt = opts.diskThresh && typeof opts.diskThresh === 'object'
      ? opts.diskThresh[typ]
      : opts.diskThresh;
    const ramOpt = opts.ramThresh && typeof opts.ramThresh === 'object'
      ? opts.ramThresh[typ]
      : opts.ramThresh;

    expectedByType[typ] = {
      vda: cfg.vdaVersion ? String(cfg.vdaVersion).trim() : (usualVda[typ] || ''),
      vdaFromBaseline: Boolean(cfg.vdaVersion),
      fw: fwExpected,
      speedPrimary: cfg.speed?.primary !== undefined && String(cfg.speed.primary).trim() !== ''
        ? Number(cfg.speed.primary)
        : usualSpeed[typ],
      speedTolerance: Number.isFinite(Number(cfg.speed?.tolerance)) ? Number(cfg.speed.tolerance) : 0,
      speedExtras: Array.isArray(cfg.speed?.extras) ? cfg.speed.extras : [],
      timeToleranceSec: timeOpt !== undefined && timeOpt !== null && Number.isFinite(Number(timeOpt))
        ? Number(timeOpt)
        : (Number.isFinite(Number(cfg.time?.toleranceSec)) ? Number(cfg.time.toleranceSec) : 60),
      requireNtp: cfg.time?.requireNtpSynced !== false,
      plcIp: cfg.plc?.expectedIp !== undefined ? String(cfg.plc.expectedIp).trim() : EXPECTED_PLC_IP,
      mapMd5: cfg.map?.expectedMd5 ? String(cfg.map.expectedMd5).trim() : (usualMapMd5[typ] || ''),
      mapGroup: cfg.map?.expectedGroup ? String(cfg.map.expectedGroup).trim() : '',
      mapFromBaseline: Boolean(cfg.map?.expectedMd5 || cfg.map?.expectedGroup),
      diskThresh: diskOpt !== undefined && diskOpt !== null && Number.isFinite(Number(diskOpt))
        ? Number(diskOpt)
        : (Number(cfg.thresholds?.diskPct) || DEFAULT_DISK_THRESHOLD),
      ramThresh: ramOpt !== undefined && ramOpt !== null && Number.isFinite(Number(ramOpt))
        ? Number(ramOpt)
        : (Number(cfg.thresholds?.ramPct) || DEFAULT_RAM_THRESHOLD),
      cameraRecheck: typ === 'VTM'
        ? {
            enable: String(cfg.cameraRecheck?.enable ?? DEFAULT_VTM_CAMERA_RECHECK.enable).trim() || DEFAULT_VTM_CAMERA_RECHECK.enable,
            position: String(cfg.cameraRecheck?.position ?? DEFAULT_VTM_CAMERA_RECHECK.position).trim() || DEFAULT_VTM_CAMERA_RECHECK.position,
            threshold: String(cfg.cameraRecheck?.threshold ?? DEFAULT_VTM_CAMERA_RECHECK.threshold).trim() || DEFAULT_VTM_CAMERA_RECHECK.threshold,
          }
        : null,
    };
  }

  const baselines = {
    usual_vda: usualVda,
    usual_map_md5: usualMapMd5,
    usual_speed: usualSpeed,
    usual_fw: usualFw,
    expected_by_type: expectedByType,
  };

  prelimBots.sort((a, b) => compareIds(a.id, b.id));

  const bots = prelimBots.map((b) => {
    const typ = b.type;
    const exp = expectedByType[typ];

    // 1. Version (VDA)
    let versionCheck;
    let vdaStatus;
    if (b.no_live_data) {
      vdaStatus = 'n/a';
      versionCheck = { status: 'nodata', shortText: 'No data', actual: 'dead_bot', expected: exp.vda || '—', detail: 'Bot unreachable (SSH failed)' };
    } else if (b.vda_version === 'unknown' || b.vda_version === 'dead_bot') {
      vdaStatus = 'unknown';
      versionCheck = { status: 'unknown', shortText: 'Unknown', actual: b.vda_version, expected: exp.vda || '—', detail: 'VDA version missing' };
    } else if (!exp.vda) {
      vdaStatus = 'unknown';
      versionCheck = { status: 'unknown', shortText: b.vda_version, actual: b.vda_version, expected: 'Not set', detail: 'No expected VDA configured' };
    } else if (b.vda_version === exp.vda) {
      vdaStatus = 'match';
      versionCheck = { status: 'match', shortText: b.vda_version, actual: b.vda_version, expected: exp.vda, detail: `Matches expected ${exp.vda}` };
    } else {
      vdaStatus = 'differs';
      versionCheck = { status: 'mismatch', shortText: b.vda_version, actual: b.vda_version, expected: exp.vda, detail: `Running ${b.vda_version}, expected ${exp.vda}` };
    }

    // 2. FW
    let fwStatus;
    let fwDiffs = [];
    let fwWrongDiffs = [];
    let fwUnknownDiffs = [];
    let fwItems = [];
    let fwDiffers;
    let fwCheck;
    if (b.no_live_data) {
      fwStatus = 'n/a';
      fwDiffers = 'n/a';
      fwCheck = { status: 'nodata', shortText: 'No data', actual: 'dead_bot', expected: 'Baseline FW', diffs: [], detail: 'Bot unreachable (SSH failed)' };
    } else if (b.fw_error && b.fw_error !== 'dead_bot') {
      fwStatus = 'unreadable';
      fwDiffers = 'unknown';
      fwCheck = { status: 'unknown', shortText: 'Unknown', actual: b.fw_error, expected: 'Readable FW', diffs: [], detail: `Firmware unreadable (${b.fw_error})` };
    } else {
      for (const [comp, expVer] of Object.entries(exp.fw)) {
        const fwCol = FW_VERSIONS_PREFIX + comp;
        const actualVal = getStr(b.raw_row, fwCol) || getStr(b.raw_row, 'app_' + comp.toLowerCase().replace(/-/g, '_'));
        if (expVer === 'absent') {
          if (actualVal !== '') {
            const d = { component: comp, value: actualVal, usual: 'absent (not installed)', result: 'mismatch' };
            fwWrongDiffs.push(d);
            fwDiffs.push(d);
            fwItems.push({ component: comp, actual: actualVal, expected: 'absent (not installed)', result: 'mismatch' });
          } else {
            fwItems.push({ component: comp, actual: 'absent', expected: 'absent (not installed)', result: 'match' });
          }
        } else if (!actualVal) {
          const d = { component: comp, value: 'missing', usual: expVer, result: 'unknown' };
          fwUnknownDiffs.push(d);
          fwDiffs.push(d);
          fwItems.push({ component: comp, actual: 'missing', expected: expVer, result: 'unknown' });
        } else if (actualVal !== expVer) {
          const d = { component: comp, value: actualVal, usual: expVer, result: 'mismatch' };
          fwWrongDiffs.push(d);
          fwDiffs.push(d);
          fwItems.push({ component: comp, actual: actualVal, expected: expVer, result: 'mismatch' });
        } else {
          fwItems.push({ component: comp, actual: actualVal, expected: expVer, result: 'match' });
        }
      }
      const order = { mismatch: 0, unknown: 1, match: 2 };
      fwItems.sort((a, z) => order[a.result] - order[z.result] || a.component.localeCompare(z.component));

      if (fwWrongDiffs.length > 0) {
        fwStatus = 'differs';
        const first = fwWrongDiffs[0];
        const totalExtra = fwDiffs.length - 1;
        fwDiffers = `${first.component}: has ${first.value}, expected ${first.usual}${totalExtra > 0 ? ` +${totalExtra} more` : ''}`;
        fwCheck = {
          status: 'mismatch',
          shortText: `${fwWrongDiffs.length} differ`,
          actual: fwDiffs.map((d) => `${d.component}: ${d.value}`).join(', '),
          expected: fwDiffs.map((d) => `${d.component}: ${d.usual}`).join(', '),
          diffs: fwDiffs,
          detail: `${fwWrongDiffs.length} FW component(s) differ from baseline`,
        };
      } else if (fwUnknownDiffs.length > 0) {
        fwStatus = 'unknown';
        const first = fwUnknownDiffs[0];
        const totalExtra = fwUnknownDiffs.length - 1;
        fwDiffers = `unknown (${first.component}: missing, expected ${first.usual}${totalExtra > 0 ? ` +${totalExtra} more` : ''})`;
        fwCheck = {
          status: 'unknown',
          shortText: `${fwUnknownDiffs.length} unknown`,
          actual: fwUnknownDiffs.map((d) => `${d.component}: missing`).join(', '),
          expected: fwUnknownDiffs.map((d) => `${d.component}: ${d.usual}`).join(', '),
          diffs: fwUnknownDiffs,
          detail: `${fwUnknownDiffs.length} FW component(s) missing`,
        };
      } else {
        fwStatus = 'match';
        fwDiffers = 'all match';
        fwCheck = {
          status: 'match',
          shortText: 'All match',
          actual: `${Object.keys(exp.fw).length} checked`,
          expected: 'Matches baseline',
          diffs: [],
          detail: `All ${Object.keys(exp.fw).length} checked FW components match`,
        };
      }
    }

    // 3. Speed
    let speedCheck;
    if (b.no_live_data) {
      speedCheck = { status: 'nodata', shortText: 'No data', actual: 'dead_bot', expected: exp.speedPrimary !== null ? `${exp.speedPrimary} m/s` : '—', diffs: [], detail: 'Bot unreachable' };
    } else {
      const speedDiffs = [];
      let speedUnknown = false;
      const expP = exp.speedPrimary;
      if (expP !== null && expP !== undefined && Number.isFinite(expP)) {
        if (b.forward_top_speed === null) speedUnknown = true;
        else if (Math.abs(b.forward_top_speed - expP) > exp.speedTolerance) {
          speedDiffs.push({ field: 'forward_top_speed', actual: `${b.forward_top_speed}`, expected: `${expP}${exp.speedTolerance ? ` ±${exp.speedTolerance}` : ''}` });
        }
      }
      for (const ex of exp.speedExtras) {
        const expVal = safeFloat(ex.expected);
        if (expVal === null) continue;
        const actVal = safeFloat(getStr(b.raw_row, ex.column));
        const tol = Number.isFinite(Number(ex.tolerance)) ? Number(ex.tolerance) : 0;
        if (actVal === null) speedUnknown = true;
        else if (Math.abs(actVal - expVal) > tol) {
          speedDiffs.push({ field: ex.column.split('.').pop(), actual: `${actVal}`, expected: `${expVal}${tol ? ` ±${tol}` : ''}` });
        }
      }
      if (speedDiffs.length > 0) {
        const first = speedDiffs[0];
        speedCheck = {
          status: 'mismatch',
          shortText: speedDiffs.length === 1 ? `${first.actual} m/s` : `${speedDiffs.length} differ`,
          actual: speedDiffs.map((d) => `${d.field}: ${d.actual}`).join(', '),
          expected: speedDiffs.map((d) => `${d.field}: ${d.expected}`).join(', '),
          diffs: speedDiffs,
          detail: `Speed mismatch: ${speedDiffs.map((d) => `${d.field}=${d.actual} (expected ${d.expected})`).join('; ')}`,
        };
      } else if (speedUnknown || b.forward_top_speed === null) {
        speedCheck = {
          status: 'unknown',
          shortText: 'Unknown',
          actual: 'missing',
          expected: expP !== null && expP !== undefined ? `${expP} m/s` : '—',
          diffs: [],
          detail: 'Speed value missing',
        };
      } else {
        speedCheck = {
          status: 'match',
          shortText: `${b.forward_top_speed} m/s`,
          actual: `${b.forward_top_speed} m/s`,
          expected: expP !== null && expP !== undefined ? `${expP} m/s` : `${b.forward_top_speed} m/s`,
          diffs: [],
          detail: `Speed ${b.forward_top_speed} m/s matches baseline`,
        };
      }
    }

    // 4. Time (bot_time_utc vs collection time, plus ntp_synced)
    let timeCheck;
    if (b.no_live_data) {
      timeCheck = { status: 'nodata', shortText: 'No data', actual: 'dead_bot', expected: `≤ ±${exp.timeToleranceSec}s, NTP yes`, diffSec: null, detail: 'Bot unreachable' };
    } else {
      const botUtc = parseTimestampMs(b.bot_time_utc);
      const collParsed = parseTimestampMs(b.collected_at) || (importCreatedAt ? parseTimestampMs(importCreatedAt) : null);
      if (!botUtc) {
        timeCheck = {
          status: 'unknown',
          shortText: 'Unknown',
          actual: b.bot_time_local !== 'unknown' ? b.bot_time_local : 'unknown',
          expected: `≤ ±${exp.timeToleranceSec}s${exp.requireNtp ? ', NTP yes' : ''}`,
          diffSec: null,
          detail: 'bot_time_utc missing or unreadable',
        };
      } else {
        let diffSec = null;
        if (collParsed) {
          const collUtcMs = collParsed.hasTz ? collParsed.ms : (collParsed.ms + collectionTzOffsetMs);
          diffSec = Math.round((botUtc.ms - collUtcMs) / 1000);
        } else if (b.time_drift_sec !== null) {
          diffSec = Math.round(b.time_drift_sec);
        }
        const ntpStr = String(b.ntp_synced || '').trim().toLowerCase();
        const ntpOk = !exp.requireNtp || ntpStr === 'yes';
        const diffExceeds = diffSec !== null && Math.abs(diffSec) > exp.timeToleranceSec;
        const diffLabel = diffSec !== null ? `${diffSec >= 0 ? '+' : ''}${diffSec} s` : 'diff n/a';

        if (diffExceeds) {
          timeCheck = {
            status: 'mismatch',
            shortText: diffLabel,
            actual: `${b.bot_time_local} (${diffLabel}, NTP: ${b.ntp_synced})`,
            expected: `Within ±${exp.timeToleranceSec}s${exp.requireNtp ? ', NTP yes' : ''}`,
            diffSec,
            detail: `Clock off by ${diffLabel} (limit ±${exp.timeToleranceSec}s)`,
          };
        } else if (!ntpOk) {
          timeCheck = {
            status: 'mismatch',
            shortText: ntpStr === 'unknown' || !ntpStr ? 'NTP ?' : 'NTP off',
            actual: `${b.bot_time_local} (NTP: ${b.ntp_synced || 'missing'}, ${diffLabel})`,
            expected: `NTP yes, within ±${exp.timeToleranceSec}s`,
            diffSec,
            detail: `NTP not synced (${b.ntp_synced || 'empty'})`,
          };
        } else {
          timeCheck = {
            status: 'match',
            shortText: 'Synced',
            actual: `${b.bot_time_local} (${diffLabel}, NTP: ${b.ntp_synced})`,
            expected: `Within ±${exp.timeToleranceSec}s${exp.requireNtp ? ', NTP yes' : ''}`,
            diffSec,
            detail: `Bot time ${b.bot_time_local} (${diffLabel}, NTP ${b.ntp_synced})`,
          };
        }
      }
    }

    // 5. PLC (exact match against expected PLC IP; any other or multiple IPs is mismatch)
    let plcStatus;
    let plcCheck;
    if (b.no_live_data) {
      plcStatus = 'n/a';
      plcCheck = { status: 'nodata', shortText: 'No data', actual: 'dead_bot', expected: exp.plcIp || '—', detail: 'Bot unreachable' };
    } else if (!exp.plcIp) {
      plcStatus = 'yes';
      plcCheck = { status: 'match', shortText: b.plc_ab_master_ip, actual: b.plc_ab_master_ip, expected: 'Ignored', detail: 'PLC check disabled in baseline' };
    } else {
      const ipTrim = b.plc_ip_raw.trim();
      const cfgLow = b.plc_raw_cfg.trim().toLowerCase();
      if (ipTrim === exp.plcIp) {
        plcStatus = 'yes';
        plcCheck = { status: 'match', shortText: ipTrim, actual: ipTrim, expected: exp.plcIp, detail: `PLC IP matches ${exp.plcIp}` };
      } else if ((!ipTrim && (!cfgLow || cfgLow === 'unknown')) || ipTrim.toLowerCase() === 'unknown') {
        plcStatus = 'unknown';
        plcCheck = { status: 'unknown', shortText: 'Unknown', actual: b.plc_ab_master_ip, expected: exp.plcIp, detail: 'PLC IP unknown or empty' };
      } else {
        plcStatus = 'no';
        plcCheck = { status: 'mismatch', shortText: ipTrim || 'Not set', actual: ipTrim || '(empty)', expected: exp.plcIp, detail: `PLC IP is "${ipTrim || 'empty'}", expected "${exp.plcIp}"` };
      }
    }

    // 6. Map
    let mapUnusual = false;
    let mapCheck;
    if (b.no_live_data) {
      mapCheck = { status: 'nodata', shortText: 'No data', actual: 'dead_bot', expected: exp.mapMd5 || exp.mapGroup || '—', detail: 'Bot unreachable' };
    } else if (b.map_status !== 'ok') {
      if (b.map_status === 'unknown') {
        mapUnusual = true;
        mapCheck = { status: 'unknown', shortText: 'Unknown', actual: `map_status=${b.map_status}`, expected: exp.mapMd5 || exp.mapGroup || 'map_status=ok', detail: 'Map status unknown' };
      } else {
        mapUnusual = true;
        mapCheck = { status: 'mismatch', shortText: b.map_status, actual: `${b.map_status} (${b.map_group})`, expected: `ok (${exp.mapGroup || exp.mapMd5 || 'usual'})`, detail: `map_status = ${b.map_status}` };
      }
    } else {
      const md5Mismatch = Boolean(exp.mapMd5) && b.map_md5 !== exp.mapMd5;
      const grpMismatch = Boolean(exp.mapGroup) && b.map_group !== exp.mapGroup;
      if (md5Mismatch || grpMismatch) {
        mapUnusual = true;
        mapCheck = {
          status: 'mismatch',
          shortText: b.map_group !== 'unknown' ? b.map_group : b.map_md5.slice(0, 8),
          actual: `${b.map_group} (${b.map_md5})`,
          expected: `${exp.mapGroup || 'any'} (${exp.mapMd5 || 'any'})`,
          detail: md5Mismatch ? `Map MD5 ${b.map_md5} != ${exp.mapMd5}` : `Map group ${b.map_group} != ${exp.mapGroup}`,
        };
      } else {
        mapCheck = {
          status: 'match',
          shortText: b.map_group !== 'unknown' ? b.map_group : 'OK',
          actual: `${b.map_group} (${b.map_md5})`,
          expected: `${exp.mapGroup || b.map_group} (${exp.mapMd5 || b.map_md5})`,
          detail: `Map matches (${b.map_group})`,
        };
      }
    }

    // 7. Disk / RAM
    let diskRamCheck;
    if (b.no_live_data) {
      diskRamCheck = { status: 'nodata', shortText: 'No data', actual: 'dead_bot', expected: `Disk ≤${exp.diskThresh}%, RAM ≤${exp.ramThresh}%`, detail: 'Bot unreachable' };
    } else if (b.disk_use === null && b.ram_use === null) {
      diskRamCheck = { status: 'unknown', shortText: 'Unknown', actual: 'missing', expected: `Disk ≤${exp.diskThresh}%, RAM ≤${exp.ramThresh}%`, detail: 'Disk and RAM telemetry missing' };
    } else {
      const diskOver = b.disk_use !== null && b.disk_use > exp.diskThresh;
      const ramOver = b.ram_use !== null && b.ram_use > exp.ramThresh;
      const dTxt = b.disk_use !== null ? `${Math.round(b.disk_use)}%` : '?';
      const rTxt = b.ram_use !== null ? `${b.ram_use.toFixed(0)}%` : '?';
      if (diskOver || ramOver) {
        const parts = [];
        if (diskOver) parts.push(`Disk ${Math.round(b.disk_use)}%`);
        if (ramOver) parts.push(`RAM ${b.ram_use.toFixed(1)}%`);
        diskRamCheck = {
          status: 'mismatch',
          shortText: parts.join(' · '),
          actual: `Disk ${dTxt}, RAM ${rTxt}`,
          expected: `Disk ≤${exp.diskThresh}%, RAM ≤${exp.ramThresh}%`,
          detail: `${parts.join(', ')} above threshold`,
        };
      } else {
        diskRamCheck = {
          status: 'match',
          shortText: `D ${dTxt} · R ${rTxt}`,
          actual: `Disk ${dTxt}, RAM ${rTxt}`,
          expected: `Disk ≤${exp.diskThresh}%, RAM ≤${exp.ramThresh}%`,
          detail: `Within limits (Disk ${dTxt}, RAM ${rTxt})`,
        };
      }
    }

    const checks = {
      version: versionCheck,
      fw: fwCheck,
      speed: speedCheck,
      time: timeCheck,
      plc: plcCheck,
      map: mapCheck,
      diskRam: diskRamCheck,
    };

    const statuses = Object.values(checks).map((c) => c.status);
    const hasMismatch = statuses.includes('mismatch');
    const hasUnknown = statuses.includes('unknown');
    const complianceStatus = b.no_live_data ? 'nodata' : (hasMismatch ? 'mismatch' : (hasUnknown ? 'unknown' : 'match'));

    // Derive Alerts directly from checks so Dashboard, Compliance, and Alerts always agree
    const alerts = [];
    if (b.is_dead) {
      alerts.push({
        code: 'dead_bot',
        severity: 'critical',
        text: b.has_cached_data ? `dead_bot (cached from #${b.stale_from.importId})` : 'dead_bot (SSH failed)',
      });
    }
    if (!b.no_live_data) {
      if (diskRamCheck.status === 'mismatch') {
        const sev = b.disk_use !== null && b.disk_use >= CRITICAL_DISK_PCT ? 'critical' : 'warning';
        alerts.push({ code: 'disk_ram_high', severity: sev, text: diskRamCheck.shortText });
      }
      if (mapCheck.status === 'mismatch' || (mapCheck.status === 'unknown' && b.map_status !== 'ok')) {
        const sev = b.map_status === 'missing' ? 'critical' : 'warning';
        alerts.push({ code: 'map_issue', severity: sev, text: mapCheck.detail });
      }
      if (plcCheck.status === 'mismatch' || plcCheck.status === 'unknown') {
        alerts.push({ code: 'plc_issue', severity: 'warning', text: `PLC ${plcStatus} (${b.plc_ab_master_ip})` });
      }
      if (versionCheck.status === 'mismatch') {
        alerts.push({ code: 'vda_unusual', severity: 'warning', text: `VDA ${b.vda_version} != ${exp.vda}` });
      }
      if (fwCheck.status === 'mismatch') {
        alerts.push({ code: 'fw_differs', severity: 'warning', text: `${fwDiffs.length} FW component(s) differ` });
      } else if (fwCheck.status === 'unknown') {
        alerts.push({ code: 'fw_unreadable', severity: 'warning', text: 'firmware unreadable' });
      }
      if (speedCheck.status === 'mismatch') {
        alerts.push({ code: 'speed_unusual', severity: 'warning', text: speedCheck.detail });
      }
      if (timeCheck.status === 'mismatch') {
        alerts.push({ code: 'time_mismatch', severity: 'warning', text: timeCheck.detail });
      }
    }

    return {
      ...b,
      plc_status: plcStatus,
      vda_status: vdaStatus,
      vda_unusual: vdaStatus === 'differs',
      usual_vda: exp.vda || usualVda[typ],
      fw_status: fwStatus,
      fw_diffs: fwDiffs,
      fw_wrong_diffs: fwWrongDiffs,
      fw_unknown_diffs: fwUnknownDiffs,
      fw_items: fwItems,
      fw_diff_count: fwWrongDiffs.length,
      fw_unknown_count: fwUnknownDiffs.length,
      fw_differs: fwDiffers,
      fw_diff_components: fwWrongDiffs.map((d) => d.component),
      map_unusual: mapUnusual,
      checks,
      hasMismatch,
      complianceStatus,
      alerts,
      alert_count: alerts.length,
      has_critical: alerts.some((a) => a.severity === 'critical'),
    };
  });

  // Map tables per type
  const mapTables = {};
  for (const typ of ['HTM', 'VTM']) {
    const typBots = bots.filter((b) => b.type === typ);
    const expMd5 = expectedByType[typ].mapMd5 || usualMapMd5[typ];
    const groups = new Map();
    const nonOkBots = [];
    const deadBots = [];
    for (const b of typBots) {
      if (b.is_dead) {
        deadBots.push({ id: b.id, ip: b.ip });
      }
      if (b.no_live_data) continue;
      if (b.map_status !== 'ok') {
        nonOkBots.push({ id: b.id, ip: b.ip, map_status: b.map_status, map_group: b.map_group });
      }
      const key = `${b.map_md5}\u0001${b.map_group}`;
      if (!groups.has(key)) groups.set(key, { md5: b.map_md5, group: b.map_group, bots: [] });
      groups.get(key).bots.push(b);
    }
    const distinctMaps = [...groups.values()]
      .sort((a, b) => b.bots.length - a.bots.length)
      .map((g) => {
        const mods = g.bots.map((x) => x.map_modified).filter((m) => m !== 'unknown').sort();
        const modRange = mods.length === 1 ? mods[0] : (mods.length > 1 ? `${mods[0]} .. ${mods[mods.length - 1]}` : 'unknown');
        const sizes = g.bots.map((x) => x.map_size_bytes).filter((s) => s !== null);
        return {
          map_group: g.group,
          map_md5: g.md5,
          is_usual: Boolean(expMd5) && g.md5 === expMd5,
          count: g.bots.length,
          size_bytes: sizes.length ? sizes[0] : null,
          modified_range: modRange,
          bots: g.bots.map((x) => ({ id: x.id, ip: x.ip, status: x.map_status })),
        };
      });
    mapTables[typ] = { usual_md5: expMd5, distinct_maps: distinctMaps, non_ok_bots: nonOkBots, dead_bots: deadBots };
  }

  // FW & VDA per-type report (uses active baseline expected values!)
  const fwVdaReport = {};
  for (const typ of ['HTM', 'VTM']) {
    const typBots = bots.filter((b) => b.type === typ);
    const typReach = typBots.filter((b) => !b.no_live_data);
    const exp = expectedByType[typ];
    const expVda = exp.vda;

    const vdaGroups = new Map();
    for (const b of typReach) {
      if (!vdaGroups.has(b.vda_version)) vdaGroups.set(b.vda_version, []);
      vdaGroups.get(b.vda_version).push(b);
    }
    const vdaVersions = [...vdaGroups.entries()]
      .sort((a, b) => {
        const aDiff = a[0] !== expVda ? 1 : 0;
        const bDiff = b[0] !== expVda ? 1 : 0;
        if (aDiff !== bDiff) return aDiff - bDiff;
        if (b[1].length !== a[1].length) return b[1].length - a[1].length;
        return a[0].localeCompare(b[0]);
      })
      .map(([ver, grp]) => ({
        version: ver,
        count: grp.length,
        is_usual: ver === expVda,
        bots: ver === expVda ? [] : grp.map((x) => ({ id: x.id, ip: x.ip })),
      }));

    const vdaMatchCount = typReach.filter((b) => b.vda_status === 'match').length;
    const vdaWrongCount = typReach.filter((b) => b.vda_status === 'differs').length;

    const readableBots = typReach.filter((b) => b.fw_status !== 'unreadable');
    const unreadableBots = typReach.filter((b) => b.fw_status === 'unreadable').map((b) => ({
      id: b.id, ip: b.ip, vda_version: b.vda_version, fw_error: b.fw_error,
    }));
    const differsBots = readableBots.filter((b) => b.fw_status === 'differs').map((b) => ({
      id: b.id, ip: b.ip, vda_version: b.vda_version, fw_diff_count: b.fw_diff_count, fw_diffs: b.fw_diffs,
    }));

    const components = Object.entries(exp.fw).map(([shortName, expVal]) => {
      const fwCol = FW_VERSIONS_PREFIX + shortName;
      const variantsMap = new Map();
      let wrongOnlyCnt = 0;
      let missingOnlyCnt = 0;
      for (const b of readableBots) {
        const rawV = getStr(b.raw_row, fwCol) || getStr(b.raw_row, 'app_' + shortName.toLowerCase().replace(/-/g, '_'));
        const normVal = rawV || 'absent';
        if (!variantsMap.has(normVal)) variantsMap.set(normVal, []);
        variantsMap.get(normVal).push(b);
        if (expVal === 'absent') {
          if (rawV !== '') wrongOnlyCnt++;
        } else if (!rawV) {
          missingOnlyCnt++;
        } else if (rawV !== expVal) {
          wrongOnlyCnt++;
        }
      }
      const usualCnt = (variantsMap.get(expVal) || []).length;
      const wrongCnt = readableBots.length - usualCnt;
      const variants = [...variantsMap.entries()]
        .sort((a, b) => {
          const aDiff = a[0] !== expVal ? 1 : 0;
          const bDiff = b[0] !== expVal ? 1 : 0;
          if (aDiff !== bDiff) return aDiff - bDiff;
          if (b[1].length !== a[1].length) return b[1].length - a[1].length;
          return a[0].localeCompare(b[0]);
        })
        .map(([val, grp]) => ({
          value: val === 'absent' ? 'absent (not installed)' : val,
          count: grp.length,
          is_usual: val === expVal,
          bots: val === expVal ? [] : grp.map((x) => ({ id: x.id, ip: x.ip })),
        }));
      const wrongVariants = variants.filter((vr) => !vr.is_usual);
      const mostCommonActual = wrongVariants.length ? wrongVariants[0].value : null;
      return {
        component: shortName,
        usual: expVal === 'absent' ? 'absent (not installed)' : expVal,
        usual_count: usualCnt,
        wrong_count: wrongCnt,
        wrong_only_count: wrongOnlyCnt,
        missing_count: missingOnlyCnt,
        most_common_actual: mostCommonActual,
        mismatch_ratio: readableBots.length ? wrongOnlyCnt / readableBots.length : 0,
        has_diff: wrongCnt > 0,
        variants,
      };
    }).sort((a, b) => {
      if (a.has_diff !== b.has_diff) return a.has_diff ? -1 : 1;
      if (b.wrong_count !== a.wrong_count) return b.wrong_count - a.wrong_count;
      return a.component.localeCompare(b.component);
    });

    fwVdaReport[typ] = {
      vda: {
        usual: expVda,
        reachable_count: typReach.length,
        match_count: vdaMatchCount,
        wrong_count: vdaWrongCount,
        versions: vdaVersions,
      },
      fw: {
        readable_count: readableBots.length,
        match_count: readableBots.length - differsBots.length,
        differs_count: differsBots.length,
        unreadable_count: unreadableBots.length,
        differs_bots: differsBots,
        unreadable_bots: unreadableBots,
        components,
      },
    };
  }

  const getColumnsForType = buildGetColumnsForType({
    computedNames: COMPUTED_COLUMN_META.map((c) => c.name),
    headers,
    prelimBots,
    expectedByType,
  });

  return {
    baseline: { id: baseline.id, name: baseline.name },
    baselines,
    bots,
    map_tables: mapTables,
    fw_vda_report: fwVdaReport,
    getColumnsForType,
    collection_tz_offset_ms: collectionTzOffsetMs,
  };
}
