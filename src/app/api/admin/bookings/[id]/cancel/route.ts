import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { cancelBooking } from "@/lib/bookings";
import { prisma } from "@/lib/db";
import { ADMIN_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

const Body = z.object({ reason: z.string().trim().min(3, "Give a reason for cancelling.").max(300) });

export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const staff = await requireUser(ADMIN_ROLES);
  const { id } = await ctx.params;
  const { reason } = await parseJson(req, Body);
  const b = await prisma.booking.findUnique({ where: { id }, select: { status: true } });
  if (!b) throw new HttpError(404, "Booking not found.");
  if (b.status === "cancelled") throw new HttpError(409, "This booking is already cancelled.");
  await cancelBooking({ staff, bookingId: id, reason });
  return Response.json({ ok: true });
});
