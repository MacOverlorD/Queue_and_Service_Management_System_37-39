import { PrismaClient } from "@prisma/client";

// H-04 (G-04): removes expired session rows and returns how many were deleted.
export async function purgeExpiredSessions(prisma: PrismaClient, now: Date = new Date()): Promise<number> {
  const { count } = await prisma.session.deleteMany({ where: { expiresAt: { lte: now } } });
  return count;
}
