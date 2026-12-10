import "server-only";
import { prisma, serializableTx } from "./db";
import { logActivity } from "./activity";
import { appendLedger, getBalance, lockAccount } from "./ledger";
import { getSettings } from "./settings";
import { creditExpiryInstant, dateToDb, jmDateString } from "./time";

/**
 * Credit expiry job (Vercel Cron, daily at 5 PM Jamaica = 22:00 UTC; safe to run more often).
 *  - For every account whose visit date is today (once the expiry time has passed) or earlier,
 *    writes ONE `expiry` ledger entry for the remaining balance (idempotent via dedupeKey).
 *  - Marks accounts from previous days as `expired`.
 * `force` (demo only) expires today's credits immediately, ignoring the clock.
 */
export async function runCreditExpiry(opts: { now?: Date; force?: boolean; staffId?: string | null } = {}) {
  const now = opts.now ?? new Date();
  const settings = await getSettings();
  const today = jmDateString(now);
  const pastExpiryToday = now.getTime() >= creditExpiryInstant(today, settings.creditExpiryTime).getTime();
  const lastDate = pastExpiryToday || opts.force ? today : null;

  const candidates = await prisma.account.findMany({
    where: {
      visitDate: lastDate ? { lte: dateToDb(lastDate) } : { lt: dateToDb(today) },
      ledgerEntries: { none: { type: "expiry" } },
    },
    select: { id: true },
  });
  // Only accounts with a positive balance need an entry.
  const sums = candidates.length
    ? await prisma.ledgerEntry.groupBy({ by: ["accountId"], where: { accountId: { in: candidates.map((c) => c.id) } }, _sum: { amount: true } })
    : [];
  const positive = sums.filter((s) => (s._sum.amount ?? 0) > 0).map((s) => s.accountId);

  let expiredAccounts = 0;
  let expiredCredits = 0;
  for (const accountId of positive) {
    const amount = await serializableTx(async (tx) => {
      await lockAccount(tx, accountId);
      if (await tx.ledgerEntry.findUnique({ where: { dedupeKey: `expiry:${accountId}` } })) return 0;
      const bal = await getBalance(accountId, tx);
      if (bal <= 0) return 0;
      await appendLedger(tx, { accountId, type: "expiry", amount: -bal, note: `Unused credits expired at ${settings.creditExpiryTime}`, dedupeKey: `expiry:${accountId}` });
      return bal;
    });
    if (amount > 0) {
      expiredAccounts++;
      expiredCredits += amount;
    }
  }

  const marked = await prisma.account.updateMany({ where: { visitDate: { lt: dateToDb(today) }, status: { not: "expired" } }, data: { status: "expired", expiredAt: now } });
  if (expiredAccounts > 0 || marked.count > 0 || opts.staffId) {
    await prisma.$transaction((tx) => logActivity(tx, { action: "expiry_run", staffId: opts.staffId ?? null, amountJmd: expiredCredits, details: { expiredAccounts, expiredCredits, accountsMarkedExpired: marked.count, forced: !!opts.force } }));
  }
  return { today, expiredAccounts, expiredCredits, accountsMarkedExpired: marked.count, ranForToday: !!lastDate };
}
