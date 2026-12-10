import "server-only";
import type { PayMethod, Prisma } from "@prisma/client";
import type { Tx } from "./db";

export type ActivityInput = {
  action: string;
  staffId?: string | null;
  outletId?: string | null;
  accountId?: string | null;
  bookingId?: string | null;
  amountJmd?: number | null;
  method?: PayMethod | null;
  deviceId?: string | null;
  details?: Prisma.InputJsonValue;
  idempotencyKey?: string | null;
};

export async function logActivity(tx: Tx, a: ActivityInput) {
  return tx.activityLog.create({
    data: {
      action: a.action,
      staffId: a.staffId ?? null,
      outletId: a.outletId ?? null,
      accountId: a.accountId ?? null,
      bookingId: a.bookingId ?? null,
      amountJmd: a.amountJmd ?? null,
      method: a.method ?? null,
      deviceId: a.deviceId ?? null,
      details: a.details,
      idempotencyKey: a.idempotencyKey ?? null,
    },
  });
}
