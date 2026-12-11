import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "../db";
import { env } from "../env";
import type { ProviderStatus } from "./types";

/** The simulated providers keep their own state in SimTransaction, standing in for WiPay's / Lynk's servers. */
export function simRef(prefix: string): string {
  return prefix + randomBytes(8).toString("hex").toUpperCase();
}

export function simSign(parts: (string | number)[]): string {
  return createHmac("sha256", env.paymentSimSecret).update(parts.join("|")).digest("hex");
}

export function simVerify(parts: (string | number)[], sig: string | null | undefined): boolean {
  if (!sig) return false;
  const a = Buffer.from(simSign(parts));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function simToStatus(s: string): ProviderStatus {
  if (s === "approved") return "succeeded";
  if (s === "declined") return "failed";
  if (s === "refunded") return "refunded";
  return "pending";
}

export async function simStatus(provider: string, ref: string): Promise<ProviderStatus> {
  const t = await prisma.simTransaction.findUnique({ where: { ref } });
  if (!t || t.provider !== provider) return "failed";
  return simToStatus(t.status);
}

export async function simRefund(provider: string, ref: string, amountJmd: number) {
  const t = await prisma.simTransaction.findUnique({ where: { ref } });
  if (!t || t.provider !== provider) return { ok: false, message: "Not refundable" };
  if (amountJmd > t.amountJmd) return { ok: false, message: "Amount exceeds the original payment" };
  // Idempotent: a retried refund of an already-refunded transaction reports success.
  if (t.status === "refunded") return { ok: true };
  const upd = await prisma.simTransaction.updateMany({ where: { ref, status: "approved" }, data: { status: "refunded" } });
  if (upd.count) return { ok: true };
  const now = await prisma.simTransaction.findUnique({ where: { ref } });
  return now?.status === "refunded" ? { ok: true } : { ok: false, message: "Not refundable" };
}

export const PAYMENT_LINK_EXPIRED = "This payment link has expired. Please book again.";

/**
 * The simulated provider refuses to take money once our booking's hard payment deadline has passed
 * (hold + grace, see bookings.ts), like a real hosted payment link that times out.
 */
export async function simPaymentExpired(paymentId: string): Promise<boolean> {
  const p = await prisma.payment.findUnique({ where: { id: paymentId }, select: { booking: { select: { status: true, holdExpiresAt: true } } } });
  const b = p?.booking;
  if (!b || b.status !== "pending_payment") return false;
  return paymentDeadlinePassed(b.holdExpiresAt);
}

/** Grace after the capacity hold lapses during which a payment may still complete (re-checked against price and capacity). */
export const PAYMENT_GRACE_MINUTES = 15;

export function paymentDeadline(holdExpiresAt: Date | null): Date | null {
  return holdExpiresAt ? new Date(holdExpiresAt.getTime() + PAYMENT_GRACE_MINUTES * 60_000) : null;
}

export function paymentDeadlinePassed(holdExpiresAt: Date | null, now: Date = new Date()): boolean {
  const d = paymentDeadline(holdExpiresAt);
  return !!d && now.getTime() > d.getTime();
}
