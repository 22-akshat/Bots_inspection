import { handle } from '@/lib/http';
import { pollWorkerJob, updateWorkerJob, verifyWorkerAuth } from '@/lib/sync-queue';

export const dynamic = 'force-dynamic';

export const POST = handle(async (req) => {
  verifyWorkerAuth(req);
  const body = await req.json().catch(() => ({}));
  const action = body && body.action ? String(body.action) : 'poll';

  if (action === 'poll') {
    return pollWorkerJob({
      workerName: body.workerName,
      script: body.script,
    });
  }

  if (action === 'update') {
    return updateWorkerJob({
      jobId: body.jobId,
      workerName: body.workerName,
      script: body.script,
      phase: body.phase,
      logsAppend: body.logsAppend,
      status: body.status,
      error: body.error,
      fileName: body.fileName,
      records: body.records,
      columnNames: body.columnNames,
    });
  }

  const err = new Error('Unknown worker action.');
  err.status = 400;
  throw err;
});
