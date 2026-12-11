// All database work. Every function takes the Prisma client as `db`, so it can be tested with a fake.
import { analyze, computeStats } from './analysis.js';
import {
  BASELINES_SETTING_KEY,
  cloneTypeBaseline,
  createDefaultBaselinesStore,
  diffBaselineSnapshots,
  normalizeBaselineItem,
  normalizeBaselinesStore,
} from './baselines.js';
import { diffImports } from './diff.js';
import { DEFAULT_BASELINES } from './default-baselines.js';

const MAX_BOTS = 5000;
export const RETENTION_FULL_DAYS = 3;
export const RETENTION_MAX_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export const VOLATILE_DEDUPE_FIELDS = [
  'sys.uptime',
  'sys.disk_all',
  'sys.disk_root',
  'sys.cpu_temp_c',
  'sys.mem_used_pct',
  'bot_time_utc',
  'bot_time_local',
  'time_drift_sec',
  'ntp_synced',
  'collected_at',
];

function isGoodVolatileValue(val) {
  if (val === undefined || val === null) return false;
  const s = String(val).trim();
  if (!s) return false;
  const low = s.toLowerCase();
  if (low === 'unknown' || low === 'n/a' || low === 'dead_bot') return false;
  if (/^error(?:\b|:)/i.test(low)) return false;
  return true;
}

export async function getSettings(db, { includeExcelColumns = false } = {}) {
  const rows = await db.setting.findMany({
    where: includeExcelColumns ? undefined : { key: { in: ['baselines', 'extraColumns'] } },
  });
  const get = (k) => rows.find((r) => r.key === k)?.value;
  const out = {
    baselines: get('baselines') || DEFAULT_BASELINES,
    extraColumns: get('extraColumns') || [],
  };
  if (includeExcelColumns) {
    let excelColumns = get('excelColumns');
    if (!Array.isArray(excelColumns) || !excelColumns.length) {
      const latest = await getLatestImport(db);
      if (latest && latest.records.length) {
        const seen = new Set();
        latest.records.forEach((r) => Object.keys(r).forEach((k) => seen.add(k)));
        excelColumns = [...seen];
      } else {
        excelColumns = [];
      }
    }
    out.excelColumns = excelColumns;
  }
  return out;
}

function cleanBaselines(bl) {
  const out = { htm: {}, vtm: {} };
  ['htm', 'vtm'].forEach((k) => {
    Object.keys((bl && bl[k]) || {}).forEach((app) => {
      const v = String(bl[k][app].v || '').trim();
      if (app.trim() && v) out[k][app.trim()] = { v, note: String(bl[k][app].note || '').trim() };
    });
    if (!Object.keys(out[k]).length) throw new Error('The ' + k.toUpperCase() + ' baseline needs at least one app.');
  });
  return out;
}

export async function saveSettings(db, { baselines, extraColumns, excelColumns }) {
  const data = {};
  if (baselines) data.baselines = cleanBaselines(baselines);
  if (extraColumns) {
    const list = [...new Set(extraColumns.map((s) => String(s).trim()).filter(Boolean))];
    if (list.length > 200) throw new Error('At most 200 extra columns.');
    data.extraColumns = list;
  }
  if (Array.isArray(excelColumns)) {
    data.excelColumns = [...new Set(excelColumns.map((s) => String(s).trim().slice(0, 200)).filter(Boolean))].slice(0, 50000);
  }
  for (const key of Object.keys(data)) {
    await db.setting.upsert({ where: { key }, create: { key, value: data[key] }, update: { value: data[key] } });
  }
  return getSettings(db, { includeExcelColumns: Array.isArray(excelColumns) });
}

export async function listImports(db) {
  return db.import.findMany({
    orderBy: { id: 'desc' },
    select: {
      id: true,
      fileName: true,
      note: true,
      createdAt: true,
      lastCheckedAt: true,
      pinned: true,
      source: true,
      botCount: true,
      stats: true,
    },
  });
}

function isDeadRecord(rec) {
  if (!rec || typeof rec !== 'object') return false;
  return rec.bot_status === 'dead_bot' || rec.vda_version === 'dead_bot';
}

/**
 * For any bot marked dead_bot in `records`, fill its missing telemetry/config fields
 * from the most recent reachable snapshot prior to `importId`, while keeping `bot_status = 'dead_bot'`
 * and attaching `_stale_from` metadata so the UI can indicate cached values.
 */
export async function carryForwardDeadBots(db, importId, records) {
  if (!Array.isArray(records) || !records.length) return records;
  const deadIds = [];
  for (const r of records) {
    if (isDeadRecord(r) && r.id !== undefined && String(r.id).trim() !== '') {
      deadIds.push(String(r.id).trim());
    }
  }
  if (!deadIds.length) return records;

  const priors = await db.botSnapshot.findMany({
    where: {
      botId: { in: deadIds },
      importId: { lt: Number(importId) },
      status: { not: 'dead_bot' },
    },
    orderBy: { importId: 'desc' },
    select: {
      botId: true,
      importId: true,
      data: true,
      import: { select: { id: true, fileName: true, createdAt: true } },
    },
  });

  const bestPrior = new Map();
  for (const row of priors) {
    if (bestPrior.has(row.botId)) continue;
    if (!row.data || isDeadRecord(row.data)) continue;
    bestPrior.set(row.botId, row);
  }
  if (!bestPrior.size) return records;

  return records.map((r) => {
    if (!isDeadRecord(r)) return r;
    const id = String(r.id || '').trim();
    const prevSnap = bestPrior.get(id);
    if (!prevSnap) return r;

    const prev = prevSnap.data || {};
    const merged = { ...prev };
    merged.id = id;
    if (r.ip && r.ip !== 'dead_bot' && r.ip !== 'unknown') merged.ip = r.ip;
    if (r.api_version && r.api_version !== 'N/A' && r.api_version !== 'dead_bot') merged.api_version = r.api_version;
    merged.bot_status = 'dead_bot';
    merged._stale_from = {
      importId: prevSnap.import.id,
      fileName: prevSnap.import.fileName,
      createdAt: prevSnap.import.createdAt,
      collectedAt: prev.collected_at || null,
    };
    return merged;
  });
}

async function loadImport(db, where, { carryForward = false } = {}) {
  const imp = await db.import.findFirst({
    where,
    orderBy: { id: 'desc' },
    select: {
      id: true,
      fileName: true,
      note: true,
      createdAt: true,
      lastCheckedAt: true,
      pinned: true,
      source: true,
      botCount: true,
      stats: true,
      bots: { select: { data: true } },
    },
  });
  if (!imp) return null;
  const { bots, ...info } = imp;
  const rawRecords = bots.map((b) => b.data);
  const records = carryForward ? await carryForwardDeadBots(db, imp.id, rawRecords) : rawRecords;
  return { import: info, records };
}

export const getImport = (db, id, opts = {}) => loadImport(db, { id: Number(id) }, opts);
export const getLatestImport = (db, opts = {}) => loadImport(db, {}, opts);

function sanitizeRecords(records) {
  if (!Array.isArray(records) || !records.length) throw new Error('No bots to save.');
  if (records.length > MAX_BOTS) throw new Error('Too many bots in one import.');
  const byId = new Map();
  records.forEach((r) => {
    if (!r || typeof r !== 'object' || r.id === undefined || String(r.id).trim() === '') return;
    const clean = {};
    Object.keys(r).slice(0, 600).forEach((k) => {
      if (typeof r[k] === 'string' || typeof r[k] === 'number') clean[k.slice(0, 200)] = String(r[k]).slice(0, 300);
    });
    clean.id = String(clean.id).trim();
    byId.set(clean.id, clean); // duplicate ids in one sheet: the last row wins
  });
  if (!byId.size) throw new Error('No rows with an id column value.');
  return [...byId.values()];
}

function areSnapshotsEquivalent(prevRecords, nextRecords, diff) {
  if (!diff || !diff.summary) return false;
  if (diff.summary.added !== 0 || diff.summary.removed !== 0 || diff.summary.changedBots !== 0) return false;
  if (prevRecords.length !== nextRecords.length) return false;

  const prevMap = new Map(prevRecords.map((r) => [String(r.id).trim(), r]));
  for (const next of nextRecords) {
    const prev = prevMap.get(String(next.id).trim());
    if (!prev) return false;
    if (String(prev.bot_status ?? '') !== String(next.bot_status ?? '')) return false;
  }
  return true;
}

function buildUnchangedNote(existingNote, checkedAt) {
  const stamp = checkedAt.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const base = String(existingNote || '')
    .replace(/(?:^|\s*[·—-]\s*)unchanged,\s*checked\s+.*$/i, '')
    .trim();
  const suffix = `unchanged, checked ${stamp}`;
  return (base ? `${base} · ${suffix}` : suffix).slice(0, 500);
}

/**
 * Retention policy:
 * - Never delete pinned imports.
 * - Keep all imports from the last 3 days.
 * - For imports between 3 and 90 days old, keep only the latest import per UTC day.
 * - Delete unpinned imports older than 90 days.
 */
export async function applyImportRetention(db, { now = new Date(), dryRun = false } = {}) {
  const nowMs = new Date(now).getTime();
  const threeDaysCutoff = nowMs - RETENTION_FULL_DAYS * DAY_MS;
  const ninetyDaysCutoff = nowMs - RETENTION_MAX_DAYS * DAY_MS;

  const all = await db.import.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, fileName: true, createdAt: true, pinned: true, source: true, note: true },
  });

  const seenDays = new Set();
  const kept = [];
  const toDelete = [];

  for (const imp of all) {
    const createdMs = new Date(imp.createdAt).getTime();
    const dayKey = new Date(createdMs).toISOString().slice(0, 10);

    if (imp.pinned) {
      seenDays.add(dayKey);
      kept.push({ ...imp, reason: 'pinned' });
      continue;
    }
    if (createdMs >= threeDaysCutoff) {
      kept.push({ ...imp, reason: 'within_3_days' });
      continue;
    }
    if (createdMs < ninetyDaysCutoff) {
      toDelete.push({ ...imp, reason: 'older_than_90_days' });
      continue;
    }
    if (!seenDays.has(dayKey)) {
      seenDays.add(dayKey);
      kept.push({ ...imp, reason: 'daily_latest' });
    } else {
      toDelete.push({ ...imp, reason: 'same_day_older' });
    }
  }

  let deletedCount = 0;
  if (!dryRun && toDelete.length > 0) {
    const res = await db.import.deleteMany({ where: { id: { in: toDelete.map((x) => x.id) } } });
    deletedCount = res.count || toDelete.length;
  }

  return {
    dryRun,
    total: all.length,
    keptCount: kept.length,
    deleteCount: dryRun ? toDelete.length : deletedCount,
    kept,
    toDelete,
  };
}

export async function createImport(db, { fileName, note, records, source = 'manual', dedupe = false }) {
  const settings = await getSettings(db);
  const clean = sanitizeRecords(records);
  const prev = await getLatestImport(db);
  const model = analyze(clean, settings.baselines, settings.extraColumns);
  const stats = computeStats(model);
  const diff = prev ? diffImports(prev.records, clean, settings.baselines, settings.extraColumns) : null;
  const cleanSource = source === 'auto-sync' ? 'auto-sync' : 'manual';

  if (dedupe && cleanSource === 'auto-sync' && prev && areSnapshotsEquivalent(prev.records, clean, diff)) {
    const existingSnaps = await db.botSnapshot.findMany({
      where: { importId: prev.import.id },
      select: { id: true, botId: true, data: true },
    });
    const nextById = new Map(clean.map((r) => [r.id, r]));
    let updatedVolatileBots = 0;
    const snapUpdates = [];
    for (const snap of existingSnaps) {
      const nextRec = nextById.get(snap.botId);
      if (!nextRec || !snap.data || typeof snap.data !== 'object') continue;
      let changed = false;
      const merged = { ...snap.data };
      for (const field of VOLATILE_DEDUPE_FIELDS) {
        const nextVal = nextRec[field];
        if (isGoodVolatileValue(nextVal)) {
          const strVal = String(nextVal);
          if (merged[field] !== strVal) {
            merged[field] = strVal;
            changed = true;
          }
        }
      }
      if (changed) {
        updatedVolatileBots += 1;
        snapUpdates.push(
          db.botSnapshot.update({
            where: { id: snap.id },
            data: { data: merged },
          })
        );
      }
    }
    if (snapUpdates.length) {
      await Promise.all(snapUpdates);
    }

    const now = new Date();
    const nextNote = buildUnchangedNote(prev.import.note || note, now);
    await db.import.update({
      where: { id: prev.import.id },
      data: { lastCheckedAt: now, note: nextNote },
    });
    return {
      id: prev.import.id,
      createdAt: prev.import.createdAt,
      lastCheckedAt: now,
      deduplicated: true,
      unchanged: true,
      updatedVolatileBots,
      previousId: prev.import.id,
      diffSummary: diff ? diff.summary : null,
      pruned: 0,
    };
  }

  const created = await db.import.create({
    data: {
      fileName: String(fileName || 'import').slice(0, 200),
      note: note ? String(note).slice(0, 500) : null,
      source: cleanSource,
      botCount: clean.length,
      stats,
      bots: {
        create: clean.map((r) => ({
          botId: r.id,
          type: model.bots.find((b) => b.id === r.id)?.type || '?',
          status: r.bot_status || '',
          data: r,
        })),
      },
    },
    select: { id: true, createdAt: true },
  });

  // Keep retention in dry-run mode until explicitly enabled so no historical imports are deleted prematurely.
  const retentionDryRunOnly = process.env.ENABLE_IMPORT_RETENTION !== '1';
  const retention = await applyImportRetention(db, { dryRun: retentionDryRunOnly });

  return {
    id: created.id,
    createdAt: created.createdAt,
    deduplicated: false,
    previousId: prev ? prev.import.id : null,
    diffSummary: diff ? diff.summary : null,
    pruned: retentionDryRunOnly ? 0 : retention.deleteCount,
    retentionWouldDelete: retention.deleteCount,
  };
}

export async function getBaselinesStore(db) {
  const row = await db.setting.findUnique({ where: { key: BASELINES_SETTING_KEY } });
  return row ? normalizeBaselinesStore(row.value) : createDefaultBaselinesStore();
}

export async function saveBaselinesStore(db, rawStore) {
  const store = normalizeBaselinesStore(rawStore);
  await db.setting.upsert({
    where: { key: BASELINES_SETTING_KEY },
    create: { key: BASELINES_SETTING_KEY, value: store },
    update: { value: store },
  });
  return store;
}

export async function mutateBaselines(db, payload) {
  const store = await getBaselinesStore(db);
  const action = String(payload?.action || '').trim();
  const now = new Date().toISOString();

  if (action === 'activate') {
    const id = String(payload?.id || '');
    if (!store.items.some((b) => b.id === id)) throw new Error('Baseline not found.');
    store.activeId = id;
    return saveBaselinesStore(db, store);
  }

  if (action === 'create') {
    const name = String(payload?.name || 'New Baseline').trim();
    if (!name) throw new Error('Baseline name is required.');
    const id = 'baseline-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    const base = normalizeBaselineItem({ id, name, updatedAt: now, htm: payload?.htm, vtm: payload?.vtm }, id);
    base.history = [{ version: 1, savedAt: now, note: String(payload?.note || 'Created'), htm: base.htm, vtm: base.vtm }];
    store.items.push(base);
    if (payload?.activate) store.activeId = id;
    return saveBaselinesStore(db, store);
  }

  if (action === 'duplicate') {
    const src = store.items.find((b) => b.id === payload?.id);
    if (!src) throw new Error('Source baseline not found.');
    const name = String(payload?.name || `${src.name} (copy)`).trim();
    const id = 'baseline-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    const htm = cloneTypeBaseline(src.htm, 'HTM');
    const vtm = cloneTypeBaseline(src.vtm, 'VTM');
    store.items.push({
      id,
      name,
      updatedAt: now,
      htm,
      vtm,
      history: [{ version: 1, savedAt: now, note: `Duplicated from ${src.name}`, htm, vtm }],
    });
    if (payload?.activate) store.activeId = id;
    return saveBaselinesStore(db, store);
  }

  if (action === 'rename') {
    const item = store.items.find((b) => b.id === payload?.id);
    if (!item) throw new Error('Baseline not found.');
    const name = String(payload?.name || '').trim();
    if (!name) throw new Error('Baseline name cannot be empty.');
    item.name = name;
    item.updatedAt = now;
    return saveBaselinesStore(db, store);
  }

  if (action === 'delete') {
    if (store.items.length <= 1) throw new Error('At least one baseline must remain.');
    const id = String(payload?.id || '');
    const next = store.items.filter((b) => b.id !== id);
    if (next.length === store.items.length) throw new Error('Baseline not found.');
    store.items = next;
    if (store.activeId === id) store.activeId = next[0].id;
    return saveBaselinesStore(db, store);
  }

  if (action === 'update') {
    const item = store.items.find((b) => b.id === payload?.id);
    if (!item) throw new Error('Baseline not found.');
    const nextHtm = cloneTypeBaseline(payload?.htm, 'HTM');
    const nextVtm = cloneTypeBaseline(payload?.vtm, 'VTM');
    const prevSnap = item.history[item.history.length - 1] || { htm: item.htm, vtm: item.vtm };
    const diffs = diffBaselineSnapshots(prevSnap, { htm: nextHtm, vtm: nextVtm });
    const note = String(payload?.note || '').trim();
    item.htm = nextHtm;
    item.vtm = nextVtm;
    if (payload?.name && String(payload.name).trim()) item.name = String(payload.name).trim();
    item.updatedAt = now;
    if (diffs.length > 0 || note) {
      const nextVer = (item.history[item.history.length - 1]?.version || item.history.length) + 1;
      item.history.push({ version: nextVer, savedAt: now, note: note || `Updated (${diffs.length} change${diffs.length === 1 ? '' : 's'})`, htm: nextHtm, vtm: nextVtm });
      if (item.history.length > 40) item.history = item.history.slice(-40);
    }
    return saveBaselinesStore(db, store);
  }

  if (action === 'importJson') {
    const raw = payload?.baseline;
    if (!raw || typeof raw !== 'object') throw new Error('Invalid baseline JSON.');
    const id = 'baseline-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    const name = String(raw.name || 'Imported Baseline').trim();
    const norm = normalizeBaselineItem({ ...raw, id, name, updatedAt: now }, id);
    norm.history = [{ version: 1, savedAt: now, note: 'Imported from JSON', htm: norm.htm, vtm: norm.vtm }];
    store.items.push(norm);
    if (payload?.activate) store.activeId = id;
    return saveBaselinesStore(db, store);
  }

  throw new Error('Unsupported baseline action.');
}

export async function toggleImportPinned(db, id, pinned) {
  const numId = Number(id);
  const existing = await db.import.findUnique({ where: { id: numId }, select: { id: true, pinned: true } });
  if (!existing) {
    const err = new Error('Import not found.');
    err.status = 404;
    throw err;
  }
  const nextPinned = typeof pinned === 'boolean' ? pinned : !existing.pinned;
  const updated = await db.import.update({
    where: { id: numId },
    data: { pinned: nextPinned },
    select: { id: true, pinned: true },
  });
  return updated;
}

export async function deleteImport(db, id) {
  await db.import.delete({ where: { id: Number(id) } });
  return { ok: true };
}

export async function compareImports(db, fromId, toId) {
  const [a, b, settings] = await Promise.all([getImport(db, fromId), getImport(db, toId), getSettings(db)]);
  if (!a || !b) throw new Error('Import not found.');
  return {
    from: a.import,
    to: b.import,
    fromRecords: a.records,
    toRecords: b.records,
    diff: diffImports(a.records, b.records, settings.baselines, settings.extraColumns),
  };
}

export async function botHistory(db, botId) {
  const rows = await db.botSnapshot.findMany({
    where: { botId: String(botId) },
    orderBy: { importId: 'asc' },
    select: { importId: true, data: true, import: { select: { id: true, fileName: true, createdAt: true } } },
  });
  return rows.map((r) => ({ import: r.import, record: r.data }));
}
