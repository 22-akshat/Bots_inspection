import { prisma } from '@/lib/db';
import { isAdminPinEnabled } from '@/lib/admin-pin';
import { handle } from '@/lib/http';
import { getSettings, saveSettings } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req) => {
  const u = new URL(req.url);
  const data = await getSettings(prisma, { includeExcelColumns: u.searchParams.get('includeColumns') === '1' });
  return { ...data, adminPinEnabled: isAdminPinEnabled() };
});

export const PUT = handle(async (req) => saveSettings(prisma, await req.json()));
