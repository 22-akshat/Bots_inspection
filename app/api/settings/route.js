import { prisma } from '@/lib/db';
import { handle } from '@/lib/http';
import { getSettings, saveSettings } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle(() => getSettings(prisma));

export const PUT = handle(async (req) => saveSettings(prisma, await req.json()));
