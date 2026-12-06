// All database work. Every function takes the Prisma client as `db`, so it can be tested with a fake.
import { analyze, computeStats } from './analysis.js';
import { diffImports } from './diff.js';
import { DEFAULT_BASELINES } from './default-baselines.js';

const MAX_BOTS = 5000;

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
    select: { id: true, fileName: true, note: true, createdAt: true, botCount: true, stats: true },
  });
}

async function loadImport(db, where) {
  const imp = await db.import.findFirst({
    where,
    orderBy: { id: 'desc' },
    select: { id: true, fileName: true, note: true, createdAt: true, botCount: true, stats: true, bots: { select: { data: true } } },
  });
  if (!imp) return null;
  const { bots, ...info } = imp;
  return { import: info, records: bots.map((b) => b.data) };
}

export const getImport = (db, id) => loadImport(db, { id: Number(id) });
export const getLatestImport = (db) => loadImport(db, {});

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

export async function createImport(db, { fileName, note, records }) {
  const settings = await getSettings(db);
  const clean = sanitizeRecords(records);
  const prev = await getLatestImport(db);
  const model = analyze(clean, settings.baselines, settings.extraColumns);
  const stats = computeStats(model);
  const diff = prev ? diffImports(prev.records, clean, settings.baselines, settings.extraColumns) : null;
  const created = await db.import.create({
    data: {
      fileName: String(fileName || 'import').slice(0, 200),
      note: note ? String(note).slice(0, 500) : null,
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
  return { id: created.id, createdAt: created.createdAt, previousId: prev ? prev.import.id : null, diffSummary: diff ? diff.summary : null };
}

export async function deleteImport(db, id) {
  await db.import.delete({ where: { id: Number(id) } });
  return { ok: true };
}

export async function compareImports(db, fromId, toId) {
  const [a, b, settings] = await Promise.all([getImport(db, fromId), getImport(db, toId), getSettings(db)]);
  if (!a || !b) throw new Error('Import not found.');
  return { from: a.import, to: b.import, diff: diffImports(a.records, b.records, settings.baselines, settings.extraColumns) };
}

export async function botHistory(db, botId) {
  const rows = await db.botSnapshot.findMany({
    where: { botId: String(botId) },
    orderBy: { importId: 'asc' },
    select: { importId: true, data: true, import: { select: { id: true, fileName: true, createdAt: true } } },
  });
  return rows.map((r) => ({ import: r.import, record: r.data }));
}
