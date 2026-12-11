import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prisma } from './db.js';
import { importFile } from './parse.js';
import { createImport, getSettings, saveSettings } from './service.js';

const MAX_LOG_LINES = 200;
const DEFAULT_TIMEOUT_SEC = 900;

const SAFE_SSH_TOKEN = /^[a-zA-Z0-9._@-]+$/;
const SAFE_PORT = /^\d{1,5}$/;

function getStore() {
  if (!globalThis.__fleetSyncStore) {
    globalThis.__fleetSyncStore = {
      job: null,
      child: null,
      seq: 0,
    };
  }
  return globalThis.__fleetSyncStore;
}

function readEnvConfig() {
  const jumpHost = (process.env.FLEET_SSH_JUMP_HOST || '').trim();
  const jumpUser = (process.env.FLEET_SSH_JUMP_USER || '').trim();
  const jumpPort = (process.env.FLEET_SSH_JUMP_PORT || '22').trim();
  const keyPath = (process.env.FLEET_SSH_KEY_PATH || '').trim();
  const keyContent = (process.env.FLEET_SSH_KEY || '').trim();
  const keyBase64 = (process.env.FLEET_SSH_KEY_BASE64 || '').trim();

  const targetHost = (process.env.FLEET_SSH_TARGET_HOST || '').trim();
  const targetUser = (process.env.FLEET_SSH_TARGET_USER || '').trim();
  const targetPort = (process.env.FLEET_SSH_TARGET_PORT || '22').trim();
  const targetPass = process.env.FLEET_SSH_TARGET_PASS || '';

  const remoteScript = (process.env.FLEET_REMOTE_SCRIPT || '~/helper_scripts/script_fetch_only.py').trim();
  const remoteExcel = (process.env.FLEET_REMOTE_EXCEL || '~/helper_scripts/bot_details_fetch.xlsx').trim();
  const timeoutSec = Math.max(30, parseInt(process.env.FLEET_SYNC_TIMEOUT_SEC || String(DEFAULT_TIMEOUT_SEC), 10) || DEFAULT_TIMEOUT_SEC);

  return {
    jumpHost,
    jumpUser,
    jumpPort,
    keyPath,
    keyContent,
    keyBase64,
    targetHost,
    targetUser,
    targetPort,
    targetPass,
    remoteScript,
    remoteExcel,
    timeoutSec,
  };
}

function validateSshToken(val, label) {
  if (!val || !SAFE_SSH_TOKEN.test(val)) {
    throw new Error(`Invalid ${label} value in environment configuration.`);
  }
}

function validatePort(val, label) {
  if (!SAFE_PORT.test(val)) {
    throw new Error(`Invalid ${label} port in environment configuration.`);
  }
  const n = Number(val);
  if (n < 1 || n > 65535) throw new Error(`${label} port must be between 1 and 65535.`);
}

function shellQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function remotePathExpr(p) {
  if (p === '~') return '"$HOME"';
  if (p.startsWith('~/')) {
    return '"$HOME"/' + shellQuote(p.slice(2));
  }
  return shellQuote(p);
}

/**
 * Return non-secret configuration status for the UI.
 */
export function getSyncConfigStatus() {
  const cfg = readEnvConfig();
  const missing = [];
  if (!cfg.targetHost) missing.push('FLEET_SSH_TARGET_HOST');
  if (!cfg.targetUser) missing.push('FLEET_SSH_TARGET_USER');
  if (cfg.jumpHost) {
    if (!cfg.jumpUser) missing.push('FLEET_SSH_JUMP_USER');
    if (!cfg.keyPath && !cfg.keyContent && !cfg.keyBase64) missing.push('FLEET_SSH_KEY_PATH');
  }
  const configured = missing.length === 0;
  const targetLabel = cfg.targetUser && cfg.targetHost
    ? `${cfg.targetUser}@${cfg.targetHost}${cfg.jumpHost ? ` via ${cfg.jumpHost}` : ''}`
    : null;
  return {
    configured,
    missing,
    targetLabel,
    remoteScript: cfg.remoteScript,
  };
}

function sanitizeJobForClient(job) {
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    phase: job.phase,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    autoSave: job.autoSave,
    totalBots: job.totalBots,
    processedBots: job.processedBots,
    currentBot: job.currentBot,
    logs: job.logs,
    error: job.error,
    savedImport: job.savedImport,
    result: job.result,
    acknowledged: Boolean(job.acknowledged),
  };
}

export function getSyncStatus() {
  const store = getStore();
  return {
    ...getSyncConfigStatus(),
    job: sanitizeJobForClient(store.job),
  };
}

/**
 * Parse a remote script output line to extract bot progress without changing the Python script.
 */
export function parseProgressLine(line) {
  const totalMatch = /Butler API returned (\d+) bot\(s\)/.exec(line);
  if (totalMatch) {
    return { totalBots: parseInt(totalMatch[1], 10) };
  }
  const botMatch = /Attempting SSH to Bot ([^\s(]+)\s*\(([^)]+)\)/.exec(line);
  if (botMatch) {
    return { incrementProcessed: true, currentBot: `${botMatch[1]} (${botMatch[2]})` };
  }
  const doneMatch = /Fetch complete:/.exec(line);
  if (doneMatch) {
    return { doneLine: true };
  }
  return null;
}

function appendLog(job, line) {
  if (!line) return;
  job.logs.push(line);
  if (job.logs.length > MAX_LOG_LINES) {
    job.logs.splice(0, job.logs.length - MAX_LOG_LINES);
  }
  const p = parseProgressLine(line);
  if (!p) return;
  if (typeof p.totalBots === 'number') job.totalBots = p.totalBots;
  if (p.incrementProcessed) {
    job.processedBots += 1;
    job.currentBot = p.currentBot;
  }
  if (p.doneLine && job.totalBots !== null) {
    job.processedBots = Math.max(job.processedBots, job.totalBots);
  }
}

function prepareSshContext(cfg) {
  validateSshToken(cfg.targetHost, 'FLEET_SSH_TARGET_HOST');
  validateSshToken(cfg.targetUser, 'FLEET_SSH_TARGET_USER');
  validatePort(cfg.targetPort, 'FLEET_SSH_TARGET_PORT');

  if (cfg.jumpHost) {
    validateSshToken(cfg.jumpHost, 'FLEET_SSH_JUMP_HOST');
    validateSshToken(cfg.jumpUser, 'FLEET_SSH_JUMP_USER');
    validatePort(cfg.jumpPort, 'FLEET_SSH_JUMP_PORT');
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-ssh-'));
  fs.chmodSync(tempDir, 0o700);

  let resolvedKeyPath = cfg.keyPath;
  if (!resolvedKeyPath && (cfg.keyBase64 || cfg.keyContent)) {
    const rawKey = cfg.keyBase64
      ? Buffer.from(cfg.keyBase64, 'base64').toString('utf8')
      : cfg.keyContent.replace(/\\n/g, '\n');
    resolvedKeyPath = path.join(tempDir, 'jump_key');
    fs.writeFileSync(resolvedKeyPath, rawKey.endsWith('\n') ? rawKey : rawKey + '\n', { mode: 0o600 });
  } else if (resolvedKeyPath) {
    if (resolvedKeyPath.startsWith('~/')) {
      resolvedKeyPath = path.join(os.homedir(), resolvedKeyPath.slice(2));
    }
    if (!fs.existsSync(resolvedKeyPath)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      throw new Error(`SSH key file not found at FLEET_SSH_KEY_PATH (${resolvedKeyPath}).`);
    }
    // Copy into a 0600 temp file so OpenSSH does not reject keys with broader permissions (e.g. 0664).
    const keyCopy = path.join(tempDir, 'jump_key');
    fs.copyFileSync(resolvedKeyPath, keyCopy);
    fs.chmodSync(keyCopy, 0o600);
    resolvedKeyPath = keyCopy;
  }

  let askpassPath = null;
  if (cfg.targetPass) {
    askpassPath = path.join(tempDir, 'askpass.sh');
    fs.writeFileSync(askpassPath, '#!/bin/sh\nprintf "%s\\n" "$FLEET_SSH_PASS"\n', { mode: 0o700 });
  }

  const cleanup = () => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  };

  return { resolvedKeyPath, askpassPath, cleanup };
}

function buildSshArgs(cfg, ctx, remoteCmd) {
  const args = [
    '-T',
    '-e', 'none',
    '-p', cfg.targetPort,
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=30',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
  ];

  if (cfg.jumpHost) {
    const proxyParts = [
      'ssh',
      '-p', cfg.jumpPort,
      '-o', 'BatchMode=yes',
      '-o', 'StrictHostKeyChecking=accept-new',
      '-o', 'ConnectTimeout=12',
    ];
    if (ctx.resolvedKeyPath) {
      proxyParts.push('-i', shellQuote(ctx.resolvedKeyPath));
    }
    proxyParts.push('-W', '%h:%p', `${cfg.jumpUser}@${cfg.jumpHost}`);
    args.push('-o', `ProxyCommand=${proxyParts.join(' ')}`);
  }

  if (cfg.targetPass) {
    args.push(
      '-o', 'PreferredAuthentications=password',
      '-o', 'PubkeyAuthentication=no',
      '-o', 'NumberOfPasswordPrompts=1'
    );
  } else if (ctx.resolvedKeyPath && !cfg.jumpHost) {
    args.push('-i', ctx.resolvedKeyPath, '-o', 'BatchMode=yes');
  }

  args.push(`${cfg.targetUser}@${cfg.targetHost}`, remoteCmd);
  return args;
}

function runSshCommand({ cfg, ctx, remoteCmd, binaryStdout = false, onLine, timeoutMs, store, job }) {
  return new Promise((resolve, reject) => {
    const args = buildSshArgs(cfg, ctx, remoteCmd);
    const env = { ...process.env };
    if (ctx.askpassPath) {
      env.SSH_ASKPASS = ctx.askpassPath;
      env.SSH_ASKPASS_REQUIRE = 'force';
      env.DISPLAY = env.DISPLAY || ':0';
      env.FLEET_SSH_PASS = cfg.targetPass;
    }

    const child = spawn('ssh', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    store.child = child;

    let settled = false;
    const chunks = [];
    let outBuf = '';
    let errBuf = '';
    const errTail = [];

    const timer = setTimeout(() => {
      if (!settled) {
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 3000);
        settled = true;
        reject(new Error(`SSH command timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }
    }, timeoutMs);

    function flushLines(buf, chunkStr, isErr) {
      let combined = buf + chunkStr;
      const lines = combined.split(/\r?\n/);
      const rest = lines.pop() || '';
      for (const ln of lines) {
        if (isErr) {
          errTail.push(ln);
          if (errTail.length > 20) errTail.shift();
        }
        if (onLine) onLine(ln);
      }
      return rest;
    }

    child.stdout.on('data', (d) => {
      if (binaryStdout) {
        chunks.push(d);
      } else {
        outBuf = flushLines(outBuf, d.toString('utf8'), false);
      }
    });

    child.stderr.on('data', (d) => {
      errBuf = flushLines(errBuf, d.toString('utf8'), true);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      if (store.child === child) store.child = null;
      if (!settled) {
        settled = true;
        reject(new Error(`Failed to launch ssh: ${err.message}`));
      }
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (store.child === child) store.child = null;
      if (!binaryStdout && outBuf.trim() && onLine) onLine(outBuf.trim());
      if (errBuf.trim()) {
        errTail.push(errBuf.trim());
        if (onLine) onLine(errBuf.trim());
      }
      if (settled) return;
      settled = true;

      if (job.cancelled) {
        reject(new Error('Sync cancelled by user.'));
        return;
      }
      if (code !== 0) {
        const tail = errTail.filter(Boolean).slice(-4).join(' | ');
        reject(new Error(`SSH exited with ${signal ? `signal ${signal}` : `code ${code}`}${tail ? `: ${tail}` : ''}`));
        return;
      }
      resolve(binaryStdout ? Buffer.concat(chunks) : null);
    });
  });
}

async function executeSyncJob(job, cfg, ctx) {
  const store = getStore();
  try {
    const scriptDir = path.posix.dirname(cfg.remoteScript);
    const scriptName = path.posix.basename(cfg.remoteScript);
    const runCmd = `bash -lc ${shellQuote(`cd ${remotePathExpr(scriptDir)} && python3 -u ${shellQuote(scriptName)}`)}`;

    job.phase = 'running_script';
    appendLog(job, `Connecting to ${cfg.targetUser}@${cfg.targetHost}${cfg.jumpHost ? ` via ${cfg.jumpHost}` : ''}...`);

    await runSshCommand({
      cfg,
      ctx,
      remoteCmd: runCmd,
      timeoutMs: cfg.timeoutSec * 1000,
      store,
      job,
      onLine: (line) => appendLog(job, line),
    });

    job.phase = 'downloading_excel';
    appendLog(job, `Downloading ${cfg.remoteExcel}...`);

    const downloadCmd = `sh -c ${shellQuote(`cat ${remotePathExpr(cfg.remoteExcel)}`)}`;
    const fileBuf = await runSshCommand({
      cfg,
      ctx,
      remoteCmd: downloadCmd,
      binaryStdout: true,
      timeoutMs: 120_000,
      store,
      job,
    });

    if (!fileBuf || !fileBuf.length) {
      throw new Error(`Remote file ${cfg.remoteExcel} is empty or could not be read.`);
    }

    job.phase = 'parsing';
    appendLog(job, `Downloaded ${(fileBuf.length / (1024 * 1024)).toFixed(2)} MB. Parsing worksheet...`);

    const settings = await getSettings(prisma);
    const fileName = path.posix.basename(cfg.remoteExcel) || 'bot_details_fetch.xlsx';
    const blob = new Blob([fileBuf]);
    blob.name = fileName;

    const parsed = await importFile(blob, { extras: settings.extraColumns });
    appendLog(job, `Parsed ${parsed.records.length} bot(s) (${parsed.columnNames.length} columns).`);

    if (job.autoSave) {
      job.phase = 'saving';
      const saved = await createImport(prisma, {
        fileName,
        note: job.note || null,
        records: parsed.records,
        source: 'manual',
        dedupe: false,
      });
      if (parsed.columnNames && parsed.columnNames.length) {
        await saveSettings(prisma, { excelColumns: parsed.columnNames }).catch(() => {});
      }
      job.savedImport = saved;
      appendLog(job, `Saved directly as import #${saved.id}.`);
    } else {
      job.result = {
        fileName,
        records: parsed.records,
        missingExtra: parsed.missingExtra,
        columnNames: parsed.columnNames,
      };
    }

    job.status = 'completed';
    job.phase = 'done';
    job.finishedAt = new Date().toISOString();
  } catch (err) {
    job.status = job.cancelled ? 'cancelled' : 'failed';
    job.phase = 'error';
    job.error = err && err.message ? err.message : 'Sync failed.';
    job.finishedAt = new Date().toISOString();
    appendLog(job, `ERROR: ${job.error}`);
  } finally {
    ctx.cleanup();
  }
}

export function startSync({ autoSave = false, note = '' } = {}) {
  const store = getStore();
  if (store.job && store.job.status === 'running') {
    const err = new Error('A fleet sync is already running.');
    err.status = 409;
    throw err;
  }

  const status = getSyncConfigStatus();
  if (!status.configured) {
    const err = new Error(`Remote SSH sync is not configured (missing: ${status.missing.join(', ')}).`);
    err.status = 400;
    throw err;
  }

  const cfg = readEnvConfig();
  const ctx = prepareSshContext(cfg);

  store.seq += 1;
  const job = {
    id: store.seq,
    status: 'running',
    phase: 'connecting',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    autoSave: Boolean(autoSave),
    note: String(note || '').trim().slice(0, 500),
    totalBots: null,
    processedBots: 0,
    currentBot: null,
    logs: [],
    error: null,
    savedImport: null,
    result: null,
    acknowledged: false,
    cancelled: false,
  };
  store.job = job;

  // Run in background so the HTTP request returns immediately without timing out.
  setImmediate(() => {
    executeSyncJob(job, cfg, ctx);
  });

  return getSyncStatus();
}

export function acknowledgeSync(id) {
  const store = getStore();
  if (store.job && (!id || store.job.id === Number(id))) {
    store.job.acknowledged = true;
    store.job.result = null;
  }
  return getSyncStatus();
}

export function cancelSync() {
  const store = getStore();
  if (!store.job || store.job.status !== 'running') {
    return getSyncStatus();
  }
  store.job.cancelled = true;
  if (store.child) {
    store.child.kill('SIGTERM');
    setTimeout(() => {
      if (store.child) store.child.kill('SIGKILL');
    }, 2000);
  }
  return getSyncStatus();
}
