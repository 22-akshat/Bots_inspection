import { prisma } from '@/lib/db';
import { handle } from '@/lib/http';
import { botHistory } from '@/lib/service';

export const dynamic = 'force-dynamic';

export const GET = handle((req, { params }) => botHistory(prisma, decodeURIComponent(params.botId)));
