import { Prisma, PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({ log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"] });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export type Tx = Prisma.TransactionClient;

function isSerializationFailure(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2034") return true; // transaction conflict / deadlock
  }
  const msg = e instanceof Error ? e.message : String(e);
  return /40001|could not serialize|deadlock detected|40P01/i.test(msg);
}

/**
 * Run fn inside a SERIALIZABLE transaction, retrying on serialization failures.
 * Used wherever two concurrent requests could both pass a check (capacity, balances).
 */
export async function serializableTx<T>(fn: (tx: Tx) => Promise<T>, retries = 6): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10_000,
        timeout: 20_000,
      });
    } catch (e) {
      attempt++;
      if (attempt > retries || !isSerializationFailure(e)) throw e;
      await new Promise((r) => setTimeout(r, 20 * attempt + Math.random() * 50));
    }
  }
}
