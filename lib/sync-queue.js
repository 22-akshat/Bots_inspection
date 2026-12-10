import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { FW_VERSIONS_PREFIX, wantedSet } from './constants.js';
import { prisma } from './db.js';
import { parseProgressLine } from './fleet-sync.js';
import { createImport, getSettings, saveSettings } from './service.js';

const HEARTBEAT_KEY = 'sync_worker_heartbeat';
const WORKER_ONLINE_MS = 20_000;
const MAX_LOG_LINES = 200;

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
  const token = getWorkerToken();
  const [hbRow, latestJob] = await Promise.all([
    prisma.setting.findUnique({ where: { key: HEARTBEAT_KEY } }),
    prisma.syncJob.findFirst({ orderBy: { id: 'desc' } }),
  ]);
  const hb = hbRow && hbRow.value && typeof hbRow.value === 'object' ? hbRow.value : null;
  const lastSeenMs = hb && hb.lastSeenAt ? Date.parse(hb.lastSeenAt) : 0;
  const workerOnline = Boolean(lastSeenMs && Date.now() - lastSeenMs < WORKER_ONLINE_MS);

  return {
    configured: Boolean(token),
    mode: 'worker',
    missing: token ? [] : ['FLEET_SYNC_TOKEN'],
    targetLabel: hb?.workerName || 'External fleet worker',
    remoteScript: hb?.script || '~/helper_scripts/script_fetch_only.py',
    workerOnline,
    workerName: hb?.workerName || null,
    workerLastSeenAt: hb?.lastSeenAt || null,
    job: sanitizeJob(latestJob),
  };
}

export async function enqueueWorkerSync({ autoSave = false, note = '' } = {}) {
  if (!isWorkerModeEnabled()) {
    const err = new Error('Worker sync is not configured (set FLEET_SYNC_TOKEN or ADMIN_TOKEN).');
    err.status = 400;
    throw err;
  }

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
  const active = await prisma.syncJob.findFirst({
    where: { status: { in: ['queued', 'running'] } },
    orderBy: { id: 'desc' },
  });
  if (active) {
    const logs = Array.isArray(active.logs) ? [...active.logs] : [];
    logs.push('Sync cancelled by user.');
    await prisma.syncJob.update({
      where: { id: active.id },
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
  await recordWorkerHeartbeat({ workerName, script });

  const queued = await prisma.syncJob.findFirst({
    where: { status: 'queued' },
    orderBy: { id: 'asc' },
  });
  if (!queued) return { job: null };

  const claimed = await prisma.syncJob.updateMany({
    where: { id: queued.id, status: 'queued' },
    data: {
      status: 'running',
      phase: 'connecting',
      workerName: String(workerName || 'fleet-worker').slice(0, 120),
    },
  });
  if (!claimed.count) return { job: null };

  const settings = await getSettings(prisma);
  const job = await prisma.syncJob.findUnique({ where: { id: queued.id } });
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
      const saved = await createImport(prisma, {
        fileName: cleanFileName,
        note: job.note || null,
        records,
      });
      if (cols.length) {
        await saveSettings(prisma, { excelColumns: cols }).catch(() => {});
      }
      savedImport = saved;
      logs.push(`Saved directly as import #${saved.id}.`);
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
