import "server-only";
import type { BookingSource, PassType } from "@prisma/client";
import { prisma, serializableTx, type Tx } from "./db";
import { logActivity } from "./activity";
import { assertCapacity, CapacityError, lockDate } from "./capacity";
import { env } from "./env";
import { appendLedger } from "./ledger";
import { BEACH_MAX_PER_BOOKING, MANUAL_MAX_PER_BOOKING, PASS_NAMES, quotePass } from "./passes";
import { getProvider } from "./payments/registry";
import type { SessionUser } from "./roles";
import { getSettings } from "./settings";
import { addDays, creditExpiryInstant, dateToDb, isDateString, jmDateString } from "./time";
import { newAccountToken, newBookingRef, newViewKey } from "./tokens";
import { sendBookingConfirmation } from "./email";

export { CapacityError };

export class BookingInputError extends Error {}

export type CheckoutInput = {
  passType: PassType;
  visitDate: string;
  headcount?: number;
  adults?: number;
  children?: number;
  name: string;
  email: string;
  phone: string;
  provider: string;
};

function cleanContact(i: { name: string; email: string; phone: string }) {
  const name = (i.name ?? "").trim().replace(/\s+/g, " ");
  const email = (i.email ?? "").trim().toLowerCase();
  const phone = (i.phone ?? "").trim();
  if (name.length < 2 || name.length > 80) throw new BookingInputError("Enter your full name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) throw new BookingInputError("Enter a valid email address.");
  if (phone.replace(/\D/g, "").length < 7 || phone.length > 30) throw new BookingInputError("Enter a phone number (WhatsApp is best).");
  return { name, email, phone };
}

async function uniqueRef(tx: Tx): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const ref = newBookingRef();
    if (!(await tx.booking.findUnique({ where: { ref } }))) return ref;
  }
  throw new Error("Could not allocate a booking reference");
}

/** Booking window: today .. today + bookingWindowDays. */
export function validateVisitDate(visitDate: string, windowDays: number, credits?: { creditsJmd: number; creditExpiryTime: string }) {
  if (!isDateString(visitDate)) throw new BookingInputError("Pick a date.");
  const today = jmDateString();
  if (visitDate < today) throw new BookingInputError("That date has passed.");
  if (visitDate > addDays(today, windowDays)) throw new BookingInputError(`Bookings open up to ${windowDays} days ahead.`);
  if (credits) assertCreditsNotExpired(visitDate, credits.creditsJmd, credits.creditExpiryTime);
}

/** Today's credits are dead after the expiry time: don't sell a credit-bearing pass for today after it. */
export function todayCreditsExpired(creditExpiryTime: string, now: Date = new Date()): boolean {
  return now.getTime() >= creditExpiryInstant(jmDateString(now), creditExpiryTime).getTime();
}

function assertCreditsNotExpired(visitDate: string, creditsJmd: number, creditExpiryTime: string) {
  if (creditsJmd > 0 && visitDate === jmDateString() && todayCreditsExpired(creditExpiryTime)) {
    throw new BookingInputError(`Credits for today expired at ${creditExpiryTime}. Pick another date, or choose Beach Entry.`);
  }
}

/**
 * Step 1 of online checkout: validate, hold capacity (serializable + per-date lock), create a
 * pending booking + payment, and ask the provider for a hosted payment page.
 */
export async function startCheckout(input: CheckoutInput): Promise<{ bookingRef: string; viewKey: string; redirectUrl: string }> {
  const settings = await getSettings();
  const provider = getProvider(input.provider);
  if (!provider || !settings.enabledProviders.includes(provider.id)) throw new BookingInputError("That payment method isn't available right now.");
  const q = quotePass(settings, input);
  if (!q.ok) throw new BookingInputError(q.error);
  validateVisitDate(input.visitDate, settings.bookingWindowDays, { creditsJmd: q.quote.creditsJmd, creditExpiryTime: settings.creditExpiryTime });
  const contact = cleanContact(input);
  const quote = q.quote;
  const phoneDigits = contact.phone.replace(/\D/g, "");

  const { booking, payment } = await serializableTx(async (tx) => {
    await lockDate(tx, input.visitDate);
    // Unpaid holds block capacity: cap the heads one contact (email or phone) can hold unpaid on a date.
    const held = await tx.booking.findMany({
      where: { visitDate: dateToDb(input.visitDate), status: "pending_payment", holdExpiresAt: { gt: new Date() } },
      select: { email: true, phone: true, headcount: true },
    });
    const mine = held.filter((h) => h.email === contact.email || (phoneDigits.length >= 7 && h.phone.replace(/\D/g, "") === phoneDigits)).reduce((n, h) => n + h.headcount, 0);
    if (mine + quote.headcount > BEACH_MAX_PER_BOOKING) {
      throw new BookingInputError("You already have a booking awaiting payment for that date. Finish paying for it, or wait a few minutes for it to lapse.");
    }
    await assertCapacity(tx, input.visitDate, quote.headcount, settings.dailyCapacity);
    const booking = await tx.booking.create({
      data: {
        ref: await uniqueRef(tx),
        viewKey: newViewKey(),
        passType: quote.passType,
        visitDate: dateToDb(input.visitDate),
        headcount: quote.headcount,
        adults: quote.adults,
        children: quote.children,
        customerName: contact.name,
        email: contact.email,
        phone: contact.phone,
        amountJmd: quote.amountJmd,
        creditsJmd: quote.creditsJmd,
        status: "pending_payment",
        source: "online",
        holdExpiresAt: new Date(Date.now() + settings.holdMinutes * 60_000),
      },
    });
    const payment = await tx.payment.create({
      data: { kind: "booking", method: provider.id === "wipay" ? "wipay" : "lynk", provider: provider.id, status: "pending", amountJmd: quote.amountJmd, bookingId: booking.id },
    });
    return { booking, payment };
  });

  const created = await provider.createPayment({
    paymentId: payment.id,
    amountJmd: quote.amountJmd,
    currency: "JMD",
    description: `${PASS_NAMES[quote.passType]} · ${input.visitDate} · ${quote.headcount} ${quote.headcount === 1 ? "person" : "people"}`,
    customer: contact,
    returnUrl: `${env.appUrl}/booking/${booking.ref}?k=${booking.viewKey}`,
  });
  await prisma.payment.update({ where: { id: payment.id }, data: { providerRef: created.providerRef } });
  return { bookingRef: booking.ref, viewKey: booking.viewKey, redirectUrl: created.redirectUrl };
}

/**
 * Apply a provider's verdict to our Payment. Idempotent: callbacks, webhooks and status polls may
 * all report the same result. On success: confirm booking, create the account (one QR, one balance),
 * load credits via a `purchase` ledger entry, then email the confirmation.
 */
export async function applyPaymentResult(paymentId: string, status: "pending" | "succeeded" | "failed" | "refunded"): Promise<{ bookingRef: string; viewKey: string; bookingStatus: string } | null> {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId }, include: { booking: true } });
  if (!payment || payment.kind !== "booking" || !payment.booking) return null;
  const b = payment.booking;
  const ret = (s: string) => ({ bookingRef: b.ref, viewKey: b.viewKey, bookingStatus: s });
  if (status === "pending") return ret(b.status);

  if (status === "failed") {
    await prisma.$transaction(async (tx) => {
      const upd = await tx.payment.updateMany({ where: { id: paymentId, status: "pending" }, data: { status: "failed" } });
      if (upd.count) await tx.booking.updateMany({ where: { id: b.id, status: "pending_payment" }, data: { status: "payment_failed", holdExpiresAt: null } });
    });
    const fresh = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
    return ret(fresh.status);
  }

  if (status === "refunded") {
    // The provider says the money went back (e.g. our refund went through but we crashed before recording it).
    await prisma.$transaction(async (tx) => {
      const upd = await tx.payment.updateMany({ where: { id: paymentId, status: { in: ["pending", "failed"] } }, data: { status: "refunded" } });
      if (upd.count) await tx.booking.updateMany({ where: { id: b.id, status: { in: ["pending_payment", "payment_failed"] } }, data: { status: "cancelled", holdExpiresAt: null } });
    });
    const fresh = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
    return ret(fresh.status);
  }

  if (status !== "succeeded") return ret(b.status);

  const settings = await getSettings();
  const visit = b.visitDate.toISOString().slice(0, 10);
  let outcome: "noop" | "confirmed" | LateRefund;
  try {
    outcome = await serializableTx(async (tx) => {
      const upd = await tx.payment.updateMany({ where: { id: paymentId, status: { in: ["pending", "failed"] } }, data: { status: "succeeded" } });
      if (upd.count === 0) return "noop" as const; // already applied
      const booking = await tx.booking.findUniqueOrThrow({ where: { id: b.id } });
      // Throwing LateRefund rolls the transaction back, so the payment stays pending/failed and a retried
      // callback/poll reaches this branch again until the refund has been recorded.
      if (booking.status === "cancelled") throw new LateRefund("cancelled", "The booking was cancelled before the payment completed");
      if (visit < jmDateString()) throw new LateRefund("past_date", "The payment completed after the visit date");
      // If the hold lapsed (or the booking was marked failed) before the money arrived, re-check capacity.
      const holdLapsed = booking.status !== "pending_payment" || !booking.holdExpiresAt || booking.holdExpiresAt.getTime() < Date.now();
      if (holdLapsed) {
        await lockDate(tx, visit);
        try {
          await assertCapacity(tx, visit, booking.headcount, settings.dailyCapacity);
        } catch (e) {
          if (e instanceof CapacityError) throw new LateRefund("sold_out", "The date sold out before the payment completed");
          throw e;
        }
      }
      await tx.booking.update({ where: { id: booking.id }, data: { status: "confirmed", paidAt: new Date(), holdExpiresAt: null } });
      await createAccountForBooking(tx, booking.id);
      await logActivity(tx, { action: "booking_paid", bookingId: booking.id, amountJmd: booking.amountJmd, method: payment.method, details: { provider: payment.provider, providerRef: payment.providerRef } });
      return "confirmed" as const;
    });
  } catch (e) {
    if (!(e instanceof LateRefund)) throw e;
    outcome = e;
  }

  if (outcome instanceof LateRefund) {
    await settleLateRefund(payment, b.id, outcome);
    const fresh = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
    return ret(fresh.status);
  }
  if (outcome === "confirmed") {
    try {
      await sendBookingConfirmation(b.id);
    } catch (e) {
      console.error("Confirmation email failed", e);
    }
  }
  const fresh = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
  return ret(fresh.status);
}

/** Money arrived for a booking we can't honour (sold out, cancelled, or after the visit date). */
class LateRefund extends Error {
  constructor(public kind: "sold_out" | "cancelled" | "past_date", public reason: string) {
    super(reason);
  }
}

const LATE_REFUND_NOTE: Record<LateRefund["kind"], string> = {
  sold_out: "the date sold out while payment was pending",
  cancelled: "the booking had been cancelled before payment completed",
  past_date: "payment completed after the visit date",
};

/**
 * Refund through the provider and record it. The payment is only marked `refunded` when the provider
 * confirms; otherwise it stays `succeeded` (money held) with meta.needsManualRefund and the booking is
 * cancelled, and a `refund_failed` activity entry flags it for staff.
 */
async function settleLateRefund(payment: { id: string; provider: string; providerRef: string | null; amountJmd: number }, bookingId: string, lr: LateRefund) {
  const provider = getProvider(payment.provider);
  let r: { ok: boolean; message?: string };
  try {
    r = provider && payment.providerRef ? await provider.refund(payment.providerRef, payment.amountJmd) : { ok: false, message: "No provider reference" };
  } catch (e) {
    r = { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  // Keep an admin's cancellation note; otherwise explain the auto-cancel.
  const note = (existing: string | null, text: string) => (lr.kind === "cancelled" ? existing : [existing, text].filter(Boolean).join("\n").slice(0, 1000));
  await prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
    if (r.ok) {
      const upd = await tx.payment.updateMany({ where: { id: payment.id, status: { in: ["pending", "failed"] } }, data: { status: "refunded", meta: { reason: lr.reason } } });
      if (!upd.count) return;
      await tx.booking.update({ where: { id: bookingId }, data: { status: "cancelled", holdExpiresAt: null, notes: note(booking.notes, `Auto-refunded: ${LATE_REFUND_NOTE[lr.kind]}.`) } });
      await logActivity(tx, { action: "booking_refund", bookingId, amountJmd: payment.amountJmd, details: { reason: lr.reason, providerRef: payment.providerRef } });
    } else {
      const upd = await tx.payment.updateMany({
        where: { id: payment.id, status: { in: ["pending", "failed"] } },
        data: { status: "succeeded", meta: { needsManualRefund: true, reason: lr.reason, refundError: r.message ?? null } },
      });
      if (!upd.count) return;
      await tx.booking.update({ where: { id: bookingId }, data: { status: "cancelled", holdExpiresAt: null, notes: note(booking.notes, `Payment received but ${LATE_REFUND_NOTE[lr.kind]}; automatic refund FAILED - refund manually.`) } });
      await logActivity(tx, { action: "refund_failed", bookingId, amountJmd: payment.amountJmd, details: { reason: lr.reason, providerRef: payment.providerRef, error: r.message ?? null } });
    }
  });
}

/** Creates the guest account (QR token) and loads the pass credits. Idempotent per booking. */
export async function createAccountForBooking(tx: Tx, bookingId: string, staffId?: string | null) {
  const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { account: true } });
  if (booking.account) return booking.account;
  const { token, tokenHash } = newAccountToken();
  const account = await tx.account.create({ data: { bookingId, token, tokenHash, visitDate: booking.visitDate, status: "pending" } });
  if (booking.creditsJmd > 0) {
    await appendLedger(tx, { accountId: account.id, type: "purchase", amount: booking.creditsJmd, staffId: staffId ?? null, note: `${PASS_NAMES[booking.passType]} credits`, dedupeKey: `purchase:${bookingId}` });
  }
  return account;
}

/**
 * Admin manual booking for guest lists received by WhatsApp/email. Marked "comp" or "paid_offline".
 * Counts toward the daily cap (same serializable capacity check). Admins may override the cap explicitly.
 */
export async function createManualBooking(input: {
  staff: SessionUser;
  passType: PassType;
  visitDate: string;
  headcount?: number;
  adults?: number;
  children?: number;
  name: string;
  email: string;
  phone: string;
  source: Extract<BookingSource, "comp" | "paid_offline">;
  amountJmd?: number;
  notes?: string;
  sendEmail?: boolean;
}) {
  if (input.source !== "comp" && input.source !== "paid_offline") throw new BookingInputError("Choose comp or paid offline.");
  const settings = await getSettings();
  const q = quotePass(settings, input, { maxBeach: MANUAL_MAX_PER_BOOKING });
  if (!q.ok) throw new BookingInputError(q.error);
  if (!isDateString(input.visitDate) || input.visitDate < jmDateString()) throw new BookingInputError("Pick today or a future date.");
  assertCreditsNotExpired(input.visitDate, q.quote.creditsJmd, settings.creditExpiryTime);
  const contact = cleanContact({ name: input.name, email: input.email || "guest@noemail.local", phone: input.phone || "0000000" });
  const amount = input.source === "comp" ? 0 : Number.isInteger(input.amountJmd) && input.amountJmd! >= 0 ? input.amountJmd! : q.quote.amountJmd;

  const booking = await serializableTx(async (tx) => {
    await lockDate(tx, input.visitDate);
    await assertCapacity(tx, input.visitDate, q.quote.headcount, settings.dailyCapacity);
    const booking = await tx.booking.create({
      data: {
        ref: await uniqueRef(tx),
        viewKey: newViewKey(),
        passType: q.quote.passType,
        visitDate: dateToDb(input.visitDate),
        headcount: q.quote.headcount,
        adults: q.quote.adults,
        children: q.quote.children,
        customerName: contact.name,
        email: contact.email,
        phone: contact.phone,
        amountJmd: amount,
        creditsJmd: q.quote.creditsJmd,
        status: "confirmed",
        source: input.source,
        paidAt: new Date(),
        notes: input.notes?.slice(0, 500) || null,
        createdById: input.staff.id,
      },
    });
    await tx.payment.create({
      data: {
        kind: "booking",
        method: input.source === "comp" ? "comp" : "offline",
        provider: input.source === "comp" ? "comp" : "offline",
        status: "succeeded",
        amountJmd: amount,
        bookingId: booking.id,
        staffId: input.staff.id,
      },
    });
    await createAccountForBooking(tx, booking.id, input.staff.id);
    await logActivity(tx, { action: "booking_create", staffId: input.staff.id, bookingId: booking.id, amountJmd: amount, method: input.source === "comp" ? "comp" : "offline", details: { source: input.source, headcount: booking.headcount, visitDate: input.visitDate } });
    return booking;
  });
  if (input.sendEmail && !contact.email.endsWith("@noemail.local")) {
    try {
      await sendBookingConfirmation(booking.id);
    } catch (e) {
      console.error(e);
    }
  }
  return booking;
}

/** Cancel a booking (admin). Frees capacity. Credits remain in the ledger history; the account can no longer be used. */
export async function cancelBooking(input: { staff: SessionUser; bookingId: string; reason: string }) {
  return prisma.$transaction(async (tx) => {
    const b = await tx.booking.findUniqueOrThrow({ where: { id: input.bookingId } });
    if (b.status === "cancelled") return b;
    const updated = await tx.booking.update({ where: { id: b.id }, data: { status: "cancelled", holdExpiresAt: null, notes: [b.notes, `Cancelled: ${input.reason}`].filter(Boolean).join("\n").slice(0, 1000) } });
    await logActivity(tx, { action: "booking_cancel", staffId: input.staff.id, bookingId: b.id, details: { reason: input.reason } });
    return updated;
  });
}
