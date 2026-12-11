import { route } from "@/lib/api";
import { HttpError } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { bookingPath, limitOrThrow, reqIp, safeKeyEq, syncProviderPayment } from "@/components/checkout/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/payments/status?ref=<provider ref>&k=<viewKey> — polled by the Lynk/WiPay screens.
 * The viewKey is required: the provider ref alone (shown on receipts) must not reveal the booking link.
 * Asks the provider for its own status and applies it (idempotent).
 */
export const GET = route(async (req: Request) => {
  await limitOrThrow(`pay-status:${reqIp(req)}`, 150, 60);
  const sp = new URL(req.url).searchParams;
  const ref = sp.get("ref") ?? "";
  if (!/^[A-Z0-9]{6,40}$/.test(ref)) throw new HttpError(400, "Invalid reference.");
  const owner = await prisma.payment.findFirst({ where: { providerRef: ref, kind: "booking" }, select: { booking: { select: { viewKey: true } } } });
  if (!owner?.booking || !safeKeyEq(owner.booking.viewKey, sp.get("k"))) throw new HttpError(404, "Payment not found.");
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
