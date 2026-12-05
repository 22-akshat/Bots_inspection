import { prisma } from '@/lib/db';
import { handle } from '@/lib/http';
import { compareImports } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle((req) => {
  const u = new URL(req.url);
  return compareImports(prisma, u.searchParams.get('from'), u.searchParams.get('to'));
});
