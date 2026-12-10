import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { sendBookingConfirmation } from "@/lib/email";
import { logActivity } from "@/lib/activity";
import { rateLimit } from "@/lib/ratelimit";
import { ADMIN_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

/** Re-send the booking confirmation email (or log it to the outbox when RESEND_API_KEY is unset). */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const staff = await requireUser(ADMIN_ROLES);
  const { id } = await ctx.params;
  const b = await prisma.booking.findUnique({ where: { id }, include: { account: { select: { id: true } } } });
  if (!b) throw new HttpError(404, "Booking not found.");
  if (b.status !== "confirmed" || !b.account) throw new HttpError(409, "Only confirmed bookings have a confirmation email.");
  if (b.email.endsWith("@noemail.local")) throw new HttpError(409, "This booking has no email address.");
  const rl = await rateLimit(`resend:${id}`, 5, 600);
  if (!rl.ok) throw new HttpError(429, "That email was re-sent several times already. Try again in a few minutes.");
  let status: string;
  try {
    status = (await sendBookingConfirmation(id)).status;
  } catch {
    throw new HttpError(502, "The email provider rejected the message. Check Admin › Emails for details.");
  }
  await prisma.$transaction((tx) => logActivity(tx, { action: "booking_email_resend", staffId: staff.id, bookingId: id, accountId: b.account!.id, details: { to: b.email, status } }));
  return Response.json({ ok: true, status });
});
