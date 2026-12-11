import "server-only";
import { prisma, serializableTx } from "./db";
import { logActivity } from "./activity";
import { appendLedger, getBalance, lockAccount } from "./ledger";
import { getSettings } from "./settings";
import { creditExpiryInstant, dateToDb, jmDateString } from "./time";

/**
 * Credit expiry job (Vercel Cron, daily at 5 PM Jamaica = 22:00 UTC; safe to run more often).
 *  - For every account whose visit date is today (once the expiry time has passed) or earlier and that still
 *    has a positive balance, writes an `expiry` ledger entry for the remaining balance. Idempotent: the balance
 *    is re-read under the account lock, so a second run finds nothing to expire. Credits that reach an account
 *    after an earlier expiry entry (late refunds etc.) are picked up by the next run instead of being orphaned.
 *  - Marks accounts from previous days as `expired`.
 * `force` (demo only) expires today's credits immediately, ignoring the clock.
 */
export async function runCreditExpiry(opts: { now?: Date; force?: boolean; staffId?: string | null } = {}) {
  const now = opts.now ?? new Date();
  const settings = await getSettings();
  const today = jmDateString(now);
  const pastExpiryToday = now.getTime() >= creditExpiryInstant(today, settings.creditExpiryTime).getTime();
  const lastDate = pastExpiryToday || opts.force ? today : null;

  // Only accounts with a positive balance need an entry.
  const sums = await prisma.ledgerEntry.groupBy({
    by: ["accountId"],
    where: { account: { visitDate: lastDate ? { lte: dateToDb(lastDate) } : { lt: dateToDb(today) } } },
    _sum: { amount: true },
    having: { amount: { _sum: { gt: 0 } } },
  });
  const positive = sums.map((s) => s.accountId);

  let expiredAccounts = 0;
  let expiredCredits = 0;
  for (const accountId of positive) {
    const amount = await serializableTx(async (tx) => {
      await lockAccount(tx, accountId);
      const bal = await getBalance(accountId, tx);
      if (bal <= 0) return 0;
      // First expiry keeps the historical key; any later one (credits that arrived after it) gets a numbered key.
      const prior = await tx.ledgerEntry.count({ where: { accountId, type: "expiry" } });
      const dedupeKey = prior === 0 ? `expiry:${accountId}` : `expiry:${accountId}:${prior}`;
      // Reading the key first makes a concurrent run's insert surface as a serialization failure (retried) rather
      // than a unique violation.
      if (await tx.ledgerEntry.findUnique({ where: { dedupeKey } })) return 0;
      await appendLedger(tx, { accountId, type: "expiry", amount: -bal, note: `Unused credits expired at ${settings.creditExpiryTime}`, dedupeKey });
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
