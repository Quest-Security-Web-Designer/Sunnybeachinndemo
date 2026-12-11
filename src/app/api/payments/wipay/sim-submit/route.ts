import { z } from "zod";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { HttpError } from "@/lib/http-error";
import { env } from "@/lib/env";
import { wipaySimSubmit } from "@/lib/payments/wipay-sim";
import { limitOrThrow, loadSimCheckout, reqIp, safeKeyEq, toAppPath } from "@/components/checkout/server";

export const dynamic = "force-dynamic";

const Body = z.object({
  ref: z.string().min(6).max(40),
  k: z.string().max(64).optional(),
  number: z.string().max(30),
  expiry: z.string().max(7),
  cvv: z.string().max(4),
  name: z.string().max(80),
});

/**
 * SIMULATED WiPay hosted page submit. Stands in for WiPay's own servers: decides approve/decline
 * and returns the WiPay-style signed callback URL the browser should follow. Card data is never stored
 * (only last 4 + brand inside the simulator record).
 */
export const POST = route(async (req: Request) => {
  // The simulator approves payments for free: it only exists in DEMO_MODE.
  if (!env.demoMode) throw new HttpError(404, "Not found.");
  assertSameOrigin(req);
  await limitOrThrow(`wipay-sim:${reqIp(req)}`, 20, 600);
  const b = await parseJson(req, Body);
  const c = await loadSimCheckout("wipay", b.ref);
  if (!c || !safeKeyEq(c.booking.viewKey, b.k)) throw new HttpError(404, "Transaction not found.");
  const r = await wipaySimSubmit(b.ref, { number: b.number, expiry: b.expiry, cvv: b.cvv, name: b.name });
  if (!r.ok) throw new HttpError(409, r.error);
  return Response.json({ approved: r.approved, callbackUrl: toAppPath(r.callbackUrl) });
});
