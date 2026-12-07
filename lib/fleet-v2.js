// Fleet Health v2 analysis engine (mirrors dashboard/app.py logic for Next.js + Postgres).
import { FW_VERSIONS_PREFIX, HTM_SPEED_COL, VTM_SPEED_COL } from './constants.js';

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
  { name: 'type', label: 'Type', group: 'Identity' },
  { name: 'fw_differs', label: 'FW components', group: 'Firmware versions' },
  { name: 'plc_status', label: 'PLC configured', group: 'PLC' },
  { name: 'ram_use', label: 'RAM in use', group: 'System' },
  { name: 'disk_use', label: 'Disk use', group: 'System' },
  { name: 'forward_top_speed', label: 'Forward top speed', group: 'Speed (BOOTS)' },
];

export const COLUMN_LABELS = {
  id: 'Bot',
  type: 'Type',
  ip: 'IP',
  vda_version: 'VDA version',
  fw_differs: 'FW components',
  bot_time_local: 'Bot time',
  map_group: 'Map group',
  map_modified: 'Map modified',
  plc_status: 'PLC configured',
  plc_ab_master_ip: 'PLC master IP',
  ram_use: 'RAM in use',
  disk_use: 'Disk use',
  forward_top_speed: 'Forward top speed',
};

const IDENTITY_COLS = new Set([
  'id', 'ip', 'api_version', 'vda_version', 'collected_at',
  'vv_description', 'speed_config_dir', 'speed_config_error',
  'firmware_configs_error', 'camera_configs_raw',
]);
const TIME_COLS = new Set(['bot_time_local', 'bot_time_utc', 'time_drift_sec', 'ntp_synced', 'time_error']);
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
  if (IDENTITY_COLS.has(colName)) return 'Identity';
  if (TIME_COLS.has(colName)) return 'Time';
  if (colName.startsWith('map_')) return 'Map';
  if (colName.startsWith('plc_')) return 'PLC';
  if (colName.startsWith('sys.')) return 'System';
  if (colName.startsWith(FW_VERSIONS_PREFIX)) return 'Firmware versions';
  if (colName.startsWith('speed.')) return 'Speed (BOOTS)';
  if (colName.startsWith('cam.')) return 'Camera';
  if (colName.startsWith('fw.')) return 'Firmware & Config';
  return 'Other';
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
 * Evaluate all alert rules for one bot against current thresholds (never uses live bot_status).
 */
export function evaluateBotAlerts(bot, baselines, diskThresh = DEFAULT_DISK_THRESHOLD, ramThresh = DEFAULT_RAM_THRESHOLD) {
  const alerts = [];
  const typ = bot.type;

  if (bot.is_dead) {
    alerts.push({ code: 'dead_bot', severity: 'critical', text: 'dead_bot (SSH failed)' });
    return alerts;
  }

  if (bot.disk_use !== null && bot.disk_use > diskThresh) {
    const sev = bot.disk_use >= CRITICAL_DISK_PCT ? 'critical' : 'warning';
    alerts.push({ code: 'disk_high', severity: sev, text: `disk ${Math.round(bot.disk_use)}% (> ${Math.round(diskThresh)}%)` });
  }

  if (bot.ram_use !== null && bot.ram_use > ramThresh) {
    alerts.push({ code: 'ram_high', severity: 'warning', text: `RAM ${bot.ram_use.toFixed(1)}% (> ${Math.round(ramThresh)}%)` });
  }

  const usualMd5 = baselines.usual_map_md5[typ];
  if (bot.map_status !== 'ok') {
    const sev = bot.map_status === 'missing' ? 'critical' : 'warning';
    alerts.push({ code: 'map_issue', severity: sev, text: `map_status = ${bot.map_status} (group ${bot.map_group})` });
  } else if (usualMd5 && bot.map_md5 !== usualMd5) {
    alerts.push({ code: 'map_unusual', severity: 'warning', text: `map differs from ${typ} usual (group ${bot.map_group})` });
  }

  if (bot.plc_status === 'no' || bot.plc_status === 'unknown') {
    const ipNote = bot.plc_ab_master_ip !== 'unknown' ? bot.plc_ab_master_ip : 'empty/unknown';
    alerts.push({ code: 'plc_issue', severity: 'warning', text: `PLC ${bot.plc_status} (${ipNote})` });
  }

  const uVda = baselines.usual_vda[typ];
  if (uVda && bot.vda_version !== 'unknown' && bot.vda_version !== 'dead_bot' && bot.vda_version !== uVda) {
    alerts.push({ code: 'vda_unusual', severity: 'warning', text: `VDA ${bot.vda_version} != ${uVda}` });
  }

  if (bot.fw_status === 'unreadable') {
    alerts.push({ code: 'fw_unreadable', severity: 'warning', text: 'firmware unreadable' });
  } else if (bot.fw_diff_count > 0) {
    alerts.push({ code: 'fw_differs', severity: 'warning', text: `${bot.fw_diff_count} FW component(s) differ` });
  }

  const uSpd = baselines.usual_speed[typ];
  if (uSpd !== null && uSpd !== undefined && bot.forward_top_speed !== null && bot.forward_top_speed !== uSpd) {
    alerts.push({ code: 'speed_unusual', severity: 'warning', text: `speed ${bot.forward_top_speed} != ${uSpd}` });
  }

  return alerts;
}

/**
 * Compute the 5 KPI card counts for a given (possibly filtered) list of bots.
 */
export function computeKpisV2(bots) {
  const total = bots.length;
  let htm = 0;
  let vtm = 0;
  let dead = 0;
  let fwWrong = 0;
  let fwUnreadable = 0;
  let mapUnusual = 0;
  let plcYes = 0;
  let plcNo = 0;
  for (const b of bots) {
    if (b.type === 'HTM') htm++;
    else if (b.type === 'VTM') vtm++;
    if (b.is_dead) dead++;
    if (b.fw_status === 'differs') fwWrong++;
    else if (b.fw_status === 'unreadable') fwUnreadable++;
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
    fw_unreadable: fwUnreadable,
    fw_differs: fwWrong + fwUnreadable,
    map_unusual: mapUnusual,
    plc_yes: plcYes,
    plc_no: plcNo,
    plc_other: total - plcYes - plcNo,
  };
}

/**
 * Build the complete v2 dashboard model from saved Postgres snapshot records.
 */
export function analyzeFleetV2(records, { diskThresh = DEFAULT_DISK_THRESHOLD, ramThresh = DEFAULT_RAM_THRESHOLD } = {}) {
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

    const plcRawCfg = getStr(raw, 'plc_configured');
    const plcIp = getStr(raw, 'plc_ab_master_ip');
    let plcStatus;
    if (isDead) plcStatus = 'n/a';
    else if (!plcRawCfg && !plcIp) plcStatus = 'unknown';
    else if (plcRawCfg.toLowerCase() === 'unknown' || plcIp.toLowerCase() === 'unknown') plcStatus = 'unknown';
    else if (plcIp.trim() === EXPECTED_PLC_IP) plcStatus = 'yes';
    else plcStatus = 'no';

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
      plc_status: plcStatus,
      plc_ab_master_ip: plcIp || (isDead ? 'n/a' : 'unknown'),
      ram_use: ramUse,
      disk_use: diskUse,
      forward_top_speed: fwdSpeed,
      fw_error: getStr(raw, 'firmware_configs_error'),
    };
  });

  // Compute per-type usual baselines among reachable bots
  const usualVda = {};
  const usualMapMd5 = {};
  const usualSpeed = {};
  const usualFw = { HTM: {}, VTM: {} };

  for (const typ of ['HTM', 'VTM']) {
    const reach = prelimBots.filter((b) => b.type === typ && !b.is_dead);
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

  const baselines = {
    usual_vda: usualVda,
    usual_map_md5: usualMapMd5,
    usual_speed: usualSpeed,
    usual_fw: usualFw,
  };

  // Second pass: per-bot VDA & FW checks + alerts
  prelimBots.sort((a, b) => compareIds(a.id, b.id));
  const bots = prelimBots.map((b) => {
    const typ = b.type;
    const uVda = usualVda[typ];
    let vdaStatus;
    let vdaUnusual = false;
    if (b.is_dead) vdaStatus = 'n/a';
    else if (b.vda_version === 'unknown' || b.vda_version === 'dead_bot') vdaStatus = 'unknown';
    else if (uVda && b.vda_version !== uVda) {
      vdaStatus = 'differs';
      vdaUnusual = true;
    } else {
      vdaStatus = 'match';
    }

    let fwStatus;
    let fwDiffs = [];
    let fwDiffers;
    if (b.is_dead) {
      fwStatus = 'n/a';
      fwDiffers = 'n/a';
    } else if (b.fw_error && b.fw_error !== 'dead_bot') {
      fwStatus = 'unreadable';
      fwDiffers = 'unreadable';
    } else {
      for (const [fwCol, usualVal] of Object.entries(usualFw[typ])) {
        const actualVal = getStr(b.raw_row, fwCol);
        if (actualVal !== usualVal) {
          fwDiffs.push({
            component: fwCol.slice(FW_VERSIONS_PREFIX.length),
            value: actualVal || 'missing',
            usual: usualVal || 'absent (not installed)',
          });
        }
      }
      fwStatus = fwDiffs.length ? 'differs' : 'match';
      fwDiffers = fwDiffs.length ? `${fwDiffs.length} differ` : 'all match';
    }

    const uMd5 = usualMapMd5[typ];
    const mapUnusual = !b.is_dead && (b.map_status !== 'ok' || (uMd5 !== null && b.map_md5 !== uMd5));

    const enriched = {
      ...b,
      vda_status: vdaStatus,
      vda_unusual: vdaUnusual,
      usual_vda: uVda,
      fw_status: fwStatus,
      fw_diffs: fwDiffs,
      fw_diff_count: fwDiffs.length,
      fw_differs: fwDiffers,
      fw_diff_components: fwDiffs.map((d) => d.component),
      map_unusual: mapUnusual,
    };
    const alerts = evaluateBotAlerts(enriched, baselines, diskThresh, ramThresh);
    return {
      ...enriched,
      alerts,
      alert_count: alerts.length,
      has_critical: alerts.some((a) => a.severity === 'critical'),
    };
  });

  // Map tables per type
  const mapTables = {};
  for (const typ of ['HTM', 'VTM']) {
    const typBots = bots.filter((b) => b.type === typ);
    const uMd5 = usualMapMd5[typ];
    const groups = new Map();
    const nonOkBots = [];
    const deadBots = [];
    for (const b of typBots) {
      if (b.is_dead) {
        deadBots.push({ id: b.id, ip: b.ip });
        continue;
      }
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
          is_usual: uMd5 !== null && g.md5 === uMd5,
          count: g.bots.length,
          size_bytes: sizes.length ? sizes[0] : null,
          modified_range: modRange,
          bots: g.bots.map((x) => ({ id: x.id, ip: x.ip, status: x.map_status })),
        };
      });
    mapTables[typ] = { usual_md5: uMd5, distinct_maps: distinctMaps, non_ok_bots: nonOkBots, dead_bots: deadBots };
  }

  // FW & VDA per-type report
  const fwVdaReport = {};
  for (const typ of ['HTM', 'VTM']) {
    const typBots = bots.filter((b) => b.type === typ);
    const typReach = typBots.filter((b) => !b.is_dead);
    const uVda = usualVda[typ];

    const vdaGroups = new Map();
    for (const b of typReach) {
      if (!vdaGroups.has(b.vda_version)) vdaGroups.set(b.vda_version, []);
      vdaGroups.get(b.vda_version).push(b);
    }
    const vdaVersions = [...vdaGroups.entries()]
      .sort((a, b) => {
        const aDiff = a[0] !== uVda ? 1 : 0;
        const bDiff = b[0] !== uVda ? 1 : 0;
        if (aDiff !== bDiff) return aDiff - bDiff;
        if (b[1].length !== a[1].length) return b[1].length - a[1].length;
        return a[0].localeCompare(b[0]);
      })
      .map(([ver, grp]) => ({
        version: ver,
        count: grp.length,
        is_usual: ver === uVda,
        bots: ver === uVda ? [] : grp.map((x) => ({ id: x.id, ip: x.ip })),
      }));

    const vdaMatchCount = typReach.filter((b) => !b.vda_unusual && b.vda_version !== 'unknown' && b.vda_version !== 'dead_bot').length;
    const vdaWrongCount = typReach.filter((b) => b.vda_unusual).length;

    const readableBots = typReach.filter((b) => b.fw_status !== 'unreadable');
    const unreadableBots = typReach.filter((b) => b.fw_status === 'unreadable').map((b) => ({
      id: b.id, ip: b.ip, vda_version: b.vda_version, fw_error: b.fw_error,
    }));
    const differsBots = readableBots.filter((b) => b.fw_status === 'differs').map((b) => ({
      id: b.id, ip: b.ip, vda_version: b.vda_version, fw_diff_count: b.fw_diff_count, fw_diffs: b.fw_diffs,
    }));

    const components = Object.entries(usualFw[typ]).map(([fwCol, usualVal]) => {
      const shortName = fwCol.slice(FW_VERSIONS_PREFIX.length);
      const variantsMap = new Map();
      for (const b of readableBots) {
        const val = getStr(b.raw_row, fwCol);
        if (!variantsMap.has(val)) variantsMap.set(val, []);
        variantsMap.get(val).push(b);
      }
      const usualCnt = (variantsMap.get(usualVal) || []).length;
      const wrongCnt = readableBots.length - usualCnt;
      const variants = [...variantsMap.entries()]
        .sort((a, b) => {
          const aDiff = a[0] !== usualVal ? 1 : 0;
          const bDiff = b[0] !== usualVal ? 1 : 0;
          if (aDiff !== bDiff) return aDiff - bDiff;
          if (b[1].length !== a[1].length) return b[1].length - a[1].length;
          return a[0].localeCompare(b[0]);
        })
        .map(([val, grp]) => ({
          value: val || 'absent (not installed)',
          count: grp.length,
          is_usual: val === usualVal,
          bots: val === usualVal ? [] : grp.map((x) => ({ id: x.id, ip: x.ip })),
        }));
      return {
        component: shortName,
        usual: usualVal || 'absent (not installed)',
        usual_count: usualCnt,
        wrong_count: wrongCnt,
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
        usual: uVda,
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

  // Column catalog (computed + all fields saved in records)
  const columnsCatalog = [];
  const seenCols = new Set();
  for (const cm of COMPUTED_COLUMN_META) {
    columnsCatalog.push({ ...cm, is_computed: true });
    seenCols.add(cm.name);
  }
  for (const col of headers.sort()) {
    if (seenCols.has(col)) continue;
    seenCols.add(col);
    columnsCatalog.push({ name: col, label: col, group: classifyColumnGroup(col), is_computed: false });
  }

  return {
    baselines,
    bots,
    map_tables: mapTables,
    fw_vda_report: fwVdaReport,
    columns_catalog: columnsCatalog,
  };
}
