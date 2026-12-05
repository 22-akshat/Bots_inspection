import { prisma } from '@/lib/db';
import { handle } from '@/lib/http';
import { getLatestImport } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle(async () => (await getLatestImport(prisma)) || { import: null, records: [] });
