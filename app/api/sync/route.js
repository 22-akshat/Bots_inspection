import { handle } from '@/lib/http';
import {
  acknowledgeSync,
  cancelSync,
  getSyncConfigStatus,
  getSyncStatus,
  startSync,
} from '@/lib/fleet-sync';
import {
  acknowledgeWorkerSync,
  cancelWorkerSync,
  enqueueWorkerSync,
  getWorkerSyncStatus,
  isWorkerModeEnabled,
} from '@/lib/sync-queue';

export const dynamic = 'force-dynamic';

function useLocalSshMode() {
  return getSyncConfigStatus().configured;
}

export const GET = handle(async () => {
  if (useLocalSshMode()) {
    return { ...getSyncStatus(), mode: 'ssh' };
  }
  if (isWorkerModeEnabled()) {
    return getWorkerSyncStatus();
  }
  return { ...getSyncStatus(), mode: 'none' };
});

export const POST = handle(async (req) => {
  const body = await req.json().catch(() => ({}));
  const opts = {
    autoSave: Boolean(body && body.autoSave),
    note: body && body.note ? String(body.note) : '',
  };
  if (useLocalSshMode()) {
    return { ...startSync(opts), mode: 'ssh' };
  }
  return enqueueWorkerSync(opts);
});

export const PATCH = handle(async (req) => {
  const body = await req.json().catch(() => ({}));
  const id = body && body.id;
  if (useLocalSshMode()) {
    return { ...acknowledgeSync(id), mode: 'ssh' };
  }
  return acknowledgeWorkerSync(id);
});

export const DELETE = handle(async () => {
  if (useLocalSshMode()) {
    return { ...cancelSync(), mode: 'ssh' };
  }
  return cancelWorkerSync();
});
