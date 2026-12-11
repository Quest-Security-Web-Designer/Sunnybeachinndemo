import { NextResponse } from "next/server";
import { applyPaymentResult } from "@/lib/bookings";
import { wipaySim } from "@/lib/payments/wipay-sim";
import { bookingPath, limitOrThrow, payPath, reqIp } from "@/components/checkout/server";
import { HttpError } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/payments/wipay/callback — WiPay's browser redirect (response_url).
 * The signature is verified and WiPay's own record is re-checked (wipaySim.handleWebhook) before
 * anything changes. Invalid or tampered callbacks change NOTHING and show an error page.
 */
export async function GET(req: Request) {
  const back = (path: string) => NextResponse.redirect(new URL(path, req.url), 303);
  try {
    await limitOrThrow(`wipay-cb:${reqIp(req)}`, 30, 60);
  } catch (e) {
    if (e instanceof HttpError) return back("/pay/error?reason=rate");
    throw e;
  }
  const hook = await wipaySim.handleWebhook(req);
  if (!hook) return back("/pay/error?reason=invalid");
  const r = await applyPaymentResult(hook.paymentId, hook.status);
  if (!r) return back("/pay/error?reason=invalid");
  // Still pending (should not happen after a hosted-page submit): back to the hosted page.
  if (r.bookingStatus === "pending_payment" && hook.status === "pending") return back(payPath("wipay", hook.providerRef, r.viewKey));
  // Confirmed -> confirmation page. Declined -> the same page shows the failure + "Try again" options.
  return back(bookingPath(r.bookingRef, r.viewKey));
}
