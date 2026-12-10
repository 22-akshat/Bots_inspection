import { NextResponse } from 'next/server';
import { pollWorkerJob, updateWorkerJob, verifyWorkerAuth } from '@/lib/sync-queue';

export const dynamic = 'force-dynamic';

function textResponse(body, status = 200) {
  return new NextResponse(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

export async function POST(req) {
  const url = new URL(req.url);
  const queryAction = url.searchParams.get('action') || '';
  const wantText = url.searchParams.get('format') === 'text';

  try {
    verifyWorkerAuth(req);

    const contentType = (req.headers.get('content-type') || '').toLowerCase();
    let body = {};
    if (contentType.includes('text/plain')) {
      const rawText = await req.text();
      body = {
        action: queryAction || 'update',
        jobId: url.searchParams.get('jobId'),
        workerName: url.searchParams.get('workerName'),
        script: url.searchParams.get('script'),
        phase: url.searchParams.get('phase'),
        status: url.searchParams.get('status'),
        logsAppend: url.searchParams.get('status') === 'failed' ? [] : rawText.split(/\r?\n/),
        error: url.searchParams.get('status') === 'failed' ? rawText.trim() : undefined,
      };
    } else {
      body = await req.json().catch(() => ({}));
      if (!body.action && queryAction) body.action = queryAction;
      if (!body.workerName && url.searchParams.get('workerName')) {
        body.workerName = url.searchParams.get('workerName');
      }
      if (!body.script && url.searchParams.get('script')) {
        body.script = url.searchParams.get('script');
      }
    }

    const action = body && body.action ? String(body.action) : 'poll';

    if (action === 'poll') {
      const res = await pollWorkerJob({
        workerName: body.workerName,
        script: body.script,
      });
      if (wantText) {
        if (!res.job) return textResponse('JOB_ID=NONE\n');
        const lines = [
          `JOB_ID=${res.job.id}`,
          `WANTED_COLS=${(res.wantedColumns || []).join(',')}`,
          `WANTED_PREFIXES=${(res.wantedPrefixes || []).join(',')}`,
        ];
        return textResponse(lines.join('\n') + '\n');
      }
      return NextResponse.json(res);
    }

    if (action === 'update') {
      const res = await updateWorkerJob({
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
      if (wantText) {
        return textResponse(`CANCELLED=${res && res.cancelled ? 1 : 0}\n`);
      }
      return NextResponse.json(res);
    }

    const err = new Error('Unknown worker action.');
    err.status = 400;
    throw err;
  } catch (e) {
    const status = e && Number.isInteger(e.status) ? e.status : 400;
    if (status >= 500) console.error(e);
    const msg = e && e.message ? e.message : 'Something went wrong.';
    if (wantText) return textResponse(`ERROR=${msg}\n`, status);
    return NextResponse.json({ error: msg }, { status });
  }
}
