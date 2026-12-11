import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { FW_VERSIONS_PREFIX, wantedSet } from './constants.js';
import { prisma } from './db.js';
import { parseProgressLine } from './fleet-sync.js';
import { createImport, getSettings, saveSettings } from './service.js';

const HEARTBEAT_KEY = 'sync_worker_heartbeat';
const AUTO_SYNC_KEY = 'sync_auto_schedule';
const DEFAULT_AUTO_SYNC = { enabled: true, intervalHours: 3 };
const AUTO_SYNC_RETRY_COOLDOWN_MS = 15 * 60 * 1000;
const STALE_RUNNING_MS = 20 * 60 * 1000;
const STALE_QUEUED_MS = 20 * 60 * 1000;
const WORKER_ONLINE_MS = 20_000;
const MAX_LOG_LINES = 200;

export async function expireStaleSyncJobs() {
  const now = Date.now();
  const runningCutoff = new Date(now - STALE_RUNNING_MS);
  const queuedCutoff = new Date(now - STALE_QUEUED_MS);
  await Promise.all([
    prisma.syncJob.updateMany({
      where: { status: 'running', updatedAt: { lt: runningCutoff } },
      data: {
        status: 'failed',
        phase: 'error',
        error: 'Sync timed out (worker stopped sending updates).',
        finishedAt: new Date(now),
      },
    }),
    prisma.syncJob.updateMany({
      where: { status: 'queued', createdAt: { lt: queuedCutoff } },
      data: {
        status: 'failed',
        phase: 'error',
        error: 'Queued sync expired before a worker picked it up.',
        finishedAt: new Date(now),
      },
    }),
  ]);
}

function normalizeAutoSync(val) {
  if (!val || typeof val !== 'object') return { ...DEFAULT_AUTO_SYNC };
  const enabled = val.enabled !== undefined ? Boolean(val.enabled) : DEFAULT_AUTO_SYNC.enabled;
  const hrs = Number(val.intervalHours);
  const intervalHours = Number.isFinite(hrs) && hrs >= 1 && hrs <= 24 ? Math.round(hrs) : DEFAULT_AUTO_SYNC.intervalHours;
  return { enabled, intervalHours };
}

export async function getAutoSyncConfig() {
  const row = await prisma.setting.findUnique({ where: { key: AUTO_SYNC_KEY } });
  return normalizeAutoSync(row ? row.value : null);
}

export async function saveAutoSyncConfig(payload) {
  const current = await getAutoSyncConfig();
  const next = normalizeAutoSync({
    enabled: payload && payload.enabled !== undefined ? payload.enabled : current.enabled,
    intervalHours: payload && payload.intervalHours !== undefined ? payload.intervalHours : current.intervalHours,
  });
  await prisma.setting.upsert({
    where: { key: AUTO_SYNC_KEY },
    create: { key: AUTO_SYNC_KEY, value: next },
    update: { value: next },
  });
  return next;
}

export function getWorkerToken() {
  return (process.env.FLEET_SYNC_TOKEN || process.env.ADMIN_TOKEN || '').trim();
}

export function isWorkerModeEnabled() {
  return Boolean(getWorkerToken());
}

export function verifyWorkerAuth(req) {
  const expected = getWorkerToken();
  if (!expected) {
    const err = new Error('Worker sync token is not configured on this server.');
    err.status = 503;
    throw err;
  }
  const auth = req.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  const provided = match ? match[1].trim() : '';
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    const err = new Error('Unauthorized worker token.');
    err.status = 401;
    throw err;
  }
}

function sanitizeJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    phase: job.phase,
    startedAt: job.createdAt ? new Date(job.createdAt).toISOString() : null,
    finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
    autoSave: Boolean(job.autoSave),
    totalBots: job.totalBots ?? null,
    processedBots: job.processedBots ?? 0,
    currentBot: job.currentBot ?? null,
    logs: Array.isArray(job.logs) ? job.logs : [],
    error: job.error ?? null,
    savedImport: job.savedImport ?? null,
    result: job.result ?? null,
    acknowledged: Boolean(job.acknowledged),
    workerName: job.workerName ?? null,
  };
}

export async function getWorkerSyncStatus() {
  await expireStaleSyncJobs();
  const token = getWorkerToken();
  const [hbRow, activeJob, latestJob, autoSync, latestImport] = await Promise.all([
    prisma.setting.findUnique({ where: { key: HEARTBEAT_KEY } }),
    prisma.syncJob.findFirst({ where: { status: { in: ['queued', 'running'] } }, orderBy: { id: 'desc' } }),
    prisma.syncJob.findFirst({ orderBy: { id: 'desc' } }),
    getAutoSyncConfig(),
    prisma.import.findFirst({ orderBy: { id: 'desc' }, select: { createdAt: true, lastCheckedAt: true } }),
  ]);
  const shownJob = activeJob || latestJob;
  const hb = hbRow && hbRow.value && typeof hbRow.value === 'object' ? hbRow.value : null;
  const lastSeenMs = hb && hb.lastSeenAt ? Date.parse(hb.lastSeenAt) : 0;
  const workerOnline = Boolean(lastSeenMs && Date.now() - lastSeenMs < WORKER_ONLINE_MS);
  const lastImportMs = latestImport
    ? new Date(latestImport.lastCheckedAt || latestImport.createdAt).getTime()
    : 0;
  const nextAutoSyncAt = autoSync.enabled
    ? new Date(lastImportMs ? lastImportMs + autoSync.intervalHours * 3600_000 : Date.now()).toISOString()
    : null;

  return {
    configured: Boolean(token),
    mode: 'worker',
    missing: token ? [] : ['FLEET_SYNC_TOKEN'],
    targetLabel: hb?.workerName || 'External fleet worker',
    remoteScript: hb?.script || '~/helper_scripts/script_fetch_only.py',
    workerOnline,
    workerName: hb?.workerName || null,
    workerLastSeenAt: hb?.lastSeenAt || null,
    autoSync,
    nextAutoSyncAt,
    job: sanitizeJob(shownJob),
  };
}

export async function enqueueWorkerSync({ autoSave = false, note = '' } = {}) {
  if (!isWorkerModeEnabled()) {
    const err = new Error('Worker sync is not configured (set FLEET_SYNC_TOKEN or ADMIN_TOKEN).');
    err.status = 400;
    throw err;
  }

  await expireStaleSyncJobs();
  const active = await prisma.syncJob.findFirst({
    where: { status: { in: ['queued', 'running'] } },
    orderBy: { id: 'desc' },
  });
  if (active) {
    const err = new Error('A fleet sync job is already queued or running.');
    err.status = 409;
    throw err;
  }

  await prisma.syncJob.create({
    data: {
      status: 'queued',
      phase: 'waiting_for_worker',
      autoSave: Boolean(autoSave),
      note: String(note || '').trim().slice(0, 500) || null,
      logs: ['Sync requested. Waiting for fleet worker to pick it up...'],
    },
  });

  return getWorkerSyncStatus();
}

export async function cancelWorkerSync() {
  const active = await prisma.syncJob.findMany({
    where: { status: { in: ['queued', 'running'] } },
  });
  for (const job of active) {
    const logs = Array.isArray(job.logs) ? [...job.logs] : [];
    logs.push('Sync cancelled by user.');
    await prisma.syncJob.update({
      where: { id: job.id },
      data: {
        status: 'cancelled',
        phase: 'error',
        error: 'Sync cancelled by user.',
        finishedAt: new Date(),
        logs: logs.slice(-MAX_LOG_LINES),
      },
    });
  }
  return getWorkerSyncStatus();
}

export async function acknowledgeWorkerSync(id) {
  const target = id
    ? await prisma.syncJob.findUnique({ where: { id: Number(id) } })
    : await prisma.syncJob.findFirst({ orderBy: { id: 'desc' } });
  if (target) {
    await prisma.syncJob.update({
      where: { id: target.id },
      data: { acknowledged: true, result: Prisma.DbNull },
    });
  }
  return getWorkerSyncStatus();
}

export async function recordWorkerHeartbeat({ workerName, script }) {
  const cleanName = String(workerName || 'fleet-worker').slice(0, 120);
  const cleanScript = script ? String(script).slice(0, 200) : null;
  await prisma.setting.upsert({
    where: { key: HEARTBEAT_KEY },
    create: {
      key: HEARTBEAT_KEY,
      value: { workerName: cleanName, script: cleanScript, lastSeenAt: new Date().toISOString() },
    },
    update: {
      value: { workerName: cleanName, script: cleanScript, lastSeenAt: new Date().toISOString() },
    },
  });
}

export async function pollWorkerJob({ workerName, script }) {
  await expireStaleSyncJobs();
  await recordWorkerHeartbeat({ workerName, script });
  const cleanWorker = String(workerName || 'fleet-worker').slice(0, 120);

  const queued = await prisma.syncJob.findFirst({
    where: { status: 'queued' },
    orderBy: { id: 'asc' },
  });

  let job = null;
  if (queued) {
    const claimed = await prisma.syncJob.updateMany({
      where: { id: queued.id, status: 'queued' },
      data: {
        status: 'running',
        phase: 'connecting',
        workerName: cleanWorker,
      },
    });
    if (!claimed.count) return { job: null };
    job = await prisma.syncJob.findUnique({ where: { id: queued.id } });
  } else {
    // Check if an automatic scheduled sync is due and no job is currently active.
    const running = await prisma.syncJob.findFirst({ where: { status: 'running' }, select: { id: true } });
    if (running) return { job: null };

    const autoSync = await getAutoSyncConfig();
    if (!autoSync.enabled) return { job: null };

    const [latestJob, latestImport] = await Promise.all([
      prisma.syncJob.findFirst({ orderBy: { id: 'desc' }, select: { status: true, createdAt: true } }),
      prisma.import.findFirst({ orderBy: { id: 'desc' }, select: { createdAt: true, lastCheckedAt: true } }),
    ]);

    if (latestJob && (latestJob.status === 'failed' || latestJob.status === 'cancelled')) {
      const ageMs = Date.now() - new Date(latestJob.createdAt).getTime();
      if (ageMs < AUTO_SYNC_RETRY_COOLDOWN_MS) return { job: null };
    }

    const lastSuccessMs = latestImport
      ? new Date(latestImport.lastCheckedAt || latestImport.createdAt).getTime()
      : 0;
    const due = Date.now() - lastSuccessMs >= autoSync.intervalHours * 3600_000;
    if (!due) return { job: null };

    job = await prisma.syncJob.create({
      data: {
        status: 'running',
        phase: 'connecting',
        autoSave: true,
        note: `Auto-sync (every ${autoSync.intervalHours}h)`,
        result: { trigger: 'auto-sync' },
        workerName: cleanWorker,
        logs: [`Auto-sync triggered (every ${autoSync.intervalHours}h)...`],
      },
    });
  }

  const settings = await getSettings(prisma);
  return {
    job: sanitizeJob(job),
    wantedColumns: [...wantedSet(settings.extraColumns)],
    wantedPrefixes: ['app_', FW_VERSIONS_PREFIX],
    extraColumns: settings.extraColumns,
  };
}

export async function updateWorkerJob({
  jobId,
  workerName,
  script,
  phase,
  logsAppend,
  status,
  error,
  fileName,
  records,
  columnNames,
}) {
  await recordWorkerHeartbeat({ workerName, script });

  const job = await prisma.syncJob.findUnique({ where: { id: Number(jobId) } });
  if (!job) {
    const err = new Error('Sync job not found.');
    err.status = 404;
    throw err;
  }
  if (job.status === 'cancelled') {
    return { cancelled: true };
  }

  let logs = Array.isArray(job.logs) ? [...job.logs] : [];
  let totalBots = job.totalBots;
  let processedBots = job.processedBots || 0;
  let currentBot = job.currentBot;

  if (Array.isArray(logsAppend) && logsAppend.length) {
    for (const rawLine of logsAppend) {
      const line = String(rawLine || '').trimEnd();
      if (!line) continue;
      logs.push(line);
      const p = parseProgressLine(line);
      if (p) {
        if (typeof p.totalBots === 'number') totalBots = p.totalBots;
        if (p.incrementProcessed) {
          processedBots += 1;
          currentBot = p.currentBot;
        }
        if (p.doneLine && totalBots !== null) {
          processedBots = Math.max(processedBots, totalBots);
        }
      }
    }
    if (logs.length > MAX_LOG_LINES) logs = logs.slice(-MAX_LOG_LINES);
  }

  if (status === 'completed') {
    if (!Array.isArray(records) || !records.length) {
      throw new Error('Worker completed without any bot records.');
    }
    const cleanFileName = String(fileName || 'bot_details_fetch.xlsx').slice(0, 200);
    const cols = Array.isArray(columnNames) ? columnNames.map(String) : [];
    const colSet = new Set(cols);
    const settings = await getSettings(prisma);
    const missingExtra = settings.extraColumns.filter((k) => !colSet.has(k));

    let savedImport = Prisma.DbNull;
    let result = Prisma.DbNull;

    if (job.autoSave) {
      const isAutoSync = Boolean(job.result && typeof job.result === 'object' && job.result.trigger === 'auto-sync');
      const saved = await createImport(prisma, {
        fileName: cleanFileName,
        note: job.note || null,
        records,
        source: isAutoSync ? 'auto-sync' : 'manual',
        dedupe: isAutoSync,
      });
      if (cols.length) {
        await saveSettings(prisma, { excelColumns: cols }).catch(() => {});
      }
      savedImport = saved;
      logs.push(
        saved.deduplicated
          ? `No changes vs import #${saved.id} — updated lastCheckedAt.`
          : `Saved directly as import #${saved.id}.`
      );
    } else {
      result = {
        fileName: cleanFileName,
        records,
        missingExtra,
        columnNames: cols,
      };
    }

    await prisma.syncJob.update({
      where: { id: job.id },
      data: {
        status: 'completed',
        phase: 'done',
        totalBots,
        processedBots,
        currentBot,
        logs: logs.slice(-MAX_LOG_LINES),
        savedImport,
        result,
        finishedAt: new Date(),
      },
    });
    return { ok: true, status: 'completed' };
  }

  if (status === 'failed') {
    const errMsg = String(error || 'Worker reported a failure.').slice(0, 1000);
    logs.push(`ERROR: ${errMsg}`);
    await prisma.syncJob.update({
      where: { id: job.id },
      data: {
        status: 'failed',
        phase: 'error',
        error: errMsg,
        totalBots,
        processedBots,
        currentBot,
        logs: logs.slice(-MAX_LOG_LINES),
        finishedAt: new Date(),
      },
    });
    return { ok: true, status: 'failed' };
  }

  await prisma.syncJob.update({
    where: { id: job.id },
    data: {
      phase: phase ? String(phase).slice(0, 60) : job.phase,
      totalBots,
      processedBots,
      currentBot,
      logs: logs.slice(-MAX_LOG_LINES),
    },
  });

  return { ok: true, cancelled: false };
}
