import { handle } from '@/lib/http';
import { acknowledgeSync, cancelSync, getSyncStatus, startSync } from '@/lib/fleet-sync';

export const dynamic = 'force-dynamic';

export const GET = handle(() => getSyncStatus());

export const POST = handle(async (req) => {
  const body = await req.json().catch(() => ({}));
  return startSync({
    autoSave: Boolean(body && body.autoSave),
    note: body && body.note ? String(body.note) : '',
  });
});

export const PATCH = handle(async (req) => {
  const body = await req.json().catch(() => ({}));
  return acknowledgeSync(body && body.id);
});

export const DELETE = handle(() => cancelSync());
