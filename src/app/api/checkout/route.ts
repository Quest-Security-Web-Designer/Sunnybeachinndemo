import { z } from "zod";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { HttpError } from "@/lib/http-error";
import { startCheckout } from "@/lib/bookings";
import { passFromSlug } from "@/lib/passes";
import { bookingPath, checkoutError, hostedPagePath, limitOrThrow, reqIp } from "@/components/checkout/server";

export const dynamic = "force-dynamic";

const CHECKOUTS_PER_IP_PER_DATE = 10; // per 15 minutes

const Body = z.object({
  pass: z.string().max(20),
  visitDate: z.string().max(10),
  headcount: z.number().int().min(0).max(100).optional(),
  adults: z.number().int().min(0).max(100).optional(),
  children: z.number().int().min(0).max(100).optional(),
  name: z.string().max(120),
  email: z.string().max(200),
  phone: z.string().max(40),
  provider: z.enum(["wipay", "lynk"], { message: "Choose how you'd like to pay." }),
});

/**
 * POST /api/checkout — start an online booking. The server re-quotes the price from settings,
 * holds capacity in a serializable transaction and returns the provider's hosted page.
 */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const ip = reqIp(req);
  await limitOrThrow(`checkout:${ip}`, 20, 600);
  const b = await parseJson(req, Body);
  // Per client per date. Generous on purpose: families on shared resort/hotel Wi-Fi share one IP. What really
  // bounds unpaid holds is the per-date held-heads cap inside startCheckout (lib/bookings.ts).
  if (/^\d{4}-\d{2}-\d{2}$/.test(b.visitDate)) await limitOrThrow(`checkout:${ip}:${b.visitDate}`, CHECKOUTS_PER_IP_PER_DATE, 900);
  const passType = passFromSlug(b.pass) ?? (["FAMILY", "DAY", "BEACH"].includes(b.pass) ? (b.pass as "FAMILY" | "DAY" | "BEACH") : null);
  if (!passType) throw new HttpError(400, "Choose a pass.");
  try {
    const r = await startCheckout({
      passType,
      visitDate: b.visitDate,
      headcount: b.headcount,
      adults: b.adults,
      children: b.children,
      name: b.name,
      email: b.email,
      phone: b.phone,
      provider: b.provider,
    });
    return Response.json({ bookingRef: r.bookingRef, redirectUrl: hostedPagePath(r.redirectUrl, r.viewKey), bookingUrl: bookingPath(r.bookingRef, r.viewKey) });
  } catch (e) {
    checkoutError(e);
  }
});
