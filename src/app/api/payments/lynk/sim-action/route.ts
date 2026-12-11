import { z } from "zod";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { HttpError } from "@/lib/http-error";
import { env } from "@/lib/env";
import { lynkSimAct } from "@/lib/payments/lynk-sim";
import { bookingPath, limitOrThrow, loadSimCheckout, processLynkWebhook, reqIp, safeKeyEq, signedLynkRequest } from "@/components/checkout/server";

export const dynamic = "force-dynamic";

const Body = z.object({
  ref: z.string().min(6).max(40),
  k: z.string().max(64).optional(),
  action: z.enum(["request", "approve", "decline"]),
  phone: z.string().max(30).optional(),
});

/**
 * SIMULATED Lynk app. "request" sends a pay request to the patron's Lynk number; "approve"/"decline"
 * stand in for the patron acting in the Lynk app. Lynk then delivers its signed webhook, which we
 * process with exactly the same code as POST /api/payments/lynk/webhook.
 */
export const POST = route(async (req: Request) => {
  // The simulator approves payments for free: it only exists in DEMO_MODE.
  if (!env.demoMode) throw new HttpError(404, "Not found.");
  assertSameOrigin(req);
  await limitOrThrow(`lynk-sim:${reqIp(req)}`, 30, 600);
  const b = await parseJson(req, Body);
  const c = await loadSimCheckout("lynk", b.ref);
  if (!c || !safeKeyEq(c.booking.viewKey, b.k)) throw new HttpError(404, "Payment request not found.");
  const r = await lynkSimAct(b.ref, b.action, b.phone);
  if (!r.ok) throw new HttpError(409, r.error);
  if (!("webhook" in r) || !r.webhook) return Response.json({ status: r.status });
  const applied = await processLynkWebhook(signedLynkRequest(r.webhook.body, r.webhook.signature));
  if (!applied) throw new HttpError(500, "Lynk webhook could not be verified.");
  return Response.json({
    status: r.status,
    bookingStatus: applied.bookingStatus,
    redirectUrl: applied.bookingStatus === "confirmed" || applied.bookingStatus === "cancelled" ? bookingPath(applied.bookingRef, applied.viewKey) : null,
  });
});
