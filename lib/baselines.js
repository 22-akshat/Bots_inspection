// Named Baseline v2 model, defaults, validation, fleet proposal, and version history diffing.
import { DEFAULT_BASELINES } from './default-baselines.js';
import { FW_VERSIONS_PREFIX, HTM_SPEED_COL, VTM_SPEED_COL } from './constants.js';

export const BASELINES_SETTING_KEY = 'baselinesV2';
const MAX_HISTORY_VERSIONS = 40;

export const DEFAULT_VTM_CAMERA_RECHECK = {
  enable: '0',
  position: '700',
  threshold: '25',
};

function fwMapFromLegacy(blObj) {
  const out = {};
  for (const [app, entry] of Object.entries(blObj || {})) {
    const key = app === 'FlashHoldMC' ? 'FlashHoldMC_9' : app;
    if (entry && entry.v) out[key] = String(entry.v).trim();
  }
  return out;
}

export function emptyTypeBaseline(type = 'HTM') {
  const legacy = DEFAULT_BASELINES[type.toLowerCase()] || {};
  return {
    vdaVersion: '',
    fwVersions: fwMapFromLegacy(legacy),
    speed: {
      primary: '',
      tolerance: 0,
      extras: [],
    },
    time: {
      toleranceSec: 60,
      requireNtpSynced: true,
    },
    plc: {
      expectedIp: '10.70.0.76',
    },
    map: {
      expectedMd5: '',
      expectedGroup: '',
    },
    thresholds: {
      diskPct: 85,
      ramPct: 85,
    },
    ...(String(type).toUpperCase() === 'VTM'
      ? { cameraRecheck: { ...DEFAULT_VTM_CAMERA_RECHECK } }
      : {}),
  };
}

export function cloneTypeBaseline(src, type = 'HTM') {
  const base = emptyTypeBaseline(type);
  const s = src && typeof src === 'object' ? src : {};
  const fw = {};
  for (const [k, v] of Object.entries(s.fwVersions || base.fwVersions)) {
    const comp = String(k).trim();
    const val = String(v ?? '').trim();
    if (comp) fw[comp] = val;
  }
  const extras = Array.isArray(s.speed?.extras)
    ? s.speed.extras
        .map((e) => ({
          column: String(e?.column || '').trim(),
          expected: String(e?.expected ?? '').trim(),
          tolerance: Number.isFinite(Number(e?.tolerance)) && Number(e?.tolerance) >= 0 ? Number(e.tolerance) : 0,
        }))
        .filter((e) => e.column)
    : [];

  return {
    vdaVersion: String(s.vdaVersion ?? '').trim(),
    fwVersions: fw,
    speed: {
      primary: String(s.speed?.primary ?? '').trim(),
      tolerance: Number.isFinite(Number(s.speed?.tolerance)) && Number(s.speed?.tolerance) >= 0 ? Number(s.speed.tolerance) : 0,
      extras,
    },
    time: {
      toleranceSec: Number.isFinite(Number(s.time?.toleranceSec)) && Number(s.time?.toleranceSec) >= 0 ? Number(s.time.toleranceSec) : 60,
      requireNtpSynced: s.time?.requireNtpSynced !== false,
    },
    plc: {
      expectedIp: String(s.plc?.expectedIp ?? '10.70.0.76').trim(),
    },
    map: {
      expectedMd5: String(s.map?.expectedMd5 ?? '').trim(),
      expectedGroup: String(s.map?.expectedGroup ?? '').trim(),
    },
    thresholds: {
      diskPct: Number.isFinite(Number(s.thresholds?.diskPct)) && Number(s.thresholds?.diskPct) > 0 ? Number(s.thresholds.diskPct) : 85,
      ramPct: Number.isFinite(Number(s.thresholds?.ramPct)) && Number(s.thresholds?.ramPct) > 0 ? Number(s.thresholds.ramPct) : 85,
    },
    ...(String(type).toUpperCase() === 'VTM'
      ? {
          cameraRecheck: {
            enable: String(s.cameraRecheck?.enable ?? DEFAULT_VTM_CAMERA_RECHECK.enable).trim() || DEFAULT_VTM_CAMERA_RECHECK.enable,
            position: String(s.cameraRecheck?.position ?? DEFAULT_VTM_CAMERA_RECHECK.position).trim() || DEFAULT_VTM_CAMERA_RECHECK.position,
            threshold: String(s.cameraRecheck?.threshold ?? DEFAULT_VTM_CAMERA_RECHECK.threshold).trim() || DEFAULT_VTM_CAMERA_RECHECK.threshold,
          },
        }
      : {}),
  };
}

export function createDefaultBaselinesStore() {
  const now = new Date().toISOString();
  const htm = emptyTypeBaseline('HTM');
  const vtm = emptyTypeBaseline('VTM');
  return {
    activeId: 'baseline-1',
    items: [
      {
        id: 'baseline-1',
        name: 'Baseline 1.0',
        updatedAt: now,
        htm,
        vtm,
        history: [
          {
            version: 1,
            savedAt: now,
            note: 'Initial Baseline 1.0',
            htm,
            vtm,
          },
        ],
      },
    ],
  };
}

export function normalizeBaselineItem(raw, fallbackId = 'baseline-1') {
  const now = new Date().toISOString();
  const id = String(raw?.id || fallbackId).trim() || fallbackId;
  const name = String(raw?.name || 'Unnamed Baseline').trim() || 'Unnamed Baseline';
  const htm = cloneTypeBaseline(raw?.htm, 'HTM');
  const vtm = cloneTypeBaseline(raw?.vtm, 'VTM');
  const history = Array.isArray(raw?.history) && raw.history.length
    ? raw.history.slice(-MAX_HISTORY_VERSIONS).map((h, i) => ({
        version: Number(h?.version) || i + 1,
        savedAt: String(h?.savedAt || now),
        note: String(h?.note || ''),
        htm: cloneTypeBaseline(h?.htm, 'HTM'),
        vtm: cloneTypeBaseline(h?.vtm, 'VTM'),
      }))
    : [{ version: 1, savedAt: String(raw?.updatedAt || now), note: 'Saved', htm, vtm }];
  return {
    id,
    name,
    updatedAt: String(raw?.updatedAt || now),
    htm,
    vtm,
    history,
  };
}

export function normalizeBaselinesStore(raw) {
  if (!raw || !Array.isArray(raw.items) || !raw.items.length) {
    return createDefaultBaselinesStore();
  }
  const seen = new Set();
  const items = [];
  raw.items.forEach((it, idx) => {
    const norm = normalizeBaselineItem(it, `baseline-${idx + 1}`);
    if (!seen.has(norm.id)) {
      seen.add(norm.id);
      items.push(norm);
    }
  });
  if (!items.length) return createDefaultBaselinesStore();
  const activeId = seen.has(raw.activeId) ? raw.activeId : items[0].id;
  return { activeId, items };
}

export function diffBaselineSnapshots(prevSnap, nextSnap) {
  const changes = [];
  for (const typ of ['htm', 'vtm']) {
    const label = typ.toUpperCase();
    const a = prevSnap?.[typ] || {};
    const b = nextSnap?.[typ] || {};
    const cmp = (field, va, vb) => {
      const sa = String(va ?? '');
      const sb = String(vb ?? '');
      if (sa !== sb) changes.push({ type: label, field, from: sa || '(empty)', to: sb || '(empty)' });
    };
    cmp('VDA version', a.vdaVersion, b.vdaVersion);
    cmp('Speed (primary)', a.speed?.primary, b.speed?.primary);
    cmp('Speed tolerance', a.speed?.tolerance ?? 0, b.speed?.tolerance ?? 0);
    cmp('Extra speeds', JSON.stringify(a.speed?.extras || []), JSON.stringify(b.speed?.extras || []));
    cmp('Time tolerance (s)', a.time?.toleranceSec ?? 60, b.time?.toleranceSec ?? 60);
    cmp('Require NTP synced', a.time?.requireNtpSynced !== false, b.time?.requireNtpSynced !== false);
    cmp('PLC expected IP', a.plc?.expectedIp, b.plc?.expectedIp);
    cmp('Map MD5', a.map?.expectedMd5, b.map?.expectedMd5);
    cmp('Map group', a.map?.expectedGroup, b.map?.expectedGroup);
    cmp('Disk threshold %', a.thresholds?.diskPct ?? 85, b.thresholds?.diskPct ?? 85);
    cmp('RAM threshold %', a.thresholds?.ramPct ?? 85, b.thresholds?.ramPct ?? 85);
    if (typ === 'vtm') {
      cmp('Camera recheck enable', a.cameraRecheck?.enable ?? DEFAULT_VTM_CAMERA_RECHECK.enable, b.cameraRecheck?.enable ?? DEFAULT_VTM_CAMERA_RECHECK.enable);
      cmp('Camera recheck position', a.cameraRecheck?.position ?? DEFAULT_VTM_CAMERA_RECHECK.position, b.cameraRecheck?.position ?? DEFAULT_VTM_CAMERA_RECHECK.position);
      cmp('Camera recheck threshold', a.cameraRecheck?.threshold ?? DEFAULT_VTM_CAMERA_RECHECK.threshold, b.cameraRecheck?.threshold ?? DEFAULT_VTM_CAMERA_RECHECK.threshold);
    }

    const fwKeys = new Set([...Object.keys(a.fwVersions || {}), ...Object.keys(b.fwVersions || {})]);
    for (const k of [...fwKeys].sort()) {
      cmp(`FW: ${k}`, a.fwVersions?.[k] || '(unset)', b.fwVersions?.[k] || '(unset)');
    }
  }
  return changes;
}

export function createBlankTypeBaseline() {
  return {
    vdaVersion: '',
    fwVersions: {},
    speed: { primary: '', tolerance: 0, extras: [] },
    time: { toleranceSec: 60, requireNtpSynced: true },
    plc: { expectedIp: '' },
    map: { expectedMd5: '', expectedGroup: '' },
    thresholds: { diskPct: 85, ramPct: 85 },
  };
}

function tallyTop(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  return sorted.length ? { value: sorted[0][0], count: sorted[0][1], total: values.length, all: sorted } : { value: '', count: 0, total: 0, all: [] };
}

const INVALID_FW_VALS = new Set(['', 'unknown', 'dead_bot', 'n/a']);

/**
 * Derive expected FW versions per bot type (HTM/VTM) from reachable bots in `records`.
 * Components present in fewer than `minPresenceRatio` (default 50%) of reachable bots
 * of that type are excluded.
 */
export function buildFwFromSnapshot(records, minPresenceRatio = 0.5) {
  const fwVersions = { HTM: {}, VTM: {} };
  const support = { HTM: {}, VTM: {} };
  const excluded = { HTM: [], VTM: [] };
  const reachCounts = { HTM: 0, VTM: 0 };

  const fwCols = new Set();
  for (const r of records || []) {
    Object.keys(r || {}).forEach((k) => {
      if (k.startsWith(FW_VERSIONS_PREFIX)) fwCols.add(k);
    });
  }
  const sortedFwCols = [...fwCols].sort();

  for (const typ of ['HTM', 'VTM']) {
    const typeRecs = (records || []).filter((r) => String(r?.api_version || '').toUpperCase().startsWith(typ));
    const reach = typeRecs.filter((r) => r?.bot_status !== 'dead_bot' && r?.vda_version !== 'dead_bot');
    reachCounts[typ] = reach.length;
    if (!reach.length) continue;

    for (const col of sortedFwCols) {
      const comp = col.slice(FW_VERSIONS_PREFIX.length);
      const presentVals = [];
      for (const r of reach) {
        const val = String(r?.[col] ?? '').trim();
        if (!INVALID_FW_VALS.has(val.toLowerCase())) {
          presentVals.push(val);
        }
      }
      if (!presentVals.length) continue;

      if (presentVals.length < reach.length * minPresenceRatio) {
        excluded[typ].push({ comp, present: presentVals.length, total: reach.length });
        continue;
      }

      const top = tallyTop(presentVals);
      fwVersions[typ][comp] = top.value;
      support[typ][comp] = {
        value: top.value,
        count: top.count,
        present: presentVals.length,
        total: reach.length,
      };
    }
  }

  return { fwVersions, support, excluded, reachCounts };
}

/**
 * Parse pasted lines of `component=version`, ignoring blank lines and extra whitespace.
 * Returns parsed `fwVersions` map and per-line `errors` for invalid lines.
 */
export function parsePasteFwList(text) {
  const fwVersions = {};
  const errors = [];
  const lines = String(text ?? '').split(/\r?\n/);

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) {
      errors.push({ line: idx + 1, raw: trimmed, message: `Line ${idx + 1}: missing "=" in "${trimmed}"` });
      return;
    }
    let comp = trimmed.slice(0, eqIdx).trim();
    if (comp.startsWith(FW_VERSIONS_PREFIX)) {
      comp = comp.slice(FW_VERSIONS_PREFIX.length).trim();
    }
    const ver = trimmed.slice(eqIdx + 1).trim();
    if (!comp) {
      errors.push({ line: idx + 1, raw: trimmed, message: `Line ${idx + 1}: missing component name before "="` });
      return;
    }
    if (!ver) {
      errors.push({ line: idx + 1, raw: trimmed, message: `Line ${idx + 1}: missing version after "=" for "${comp}"` });
      return;
    }
    fwVersions[comp] = ver;
  });

  return { fwVersions, errors };
}

/**
 * Propose a baseline (HTM & VTM) from the most common values among reachable bots in `records`,
 * returning both the proposed baseline config and support counts (how many bots have each value).
 */
export function proposeBaselineFromFleet(records, currentBaseline = null) {
  const proposal = { htm: emptyTypeBaseline('HTM'), vtm: emptyTypeBaseline('VTM') };
  const support = { HTM: {}, VTM: {} };

  const fwCols = new Set();
  for (const r of records || []) {
    Object.keys(r || {}).forEach((k) => {
      if (k.startsWith(FW_VERSIONS_PREFIX)) fwCols.add(k);
    });
  }
  const sortedFwCols = [...fwCols].sort();

  for (const typ of ['HTM', 'VTM']) {
    const key = typ.toLowerCase();
    const cur = currentBaseline?.[key] ? cloneTypeBaseline(currentBaseline[key], typ) : emptyTypeBaseline(typ);
    const typeRecs = (records || []).filter((r) => String(r?.api_version || '').toUpperCase().startsWith(typ));
    const reach = typeRecs.filter((r) => r?.bot_status !== 'dead_bot' && r?.vda_version !== 'dead_bot');

    // VDA
    const vdaTop = tallyTop(reach.map((r) => String(r?.vda_version || '').trim()).filter((v) => v && v !== 'unknown' && v !== 'dead_bot'));
    // Speed primary
    const speedCol = typ === 'HTM' ? HTM_SPEED_COL : VTM_SPEED_COL;
    const speedTop = tallyTop(reach.map((r) => String(r?.[speedCol] ?? '').trim()).filter((v) => v && v !== 'unknown' && v !== 'dead_bot'));
    // Map
    const okMapRecs = reach.filter((r) => r?.map_status === 'ok');
    const md5Top = tallyTop(okMapRecs.map((r) => String(r?.map_md5 || '').trim()).filter((v) => v && v !== 'unknown'));
    const grpTop = tallyTop(okMapRecs.map((r) => String(r?.map_group || '').trim()).filter((v) => v && v !== 'unknown'));
    // PLC
    const plcTop = tallyTop(reach.map((r) => String(r?.plc_ab_master_ip || '').trim()).filter((v) => v && v !== 'unknown'));
    // NTP
    const ntpYes = reach.filter((r) => String(r?.ntp_synced || '').toLowerCase() === 'yes').length;

    // VTM camera recheck support
    const camRecheckSupport = typ === 'VTM'
      ? {
          enable: tallyTop(reach.map((r) => String(r?.['fw.system.nav.config.enable_camera_recheck'] ?? '').trim()).filter((v) => v && v !== 'unknown' && v !== 'dead_bot')),
          position: tallyTop(reach.map((r) => String(r?.['fw.system.nav.config.camera_recheck_position'] ?? '').trim()).filter((v) => v && v !== 'unknown' && v !== 'dead_bot')),
          threshold: tallyTop(reach.map((r) => String(r?.['fw.system.nav.config.camera_recheck_threshold'] ?? '').trim()).filter((v) => v && v !== 'unknown' && v !== 'dead_bot')),
        }
      : null;

    // FW versions among readable bots
    const readable = reach.filter((r) => {
      const err = String(r?.firmware_configs_error || '').trim();
      return !err || err === 'dead_bot';
    });
    const fwVersions = {};
    const fwSupport = {};
    for (const col of sortedFwCols) {
      const comp = col.slice(FW_VERSIONS_PREFIX.length);
      const vals = readable.map((r) => String(r?.[col] || '').trim());
      if (!vals.some((v) => v !== '')) continue;
      const top = tallyTop(vals.map((v) => v || 'absent'));
      fwVersions[comp] = top.value === 'absent' ? 'ignore' : top.value;
      fwSupport[comp] = { count: top.count, total: readable.length, value: top.value };
    }

    // Extra speeds from current baseline
    const extraSpeedSupport = {};
    const extras = (cur.speed?.extras || []).map((ex) => {
      const top = tallyTop(reach.map((r) => String(r?.[ex.column] ?? '').trim()).filter((v) => v && v !== 'unknown'));
      extraSpeedSupport[ex.column] = { value: top.value, count: top.count, total: top.total };
      return {
        column: ex.column,
        expected: top.value || ex.expected,
        tolerance: ex.tolerance || 0,
      };
    });

    proposal[key] = {
      vdaVersion: vdaTop.value || cur.vdaVersion,
      fwVersions: Object.keys(fwVersions).length ? fwVersions : cur.fwVersions,
      speed: {
        primary: speedTop.value || cur.speed.primary,
        tolerance: cur.speed.tolerance || 0,
        extras,
      },
      time: {
        toleranceSec: cur.time?.toleranceSec ?? 60,
        requireNtpSynced: cur.time?.requireNtpSynced !== false,
      },
      plc: {
        expectedIp: plcTop.value || cur.plc?.expectedIp || '10.70.0.76',
      },
      map: {
        expectedMd5: md5Top.value || cur.map?.expectedMd5 || '',
        expectedGroup: grpTop.value || cur.map?.expectedGroup || '',
      },
      thresholds: {
        diskPct: cur.thresholds?.diskPct ?? 85,
        ramPct: cur.thresholds?.ramPct ?? 85,
      },
      ...(typ === 'VTM'
        ? {
            cameraRecheck: {
              enable: cur.cameraRecheck?.enable ?? DEFAULT_VTM_CAMERA_RECHECK.enable,
              position: cur.cameraRecheck?.position ?? DEFAULT_VTM_CAMERA_RECHECK.position,
              threshold: cur.cameraRecheck?.threshold ?? DEFAULT_VTM_CAMERA_RECHECK.threshold,
            },
          }
        : {}),
    };

    support[typ] = {
      totalBots: typeRecs.length,
      reachableBots: reach.length,
      readableFwBots: readable.length,
      vda: { value: vdaTop.value, count: vdaTop.count, total: vdaTop.total },
      speed: { value: speedTop.value, count: speedTop.count, total: speedTop.total },
      extraSpeeds: extraSpeedSupport,
      plc: { value: plcTop.value, count: plcTop.count, total: plcTop.total },
      mapMd5: { value: md5Top.value, count: md5Top.count, total: md5Top.total },
      mapGroup: { value: grpTop.value, count: grpTop.count, total: grpTop.total },
      ntpYes: { count: ntpYes, total: reach.length },
      ...(camRecheckSupport ? { cameraRecheck: camRecheckSupport } : {}),
      fw: fwSupport,
    };
  }

  return { proposal, support };
}
