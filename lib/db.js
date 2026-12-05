import { PrismaClient } from '@prisma/client';

const g = globalThis;
export const prisma = g.__fleetPrisma || new PrismaClient();
if (process.env.NODE_ENV !== 'production') g.__fleetPrisma = prisma;
