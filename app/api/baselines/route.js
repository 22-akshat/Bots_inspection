import { prisma } from '@/lib/db';
import { verifyAdminPin } from '@/lib/admin-pin';
import { handle } from '@/lib/http';
import { getBaselinesStore, mutateBaselines, saveBaselinesStore } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle(() => getBaselinesStore(prisma));

export const POST = handle(async (req) => {
  verifyAdminPin(req);
  return mutateBaselines(prisma, await req.json());
});

export const PUT = handle(async (req) => {
  verifyAdminPin(req);
  const body = await req.json();
  if (body && body.action) return mutateBaselines(prisma, body);
  return saveBaselinesStore(prisma, body);
});

export const DELETE = handle(async (req) => {
  verifyAdminPin(req);
  const u = new URL(req.url);
  const id = u.searchParams.get('id');
  return mutateBaselines(prisma, { action: 'delete', id });
});
