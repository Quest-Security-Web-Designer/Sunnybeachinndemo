import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { BookingInputError, CapacityError, createManualBooking } from "@/lib/bookings";
import { ADMIN_ROLES } from "@/lib/roles";
import { MANUAL_MAX_PER_BOOKING } from "@/lib/passes";

export const dynamic = "force-dynamic";

const optInt = (max: number) => z.number().int().min(0).max(max).optional();

const Body = z.object({
  passType: z.enum(["FAMILY", "DAY", "BEACH"], { error: "Choose a pass." }),
  visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date."),
  headcount: optInt(MANUAL_MAX_PER_BOOKING),
  adults: optInt(MANUAL_MAX_PER_BOOKING),
  children: optInt(MANUAL_MAX_PER_BOOKING),
  name: z.string().trim().min(2, "Enter the guest's name.").max(80),
  email: z.string().trim().max(120).optional().default(""),
  phone: z.string().trim().max(30).optional().default(""),
  source: z.enum(["comp", "paid_offline"], { error: "Choose comp or paid offline." }),
  amountJmd: z.number().int("Amount must be a whole number of JMD.").min(0).max(10_000_000).optional(),
  notes: z.string().trim().max(500).optional(),
  sendEmail: z.boolean().optional().default(false),
});

/** Admin manual booking (guest lists by WhatsApp/email). Counts toward the daily cap. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(ADMIN_ROLES);
  const b = await parseJson(req, Body);
  if (b.sendEmail && !b.email) throw new HttpError(400, "Add an email address to send the confirmation, or untick 'send email'.");
  try {
    const booking = await createManualBooking({
      staff,
      passType: b.passType,
      visitDate: b.visitDate,
      headcount: b.headcount,
      adults: b.adults,
      children: b.children,
      name: b.name,
      email: b.email,
      phone: b.phone,
      source: b.source,
      // Comp is always free; for paid offline the lib falls back to the server-side quote when omitted.
      amountJmd: b.source === "comp" ? 0 : b.amountJmd,
      notes: b.notes,
      sendEmail: b.sendEmail,
    });
    return Response.json({ ok: true, id: booking.id, ref: booking.ref });
  } catch (e) {
    if (e instanceof CapacityError) return Response.json({ error: e.message, code: "capacity", remaining: e.remaining }, { status: 409 });
    if (e instanceof BookingInputError) throw new HttpError(400, e.message);
    throw e;
  }
});
