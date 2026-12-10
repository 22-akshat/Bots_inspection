import { prisma } from '@/lib/db';
import { handle } from '@/lib/http';
import { getImport, deleteImport } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, { params }) => {
  const res = await getImport(prisma, params.id, { carryForward: true });
  if (!res) throw new Error('Import not found.');
  return res;
});

export const DELETE = handle((req, { params }) => deleteImport(prisma, params.id));
