import { prisma } from '@/lib/db';
import { verifyAdminPin } from '@/lib/admin-pin';
import { handle } from '@/lib/http';
import { applyImportRetention } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const POST = handle(async (req) => {
  verifyAdminPin(req);
  return applyImportRetention(prisma, { dryRun: true });
});
