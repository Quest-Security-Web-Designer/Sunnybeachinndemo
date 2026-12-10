import "server-only";
import type { LedgerType } from "@prisma/client";
import { prisma, type Tx } from "./db";

/**
 * APPEND-ONLY credit ledger. Balances are always derived (SUM of entries);
 * there is no balance column anywhere. A DB trigger rejects UPDATE/DELETE.
 */
export async function getBalance(accountId: string, tx: Tx | typeof prisma = prisma): Promise<number> {
  const r = await tx.ledgerEntry.aggregate({ where: { accountId }, _sum: { amount: true } });
  return r._sum.amount ?? 0;
}

export async function getBalances(accountIds: string[], tx: Tx | typeof prisma = prisma): Promise<Map<string, number>> {
  const map = new Map<string, number>(accountIds.map((id) => [id, 0]));
  if (accountIds.length === 0) return map;
  const rows = await tx.ledgerEntry.groupBy({ by: ["accountId"], where: { accountId: { in: accountIds } }, _sum: { amount: true } });
  for (const r of rows) map.set(r.accountId, r._sum.amount ?? 0);
  return map;
}

/** Row-lock the account so concurrent charges/top-ups on the same account serialize. Call inside a transaction. */
export async function lockAccount(tx: Tx, accountId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
}

const SIGN: Record<LedgerType, 1 | -1 | 0> = { purchase: 1, top_up: 1, charge: -1, expiry: -1, adjustment: 0 };

export type AppendInput = {
  accountId: string;
  type: LedgerType;
  /** Signed amount. purchase/top_up > 0, charge/expiry < 0, adjustment != 0 */
  amount: number;
  outletId?: string | null;
  staffId?: string | null;
  paymentId?: string | null;
  orderId?: string | null;
  note?: string | null;
  dedupeKey?: string | null;
};

export async function appendLedger(tx: Tx, e: AppendInput) {
  if (!Number.isInteger(e.amount) || e.amount === 0) throw new Error("Ledger amount must be a non-zero integer");
  const sign = SIGN[e.type];
  if (sign !== 0 && Math.sign(e.amount) !== sign) throw new Error(`Ledger ${e.type} has the wrong sign`);
  return tx.ledgerEntry.create({
    data: {
      accountId: e.accountId,
      type: e.type,
      amount: e.amount,
      outletId: e.outletId ?? null,
      staffId: e.staffId ?? null,
      paymentId: e.paymentId ?? null,
      orderId: e.orderId ?? null,
      note: e.note ?? null,
      dedupeKey: e.dedupeKey ?? null,
    },
  });
}
