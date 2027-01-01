import { prisma } from '@/lib/db';
import { handle } from '@/lib/http';
import { getSettings, saveSettings } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle((req) => {
  const u = new URL(req.url);
  return getSettings(prisma, { includeExcelColumns: u.searchParams.get('includeColumns') === '1' });
});

export const PUT = handle(async (req) => saveSettings(prisma, await req.json()));

export const POST = PUT;
