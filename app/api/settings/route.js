import { prisma } from '@/lib/db';
import { requireAuth } from '@/lib/auth';
import { handle } from '@/lib/http';
import { getSettings, saveSettings } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle((req) => {
  const u = new URL(req.url);
  return getSettings(prisma, { includeExcelColumns: u.searchParams.get('includeColumns') === '1' });
});

export const PUT = handle(async (req) => {
  requireAuth(req);
  return saveSettings(prisma, await req.json());
});
