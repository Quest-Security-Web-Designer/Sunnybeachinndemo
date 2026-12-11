import "server-only";
import type { PayMethod } from "@prisma/client";
import { prisma, serializableTx, type Tx } from "./db";
import { logActivity } from "./activity";
import { appendLedger, getBalance, lockAccount } from "./ledger";
import { isPositiveInt } from "./money";
import { canUseOutlet, isAdmin, type SessionUser } from "./roles";
import { resolveScan, SCAN_MESSAGES, type AccountSummary, type ScanResult } from "./scan";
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

export type SaleResult =
  | { ok: true; orderId: string; totalJmd: number; method: InPersonMethod; balanceAfter?: number; account?: AccountSummary }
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
}): Promise<SaleResult> {
  const { staff, outletId } = input;
  if (!canUseOutlet(staff, outletId)) throw new HttpError(403, "You can't sell at this outlet.");
  if (!IN_PERSON_METHODS.includes(input.method)) throw new HttpError(400, "Choose how it was paid.");
  const outlet = await prisma.outlet.findUnique({ where: { id: outletId } });
  if (!outlet || !outlet.active) throw new HttpError(404, "Outlet not found.");
  const { lines, total } = await priceItems(outletId, input.items);
  const providerRef = input.providerRef?.trim().slice(0, 64) || null;

  if (input.method !== "credits") {
    const method = input.method as PayMethod;
    const order = await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: { outletId, staffId: staff.id, totalJmd: total, method, items: { create: lines } },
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
    return { ok: true, orderId: order.id, totalJmd: total, method: input.method };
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
      data: { outletId, staffId: staff.id, accountId: a.id, totalJmd: total, method: "credits", items: { create: lines } },
    });
    const payment = await tx.payment.create({
      data: { kind: "order", method: "credits", provider: "ledger", status: "succeeded", amountJmd: total, orderId: order.id, outletId, staffId: staff.id, accountId: a.id },
    });
    await appendLedger(tx, { accountId: a.id, type: "charge", amount: -total, outletId, staffId: staff.id, orderId: order.id, paymentId: payment.id, note: lines.map((l) => `${l.qty}x ${l.name}`).join(", ") });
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
    return { ok: true as const, orderId: order.id, balanceAfter: balance - total };
  });
  if (!out.ok) {
    const message =
      out.result === "insufficient_funds"
        ? `Not enough credits: balance ${out.balance?.toLocaleString("en-JM")}, total ${total.toLocaleString("en-JM")}.`
        : SCAN_MESSAGES[out.result];
    return { ok: false, result: out.result, message, account: acct, totalJmd: total };
  }
  return { ok: true, orderId: out.orderId, totalJmd: total, method: "credits", balanceAfter: out.balanceAfter, account: { ...acct, balance: out.balanceAfter } };
}

export const TOP_UP_MAX = 200_000;

/** Add credits to a checked-in account, paid in person by card / Lynk / cash. */
export async function topUp(input: {
  staff: SessionUser;
  outletId: string;
  scan: string;
  amountJmd: number;
  method: Exclude<InPersonMethod, "credits">;
  providerRef?: string | null;
  deviceId?: string | null;
  ip?: string | null;
}): Promise<{ ok: true; balanceAfter: number; account: AccountSummary } | { ok: false; result: ScanResult | "invalid"; message: string; account?: AccountSummary }> {
  const { staff, outletId } = input;
  if (!canUseOutlet(staff, outletId)) throw new HttpError(403, "You can't top up at this outlet.");
  if (!["card", "lynk", "cash"].includes(input.method)) return { ok: false, result: "invalid", message: "Choose card, Lynk or cash." };
  if (!isPositiveInt(input.amountJmd, TOP_UP_MAX)) return { ok: false, result: "invalid", message: `Enter an amount between 1 and ${TOP_UP_MAX.toLocaleString("en-JM")}.` };
  const outlet = await prisma.outlet.findUnique({ where: { id: outletId } });
  if (!outlet || !outlet.active) throw new HttpError(404, "Outlet not found.");

  const r = await resolveScan(input.scan, { action: "top_up", staffId: staff.id, deviceId: input.deviceId, outletId, location: outlet.slug, ip: input.ip });
  if (!r.ok) return { ok: false, result: r.result, message: r.message, account: r.account };
  if (r.account.creditsExpired) return { ok: false, result: "credits_expired", message: "Credits have expired for today, so top-ups are closed. Take card, Lynk or cash for sales instead.", account: r.account };
  const settings = await getSettings();
  const method = input.method as PayMethod;
  const out = await serializableTx(async (tx) => {
    await lockAccount(tx, r.account.accountId);
    const a = await tx.account.findUniqueOrThrow({ where: { id: r.account.accountId } });
    const visit = dbToDate(a.visitDate);
    if (a.status !== "checked_in" || visit !== jmDateString()) return { ok: false as const, result: "not_checked_in" as const };
    if (await creditsClosed(tx, a, settings.creditExpiryTime)) return { ok: false as const, result: "credits_expired" as const };
    const payment = await tx.payment.create({
      data: {
        kind: "top_up",
        method,
        provider: IN_PERSON_PROVIDER[input.method],
        providerRef: input.providerRef?.trim().slice(0, 64) || null,
        status: "succeeded",
        amountJmd: input.amountJmd,
        accountId: a.id,
        outletId,
        staffId: staff.id,
      },
    });
    await appendLedger(tx, { accountId: a.id, type: "top_up", amount: input.amountJmd, outletId, staffId: staff.id, paymentId: payment.id, note: `Top-up by ${input.method}` });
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
    return { ok: true as const, balanceAfter: await getBalance(a.id, tx) };
  });
  if (!out.ok) return { ok: false, result: out.result, message: SCAN_MESSAGES[out.result], account: r.account };
  return { ok: true, balanceAfter: out.balanceAfter, account: { ...r.account, balance: out.balanceAfter } };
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
