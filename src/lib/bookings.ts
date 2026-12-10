import "server-only";
import type { BookingSource, PassType } from "@prisma/client";
import { prisma, serializableTx, type Tx } from "./db";
import { logActivity } from "./activity";
import { assertCapacity, CapacityError, lockDate } from "./capacity";
import { env } from "./env";
import { appendLedger } from "./ledger";
import { PASS_NAMES, quotePass } from "./passes";
import { getProvider } from "./payments/registry";
import type { SessionUser } from "./roles";
import { getSettings } from "./settings";
import { addDays, dateToDb, isDateString, jmDateString } from "./time";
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
export function validateVisitDate(visitDate: string, windowDays: number) {
  if (!isDateString(visitDate)) throw new BookingInputError("Pick a date.");
  const today = jmDateString();
  if (visitDate < today) throw new BookingInputError("That date has passed.");
  if (visitDate > addDays(today, windowDays)) throw new BookingInputError(`Bookings open up to ${windowDays} days ahead.`);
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
  validateVisitDate(input.visitDate, settings.bookingWindowDays);
  const contact = cleanContact(input);
  const quote = q.quote;

  const { booking, payment } = await serializableTx(async (tx) => {
    await lockDate(tx, input.visitDate);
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

  if (status !== "succeeded") return ret(b.status);

  const settings = await getSettings();
  const visit = b.visitDate.toISOString().slice(0, 10);
  const outcome = await serializableTx(async (tx) => {
    const upd = await tx.payment.updateMany({ where: { id: paymentId, status: { in: ["pending", "failed"] } }, data: { status: "succeeded" } });
    if (upd.count === 0) return "noop" as const; // already applied
    const booking = await tx.booking.findUniqueOrThrow({ where: { id: b.id } });
    // If the hold lapsed (or the booking was marked failed) before the money arrived, re-check capacity.
    const holdLapsed = booking.status !== "pending_payment" || !booking.holdExpiresAt || booking.holdExpiresAt.getTime() < Date.now();
    if (holdLapsed) {
      await lockDate(tx, visit);
      try {
        await assertCapacity(tx, visit, booking.headcount, settings.dailyCapacity);
      } catch (e) {
        if (e instanceof CapacityError) return "refund" as const;
        throw e;
      }
    }
    await tx.booking.update({ where: { id: booking.id }, data: { status: "confirmed", paidAt: new Date(), holdExpiresAt: null } });
    await createAccountForBooking(tx, booking.id);
    await logActivity(tx, { action: "booking_paid", bookingId: booking.id, amountJmd: booking.amountJmd, method: payment.method, details: { provider: payment.provider, providerRef: payment.providerRef } });
    return "confirmed" as const;
  });

  if (outcome === "refund") {
    const provider = getProvider(payment.provider);
    if (provider && payment.providerRef) await provider.refund(payment.providerRef, payment.amountJmd);
    await prisma.$transaction([
      prisma.payment.update({ where: { id: paymentId }, data: { status: "refunded", meta: { reason: "Date filled up before payment completed" } } }),
      prisma.booking.update({ where: { id: b.id }, data: { status: "cancelled", notes: "Auto-refunded: the date sold out while payment was pending." } }),
    ]);
    return ret("cancelled");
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
  const q = quotePass(settings, input);
  if (!q.ok) throw new BookingInputError(q.error);
  if (!isDateString(input.visitDate) || input.visitDate < jmDateString()) throw new BookingInputError("Pick today or a future date.");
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
