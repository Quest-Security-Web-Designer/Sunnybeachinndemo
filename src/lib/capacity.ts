import "server-only";
import { Prisma } from "@prisma/client";
import { prisma, type Tx } from "./db";
import { addDays, dateToDb, dbToDate } from "./time";

/** Bookings that use up capacity: confirmed, or pending payment with a live hold. */
export function capacityWhere(now: Date = new Date()): Prisma.BookingWhereInput {
  return { OR: [{ status: "confirmed" }, { status: "pending_payment", holdExpiresAt: { gt: now } }] };
}

/** People booked on a date (counts heads, not bookings: a Family Pass of 4 uses 4). */
export async function peopleOn(date: string, tx: Tx | typeof prisma = prisma): Promise<number> {
  const r = await tx.booking.aggregate({ where: { visitDate: dateToDb(date), ...capacityWhere() }, _sum: { headcount: true } });
  return r._sum.headcount ?? 0;
}

export type DayAvailability = { date: string; booked: number; capacity: number; remaining: number; full: boolean };

export async function availabilityRange(from: string, days: number, capacity: number): Promise<DayAvailability[]> {
  const to = addDays(from, days - 1);
  const rows = await prisma.booking.groupBy({
    by: ["visitDate"],
    where: { visitDate: { gte: dateToDb(from), lte: dateToDb(to) }, ...capacityWhere() },
    _sum: { headcount: true },
  });
  const map = new Map(rows.map((r) => [dbToDate(r.visitDate), r._sum.headcount ?? 0]));
  const out: DayAvailability[] = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    const booked = map.get(d) ?? 0;
    out.push({ date: d, booked, capacity, remaining: Math.max(0, capacity - booked), full: booked >= capacity });
  }
  return out;
}

/**
 * Take a per-date advisory lock inside the current (serializable) transaction so two
 * buyers racing for the last spots on the same date are strictly ordered.
 */
export async function lockDate(tx: Tx, date: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"capacity:" + date}))`;
}

export class CapacityError extends Error {
  constructor(public remaining: number) {
    super(remaining <= 0 ? "Sorry, that date is fully booked." : `Only ${remaining} spot${remaining === 1 ? "" : "s"} left on that date.`);
  }
}

/** Call inside serializableTx after lockDate. Throws CapacityError if `headcount` doesn't fit. */
export async function assertCapacity(tx: Tx, date: string, headcount: number, capacity: number): Promise<void> {
  const booked = await peopleOn(date, tx);
  if (booked + headcount > capacity) throw new CapacityError(capacity - booked);
}
