import { prisma } from '@/lib/db';
import { verifyAdminPin } from '@/lib/admin-pin';
import { handle } from '@/lib/http';
import { getImport, deleteImport, toggleImportPinned } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, { params }) => {
  const res = await getImport(prisma, params.id, { carryForward: true });
  if (!res) throw new Error('Import not found.');
  return res;
});

export const PATCH = handle(async (req, { params }) => {
  const body = await req.json().catch(() => ({}));
  return toggleImportPinned(prisma, params.id, body?.pinned);
});

export const DELETE = handle(async (req, { params }) => {
  verifyAdminPin(req);
  return deleteImport(prisma, params.id);
});
