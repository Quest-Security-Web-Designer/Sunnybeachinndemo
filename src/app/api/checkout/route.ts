import { z } from "zod";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { HttpError } from "@/lib/auth";
import { startCheckout } from "@/lib/bookings";
import { passFromSlug } from "@/lib/passes";
import { bookingPath, checkoutError, limitOrThrow, reqIp, toAppPath } from "@/components/checkout/server";

export const dynamic = "force-dynamic";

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
  await limitOrThrow(`checkout:${reqIp(req)}`, 20, 600);
  const b = await parseJson(req, Body);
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
    return Response.json({ bookingRef: r.bookingRef, redirectUrl: toAppPath(r.redirectUrl), bookingUrl: bookingPath(r.bookingRef, r.viewKey) });
  } catch (e) {
    checkoutError(e);
  }
});
