import "server-only";
import { Prisma, type PayMethod } from "@prisma/client";
import { prisma, serializableTx, type Tx } from "./db";
import { logActivity } from "./activity";
import { appendLedger, getBalance, lockAccount } from "./ledger";
import { formatJmd, isPositiveInt } from "./money";
import { canUseOutlet, isAdmin, topUpRoleLimit, type SessionUser } from "./roles";
import { accountSummary, resolveScan, SCAN_MESSAGES, type AccountSummary, type ScanResult } from "./scan";
import { getSettings } from "./settings";
import { creditExpiryInstant, dbToDate, jmDateString } from "./time";
import { HttpError } from "./http-error";

/**
 * Credits for an account are closed (no spending, no top-ups, refunds forfeited) once its visit date has passed,
 * the expiry time has passed, or it already has an `expiry` ledger entry (e.g. the demo "run expiry now").
 */
async function creditsClosed(tx: Tx, a: { id: string; visitDate: Date }, creditExpiryTime: string): Promise<boolean> {
  const visit = dbToDate(a.visitDate);
  if (visit < jmDateString() || Date.now() >= creditExpiryInstant(visit, creditExpiryTime).getTime()) return true;
  return (await tx.ledgerEntry.count({ where: { accountId: a.id, type: "expiry" } })) > 0;
}

/** In-person methods. Card and Lynk come first in the UI; cash is allowed but discouraged. */
export const IN_PERSON_METHODS = ["credits", "card", "lynk", "cash"] as const;
export type InPersonMethod = (typeof IN_PERSON_METHODS)[number];

export const IN_PERSON_PROVIDER: Record<Exclude<InPersonMethod, "credits">, string> = {
  card: "ncb_terminal",
  lynk: "lynk_qr",
  cash: "cash",
};

export type SaleItemInput = { menuItemId: string; qty: number };

export type SaleLine = { name: string; qty: number; unitPriceJmd: number };

export type SaleResult =
  | {
      ok: true;
      orderId: string;
      totalJmd: number;
      method: InPersonMethod;
      balanceAfter?: number;
      account?: AccountSummary;
      lines: SaleLine[];
      ref: string | null;
      at: string;
      /** true when this is a retry of a sale that was already recorded (nothing new was written). */
      replayed?: boolean;
    }
  | { ok: false; result: ScanResult | "invalid"; message: string; account?: AccountSummary; totalJmd?: number };

async function priceItems(outletId: string, items: SaleItemInput[]) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) throw new HttpError(400, "Add at least one item.");
  for (const i of items) if (!isPositiveInt(i.qty, 99) || typeof i.menuItemId !== "string") throw new HttpError(400, "Invalid quantity.");
  const ids = [...new Set(items.map((i) => i.menuItemId))];
  // Prices always come from the DB, never from the client.
  const menu = await prisma.menuItem.findMany({ where: { id: { in: ids }, outletId, active: true } });
  if (menu.length !== ids.length) throw new HttpError(400, "An item is not on this outlet's menu any more. Refresh the menu.");
  const byId = new Map(menu.map((m) => [m.id, m]));
  const lines = items.map((i) => {
    const m = byId.get(i.menuItemId)!;
    return { menuItemId: m.id, name: m.name, unitPriceJmd: m.priceJmd, qty: i.qty };
  });
  const total = lines.reduce((s, l) => s + l.unitPriceJmd * l.qty, 0);
  return { lines, total };
}

/** A till idempotency key: crypto.randomUUID() from the charge sheet / top-up panel. */
export function isClientRequestId(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

function metaBalance(meta: Prisma.JsonValue | null | undefined): number | undefined {
  const v = meta && typeof meta === "object" && !Array.isArray(meta) ? (meta as Record<string, unknown>).balanceAfter : undefined;
  return typeof v === "number" ? v : undefined;
}

/**
 * The receipt of a sale already recorded under this clientRequestId (a till retry after a dropped
 * connection), or null. Writes nothing. Another staff member's key is refused.
 */
export async function findSaleReceipt(staff: SessionUser, clientRequestId: string): Promise<Extract<SaleResult, { ok: true }> | null> {
  const order = await prisma.order.findUnique({ where: { clientRequestId }, include: { items: true, payments: true } });
  if (!order) return null;
  if (order.staffId !== staff.id) throw new HttpError(409, "This sale was recorded by another staff member. Start a new order.");
  const payment = order.payments[0];
  const balanceAfter = order.method === "credits" ? metaBalance(payment?.meta) : undefined;
  let account: AccountSummary | undefined;
  if (order.accountId) {
    const a = await accountSummary(order.accountId);
    account = { ...a, balance: balanceAfter ?? a.balance };
  }
  return {
    ok: true,
    orderId: order.id,
    totalJmd: order.totalJmd,
    method: order.method as InPersonMethod,
    balanceAfter,
    account,
    lines: order.items.map((i) => ({ name: i.name, qty: i.qty, unitPriceJmd: i.unitPriceJmd })),
    ref: order.method === "credits" ? null : (payment?.providerRef ?? null),
    at: order.createdAt.toISOString(),
    replayed: true,
  };
}

/**
 * Record a sale at an outlet POS.
 *  - credits: the scanned QR/wristband must be checked in, on its visit date, before the credit expiry time,
 *    and have enough balance. Balance check + charge happen under a row lock in a serializable transaction.
 *  - card / lynk / cash: recorded as a succeeded in-person payment so every sale is tracked.
 */
export async function recordSale(input: {
  staff: SessionUser;
  outletId: string;
  items: SaleItemInput[];
  method: InPersonMethod;
  scan?: string | null;
  providerRef?: string | null;
  deviceId?: string | null;
  ip?: string | null;
  /** Idempotency key: a retry with the same id returns the original receipt and writes nothing. */
  clientRequestId?: string | null;
}): Promise<SaleResult> {
  const { staff, outletId } = input;
  if (!canUseOutlet(staff, outletId)) throw new HttpError(403, "You can't sell at this outlet.");
  if (!IN_PERSON_METHODS.includes(input.method)) throw new HttpError(400, "Choose how it was paid.");
  const crid = isClientRequestId(input.clientRequestId) ? input.clientRequestId : null;
  if (crid) {
    const prior = await findSaleReceipt(staff, crid);
    if (prior) return prior;
  }
  try {
    return await recordSaleOnce(input, crid);
  } catch (e) {
    // Two copies of the same request raced: the loser returns the winner's receipt.
    if (crid && isUniqueViolation(e)) {
      const prior = await findSaleReceipt(staff, crid);
      if (prior) return prior;
    }
    throw e;
  }
}

async function recordSaleOnce(
  input: Parameters<typeof recordSale>[0],
  crid: string | null,
): Promise<SaleResult> {
  const { staff, outletId } = input;
  const outlet = await prisma.outlet.findUnique({ where: { id: outletId } });
  if (!outlet || !outlet.active) throw new HttpError(404, "Outlet not found.");
  const { lines, total } = await priceItems(outletId, input.items);
  const providerRef = input.providerRef?.trim().slice(0, 64) || null;
  const receiptLines = lines.map((l) => ({ name: l.name, qty: l.qty, unitPriceJmd: l.unitPriceJmd }));

  if (input.method !== "credits") {
    const method = input.method as PayMethod;
    const order = await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: { outletId, staffId: staff.id, totalJmd: total, method, clientRequestId: crid, items: { create: lines } },
      });
      const payment = await tx.payment.create({
        data: {
          kind: "order",
          method,
          provider: IN_PERSON_PROVIDER[input.method as Exclude<InPersonMethod, "credits">],
          providerRef,
          status: "succeeded",
          amountJmd: total,
          orderId: order.id,
          outletId,
          staffId: staff.id,
        },
      });
      await logActivity(tx, {
        action: "sale",
        staffId: staff.id,
        outletId,
        amountJmd: total,
        method,
        deviceId: input.deviceId,
        details: { orderId: order.id, paymentId: payment.id, items: lines.map((l) => `${l.qty}x ${l.name}`) },
      });
      return order;
    });
    return { ok: true, orderId: order.id, totalJmd: total, method: input.method, lines: receiptLines, ref: providerRef, at: order.createdAt.toISOString() };
  }

  // --- credits
  if (!input.scan) return { ok: false, result: "invalid", message: "Scan the guest's QR code or wristband.", totalJmd: total };
  const r = await resolveScan(input.scan, { action: "charge", staffId: staff.id, deviceId: input.deviceId, outletId, location: outlet.slug, ip: input.ip });
  if (!r.ok) return { ok: false, result: r.result, message: r.message, account: r.account, totalJmd: total };
  const acct = r.account;
  if (acct.creditsExpired) return { ok: false, result: "credits_expired", message: SCAN_MESSAGES.credits_expired, account: acct, totalJmd: total };

  const settings = await getSettings();
  const out = await serializableTx(async (tx) => {
    await lockAccount(tx, acct.accountId);
    // A concurrent copy of this request got the lock first: don't re-check the balance, replay its receipt.
    if (crid && (await tx.order.findUnique({ where: { clientRequestId: crid }, select: { id: true } }))) return { ok: false as const, result: "replay" as const };
    const a = await tx.account.findUniqueOrThrow({ where: { id: acct.accountId } });
    // Re-check everything inside the transaction.
    const visit = dbToDate(a.visitDate);
    if (a.status !== "checked_in" || visit !== jmDateString()) return { ok: false as const, result: "not_checked_in" as const };
    if (await creditsClosed(tx, a, settings.creditExpiryTime)) return { ok: false as const, result: "credits_expired" as const };
    if (acct.wristbandId) {
      const w = await tx.wristband.findUnique({ where: { id: acct.wristbandId } });
      if (!w || !w.active || w.accountId !== a.id) return { ok: false as const, result: "deactivated" as const };
    }
    const balance = await getBalance(a.id, tx);
    if (balance < total) return { ok: false as const, result: "insufficient_funds" as const, balance };
    const order = await tx.order.create({
      data: { outletId, staffId: staff.id, accountId: a.id, totalJmd: total, method: "credits", clientRequestId: crid, items: { create: lines } },
    });
    const payment = await tx.payment.create({
      data: { kind: "order", method: "credits", provider: "ledger", status: "succeeded", amountJmd: total, orderId: order.id, outletId, staffId: staff.id, accountId: a.id, meta: { balanceAfter: balance - total } },
    });
    await appendLedger(tx, {
      accountId: a.id,
      type: "charge",
      amount: -total,
      outletId,
      staffId: staff.id,
      orderId: order.id,
      paymentId: payment.id,
      note: lines.map((l) => `${l.qty}x ${l.name}`).join(", "),
      dedupeKey: crid ? `sale:${crid}` : null,
    });
    await logActivity(tx, {
      action: "charge",
      staffId: staff.id,
      outletId,
      accountId: a.id,
      bookingId: a.bookingId,
      amountJmd: total,
      method: "credits",
      deviceId: input.deviceId,
      details: { orderId: order.id, via: acct.via, wristbandId: acct.wristbandId, items: lines.map((l) => `${l.qty}x ${l.name}`) },
    });
    return { ok: true as const, orderId: order.id, balanceAfter: balance - total, at: order.createdAt.toISOString() };
  });
  if (!out.ok && out.result === "replay") {
    const prior = await findSaleReceipt(staff, crid!);
    if (prior) return prior;
    throw new Error("Sale replay lost");
  }
  if (!out.ok) {
    const message =
      out.result === "insufficient_funds"
        ? `Not enough credits: balance ${out.balance?.toLocaleString("en-JM")}, total ${total.toLocaleString("en-JM")}.`
        : SCAN_MESSAGES[out.result];
    return { ok: false, result: out.result, message, account: acct, totalJmd: total };
  }
  return { ok: true, orderId: out.orderId, totalJmd: total, method: "credits", balanceAfter: out.balanceAfter, account: { ...acct, balance: out.balanceAfter }, lines: receiptLines, ref: null, at: out.at };
}

export const TOP_UP_MAX = 200_000;

export type TopUpResult =
  | { ok: true; balanceAfter: number; account: AccountSummary; amountJmd: number; method: Exclude<InPersonMethod, "credits">; ref: string | null; at: string; replayed?: boolean }
  | { ok: false; result: ScanResult | "invalid" | "manager_needed"; message: string; account?: AccountSummary };

type TopUpInput = {
  staff: SessionUser;
  outletId: string;
  scan: string;
  amountJmd: number;
  method: Exclude<InPersonMethod, "credits">;
  providerRef?: string | null;
  deviceId?: string | null;
  ip?: string | null;
  /** Idempotency key: a retry with the same id returns the original receipt and credits nothing. */
  clientRequestId?: string | null;
};

/** The receipt of a top-up already recorded under this clientRequestId, or null. Writes nothing. */
export async function findTopUpReceipt(staff: SessionUser, clientRequestId: string): Promise<Extract<TopUpResult, { ok: true }> | null> {
  const p = await prisma.payment.findUnique({ where: { clientRequestId } });
  if (!p) return null;
  if (p.kind !== "top_up" || !p.accountId || p.staffId !== staff.id) throw new HttpError(409, "This top-up was recorded by another staff member. Start a new top-up.");
  const a = await accountSummary(p.accountId);
  const balanceAfter = metaBalance(p.meta) ?? a.balance;
  return {
    ok: true,
    balanceAfter,
    account: { ...a, balance: balanceAfter },
    amountJmd: p.amountJmd,
    method: p.method as Exclude<InPersonMethod, "credits">,
    ref: p.providerRef,
    at: p.createdAt.toISOString(),
    replayed: true,
  };
}

/** Add credits to a checked-in account, paid in person by card / Lynk / cash. */
export async function topUp(input: TopUpInput): Promise<TopUpResult> {
  const crid = isClientRequestId(input.clientRequestId) ? input.clientRequestId : null;
  if (crid) {
    const prior = await findTopUpReceipt(input.staff, crid);
    if (prior) return prior;
  }
  try {
    return await topUpOnce(input, crid);
  } catch (e) {
    if (crid && isUniqueViolation(e)) {
      const prior = await findTopUpReceipt(input.staff, crid);
      if (prior) return prior;
    }
    throw e;
  }
}

async function topUpOnce(input: TopUpInput, crid: string | null): Promise<TopUpResult> {
  const { staff, outletId } = input;
  if (!canUseOutlet(staff, outletId)) throw new HttpError(403, "You can't top up at this outlet.");
  if (!["card", "lynk", "cash"].includes(input.method)) return { ok: false, result: "invalid", message: "Choose card, Lynk or cash." };
  if (!isPositiveInt(input.amountJmd, TOP_UP_MAX)) return { ok: false, result: "invalid", message: `Enter an amount between 1 and ${TOP_UP_MAX.toLocaleString("en-JM")}.` };
  const roleLimit = topUpRoleLimit(staff);
  if (roleLimit !== null && input.amountJmd > roleLimit) {
    return { ok: false, result: "manager_needed", message: `Top-ups over ${formatJmd(roleLimit)} need a manager. Call the outlet manager to record this one.` };
  }
  const outlet = await prisma.outlet.findUnique({ where: { id: outletId } });
  if (!outlet || !outlet.active) throw new HttpError(404, "Outlet not found.");

  const r = await resolveScan(input.scan, { action: "top_up", staffId: staff.id, deviceId: input.deviceId, outletId, location: outlet.slug, ip: input.ip });
  if (!r.ok) return { ok: false, result: r.result, message: r.message, account: r.account };
  if (r.account.creditsExpired) return { ok: false, result: "credits_expired", message: "Credits have expired for today, so top-ups are closed. Take card, Lynk or cash for sales instead.", account: r.account };
  const settings = await getSettings();
  const method = input.method as PayMethod;
  const providerRef = input.providerRef?.trim().slice(0, 64) || null;
  const out = await serializableTx(async (tx) => {
    await lockAccount(tx, r.account.accountId);
    if (crid && (await tx.payment.findUnique({ where: { clientRequestId: crid }, select: { id: true } }))) return { ok: false as const, result: "replay" as const };
    const a = await tx.account.findUniqueOrThrow({ where: { id: r.account.accountId } });
    const visit = dbToDate(a.visitDate);
    if (a.status !== "checked_in" || visit !== jmDateString()) return { ok: false as const, result: "not_checked_in" as const };
    if (await creditsClosed(tx, a, settings.creditExpiryTime)) return { ok: false as const, result: "credits_expired" as const };
    const balanceAfter = (await getBalance(a.id, tx)) + input.amountJmd;
    const payment = await tx.payment.create({
      data: {
        kind: "top_up",
        method,
        provider: IN_PERSON_PROVIDER[input.method],
        providerRef,
        status: "succeeded",
        amountJmd: input.amountJmd,
        accountId: a.id,
        outletId,
        staffId: staff.id,
        clientRequestId: crid,
        meta: { balanceAfter },
      },
    });
    await appendLedger(tx, {
      accountId: a.id,
      type: "top_up",
      amount: input.amountJmd,
      outletId,
      staffId: staff.id,
      paymentId: payment.id,
      note: `Top-up by ${input.method}`,
      dedupeKey: crid ? `topup:${crid}` : null,
    });
    await logActivity(tx, {
      action: "top_up",
      staffId: staff.id,
      outletId,
      accountId: a.id,
      bookingId: a.bookingId,
      amountJmd: input.amountJmd,
      method,
      deviceId: input.deviceId,
      details: { paymentId: payment.id, via: r.account.via },
    });
    return { ok: true as const, balanceAfter: await getBalance(a.id, tx), at: payment.createdAt.toISOString() };
  });
  if (!out.ok && out.result === "replay") {
    const prior = await findTopUpReceipt(staff, crid!);
    if (prior) return prior;
    throw new Error("Top-up replay lost");
  }
  if (!out.ok) return { ok: false, result: out.result, message: SCAN_MESSAGES[out.result], account: r.account };
  return { ok: true, balanceAfter: out.balanceAfter, account: { ...r.account, balance: out.balanceAfter }, amountJmd: input.amountJmd, method: input.method, ref: providerRef, at: out.at };
}

/** Admin credit adjustment (+/-) with a reason. Cannot take the balance below zero. */
export async function adjustCredits(input: { staff: SessionUser; accountId: string; amountJmd: number; reason: string }) {
  if (!isAdmin(input.staff)) throw new HttpError(403, "Only admins can adjust credits.");
  if (!Number.isInteger(input.amountJmd) || input.amountJmd === 0 || Math.abs(input.amountJmd) > TOP_UP_MAX) throw new HttpError(400, "Enter a non-zero whole amount.");
  const reason = input.reason?.trim();
  if (!reason || reason.length < 3) throw new HttpError(400, "A reason is required.");
  return serializableTx(async (tx) => {
    await lockAccount(tx, input.accountId);
    const balance = await getBalance(input.accountId, tx);
    if (balance + input.amountJmd < 0) throw new HttpError(400, `That would take the balance below zero (balance ${balance}).`);
    const a = await tx.account.findUniqueOrThrow({ where: { id: input.accountId } });
    // Credits added after expiry could never be spent or expired again: refuse instead.
    if (input.amountJmd > 0 && (await creditsClosed(tx, a, (await getSettings()).creditExpiryTime))) {
      throw new HttpError(400, "Credits for this visit have expired, so credits can't be added. Refund by card, Lynk or cash instead.");
    }
    await appendLedger(tx, { accountId: a.id, type: "adjustment", amount: input.amountJmd, staffId: input.staff.id, note: reason.slice(0, 200) });
    await logActivity(tx, { action: "adjustment", staffId: input.staff.id, accountId: a.id, bookingId: a.bookingId, amountJmd: input.amountJmd, details: { reason } });
    return { balanceAfter: balance + input.amountJmd };
  });
}

/**
 * Refund a POS order (admin). Credits orders: credits go back to the account via an adjustment entry
 * (the original charge is never edited). Card/Lynk/cash: marked refunded; staff return the money in person.
 */
export async function refundOrder(input: { staff: SessionUser; orderId: string; reason: string }) {
  if (!isAdmin(input.staff)) throw new HttpError(403, "Only admins can refund.");
  const reason = input.reason?.trim();
  if (!reason || reason.length < 3) throw new HttpError(400, "A reason is required.");
  return serializableTx(async (tx) => {
    const order = await tx.order.findUniqueOrThrow({ where: { id: input.orderId } });
    if (order.status === "refunded") throw new HttpError(400, "Already refunded.");
    await tx.order.update({ where: { id: order.id }, data: { status: "refunded" } });
    await tx.payment.updateMany({ where: { orderId: order.id, status: "succeeded" }, data: { status: "refunded" } });
    if (order.method === "credits" && order.accountId) {
      await lockAccount(tx, order.accountId);
      await appendLedger(tx, { accountId: order.accountId, type: "adjustment", amount: order.totalJmd, outletId: order.outletId, staffId: input.staff.id, orderId: order.id, note: `Refund: ${reason}`.slice(0, 200), dedupeKey: `refund:${order.id}` });
      // Past expiry the refunded credits can't be spent: forfeit them straight away (spec: leftovers are forfeited).
      const acct = await tx.account.findUniqueOrThrow({ where: { id: order.accountId } });
      if (await creditsClosed(tx, acct, (await getSettings()).creditExpiryTime)) {
        await appendLedger(tx, { accountId: acct.id, type: "expiry", amount: -order.totalJmd, orderId: order.id, staffId: input.staff.id, note: "Refunded credits forfeited (credits had expired)", dedupeKey: `expiry:refund:${order.id}` });
      }
    }
    await logActivity(tx, { action: "refund", staffId: input.staff.id, outletId: order.outletId, accountId: order.accountId, amountJmd: order.totalJmd, method: order.method, details: { orderId: order.id, reason } });
    return { ok: true as const };
  });
}
