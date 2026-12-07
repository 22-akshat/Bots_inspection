import { prisma } from '@/lib/db';
import { requireAuth } from '@/lib/auth';
import { handle } from '@/lib/http';
import { listImports, createImport } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle(() => listImports(prisma));

export const POST = handle(async (req) => {
  requireAuth(req);
  const body = await req.json();
  return createImport(prisma, body);
});
