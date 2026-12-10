import { route } from "@/lib/api";
import { HttpError } from "@/lib/auth";
import { bookingPath, limitOrThrow, reqIp, syncProviderPayment } from "@/components/checkout/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/payments/status?ref=<provider ref> — polled by the Lynk/WiPay screens.
 * Asks the provider for its own status and applies it (idempotent).
 */
export const GET = route(async (req: Request) => {
  await limitOrThrow(`pay-status:${reqIp(req)}`, 150, 60);
  const ref = new URL(req.url).searchParams.get("ref") ?? "";
  if (!/^[A-Z0-9]{6,40}$/.test(ref)) throw new HttpError(400, "Invalid reference.");
  const r = await syncProviderPayment(ref);
  if (!r) throw new HttpError(404, "Payment not found.");
  const final = r.bookingStatus === "confirmed" || r.bookingStatus === "cancelled";
  return Response.json(
    {
      providerStatus: r.providerStatus,
      bookingStatus: r.bookingStatus,
      redirectUrl: final ? bookingPath(r.booking.ref, r.booking.viewKey) : null,
    },
    { headers: { "cache-control": "no-store" } },
  );
});
