import "server-only";
import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { applyPaymentResult, BookingInputError, CapacityError, HoldsBusyError } from "@/lib/bookings";
import { getProvider } from "@/lib/payments/registry";
import { lynkSim } from "@/lib/payments/lynk-sim";
import { rateLimit } from "@/lib/ratelimit";
import { HttpError } from "@/lib/http-error";
import { ipFromHeaders } from "@/lib/client-ip";
import { waitPhrase } from "@/lib/wait-phrase";

/**
 * Server helpers for the patron checkout flow (routes + pages under /book, /pay, /booking).
 * All money/status decisions are delegated to src/lib (bookings.ts + payment providers).
 */

/** Turn an absolute app URL into a same-origin path, so redirects work on any host (preview URLs, other ports). */
export function toAppPath(url: string): string {
  const base = env.appUrl;
  if (url.startsWith(base + "/")) return url.slice(base.length);
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url.startsWith("/") ? url : "/";
  }
}

export function bookingPath(ref: string, viewKey: string): string {
  return `/booking/${encodeURIComponent(ref)}?k=${encodeURIComponent(viewKey)}`;
}

/**
 * Our (simulated) hosted payment pages need the booking's viewKey: the provider ref alone is printed on
 * receipts/emails/admin screens and must not unlock the booking (QR + credits).
 */
export function payPath(provider: string, providerRef: string, viewKey: string): string {
  return `/pay/${encodeURIComponent(provider)}/${encodeURIComponent(providerRef)}?k=${encodeURIComponent(viewKey)}`;
}

/** The provider's hosted-page URL as a path; our own /pay/* pages get the viewKey appended. */
export function hostedPagePath(redirectUrl: string, viewKey: string): string {
  const path = toAppPath(redirectUrl);
  if (!path.startsWith("/pay/")) return redirectUrl.startsWith("http") ? redirectUrl : path;
  return `${path}${path.includes("?") ? "&" : "?"}k=${encodeURIComponent(viewKey)}`;
}

/** IP from a Request (route handlers). */
export function reqIp(req: Request): string {
  return ipFromHeaders(req.headers);
}

export async function limitOrThrow(key: string, limit: number, windowSec: number) {
  const rl = await rateLimit(key, limit, windowSec);
  if (!rl.ok) throw new HttpError(429, `Too many attempts. Please wait ${waitPhrase(rl.retryAfterSec)} and try again.`, "rate_limited");
}

/** Load a simulated provider transaction with our Payment + Booking. */
export async function loadSimCheckout(provider: "wipay" | "lynk", ref: string) {
  if (!/^[A-Z0-9]{6,40}$/.test(ref)) return null;
  const sim = await prisma.simTransaction.findUnique({ where: { ref } });
  if (!sim || sim.provider !== provider) return null;
  const payment = await prisma.payment.findUnique({ where: { id: sim.paymentId }, include: { booking: true } });
  if (!payment || !payment.booking || payment.providerRef !== sim.ref) return null;
  const detail = (sim.detail ?? {}) as { description?: string; phone?: string; requestedAt?: string; reason?: string | null; last4?: string };
  return { sim, payment, booking: payment.booking, detail };
}

/**
 * Process a Lynk webhook request: verify signature + provider record, then apply idempotently.
 * Used by POST /api/payments/lynk/webhook and by the simulator (which delivers the same signed body).
 */
export async function processLynkWebhook(req: Request) {
  const hook = await lynkSim.handleWebhook(req);
  if (!hook) return null;
  return applyPaymentResult(hook.paymentId, hook.status);
}

export function signedLynkRequest(body: string, signature: string): Request {
  return new Request(`${env.appUrl}/api/payments/lynk/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lynk-signature": signature },
    body,
  });
}

/**
 * Ask the provider (its own record, never the browser) for the status of a payment and apply it.
 * Idempotent; safe to call from polls and page loads.
 */
export async function syncProviderPayment(providerRef: string) {
  const payment = await prisma.payment.findFirst({ where: { providerRef, kind: "booking" }, include: { booking: true } });
  if (!payment || !payment.booking) return null;
  const provider = getProvider(payment.provider);
  if (!provider) return null;
  const status = await provider.getStatus(providerRef);
  const applied = await applyPaymentResult(payment.id, status);
  return { providerStatus: status, booking: payment.booking, bookingStatus: applied?.bookingStatus ?? payment.booking.status };
}

/** Map BookingInputError / CapacityError to friendly JSON errors. */
export function checkoutError(e: unknown): never {
  if (e instanceof CapacityError) {
    throw new HttpError(409, e.remaining <= 0 ? "Sorry, that date just sold out. Please pick another day." : `Only ${e.remaining} spot${e.remaining === 1 ? "" : "s"} left on that date. Reduce your group or pick another day.`, "sold_out");
  }
  if (e instanceof HoldsBusyError) throw new HttpError(429, e.message, "busy");
  if (e instanceof BookingInputError) throw new HttpError(400, e.message, "invalid");
  throw e;
}


/** Constant-time compare for viewKeys. */
export function safeKeyEq(a: string, b: string | null | undefined): boolean {
  if (!b) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
