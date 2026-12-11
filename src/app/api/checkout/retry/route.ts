import { z } from "zod";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { HttpError } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { startCheckout } from "@/lib/bookings";
import { dbToDate } from "@/lib/time";
import { bookingPath, checkoutError, hostedPagePath, limitOrThrow, reqIp, safeKeyEq } from "@/components/checkout/server";

export const dynamic = "force-dynamic";

const Body = z.object({
  ref: z.string().min(4).max(20),
  k: z.string().min(10).max(64),
  provider: z.enum(["wipay", "lynk"], { message: "Choose how you'd like to pay." }),
});

/**
 * POST /api/checkout/retry — after a declined/failed payment, start a NEW checkout from the same
 * booking details (re-quoted and capacity-checked again). Requires the booking's viewKey.
 */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  await limitOrThrow(`checkout:${reqIp(req)}`, 20, 600);
  const b = await parseJson(req, Body);
  const booking = await prisma.booking.findUnique({ where: { ref: b.ref }, include: { payments: { orderBy: { createdAt: "desc" }, take: 1 } } });
  if (!booking || !safeKeyEq(booking.viewKey, b.k)) throw new HttpError(404, "Booking not found.");
  if (booking.source !== "online") throw new HttpError(400, "This booking can't be paid online.");
  const lastFailed = booking.payments[0]?.status === "failed";
  if (!(booking.status === "payment_failed" || (booking.status === "pending_payment" && lastFailed))) {
    if (booking.status === "confirmed") return Response.json({ redirectUrl: bookingPath(booking.ref, booking.viewKey) });
    throw new HttpError(400, "This booking can't be retried. Please start a new booking.");
  }
  try {
    const r = await startCheckout({
      passType: booking.passType,
      visitDate: dbToDate(booking.visitDate),
      headcount: booking.passType === "BEACH" ? undefined : booking.headcount,
      adults: booking.passType === "BEACH" ? booking.adults : undefined,
      children: booking.passType === "BEACH" ? booking.children : undefined,
      name: booking.customerName,
      email: booking.email,
      phone: booking.phone,
      provider: b.provider,
    });
    return Response.json({ bookingRef: r.bookingRef, redirectUrl: hostedPagePath(r.redirectUrl, r.viewKey) });
  } catch (e) {
    checkoutError(e);
  }
});
