import { prisma } from '@/lib/db';
import { requireAuth } from '@/lib/auth';
import { handle } from '@/lib/http';
import { getImport, deleteImport } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, { params }) => {
  const res = await getImport(prisma, params.id);
  if (!res) throw new Error('Import not found.');
  return res;
});

export const DELETE = handle((req, { params }) => {
  requireAuth(req);
  return deleteImport(prisma, params.id);
});
