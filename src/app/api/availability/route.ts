import { z } from "zod";
import { route } from "@/lib/api";
import { HttpError } from "@/lib/auth";
import { availabilityRange } from "@/lib/capacity";
import { getSettings } from "@/lib/settings";
import { addDays, isDateString, jmDateString } from "@/lib/time";
import { limitOrThrow, reqIp } from "@/components/checkout/server";

export const dynamic = "force-dynamic";

const MAX_DAYS = 62;

const Query = z.object({
  from: z.string().optional(),
  days: z.coerce.number().int().optional(),
});

/** GET /api/availability?from=YYYY-MM-DD&days=N — remaining spots per day (public, rate-limited per IP). */
export const GET = route(async (req: Request) => {
  await limitOrThrow(`avail:${reqIp(req)}`, 120, 60);
  const url = new URL(req.url);
  const q = Query.safeParse({ from: url.searchParams.get("from") ?? undefined, days: url.searchParams.get("days") ?? undefined });
  if (!q.success) throw new HttpError(400, "Invalid query.");
  const settings = await getSettings();
  const today = jmDateString();
  const from = q.data.from ?? today;
  if (!isDateString(from)) throw new HttpError(400, "from must be YYYY-MM-DD.");
  // Keep queries near the bookable window.
  if (from < addDays(today, -62) || from > addDays(today, settings.bookingWindowDays + 62)) throw new HttpError(400, "Date out of range.");
  const days = Math.min(MAX_DAYS, Math.max(1, q.data.days ?? 31));
  const range = await availabilityRange(from, days, settings.dailyCapacity);
  return Response.json(
    {
      today,
      bookingWindowDays: settings.bookingWindowDays,
      lastBookable: addDays(today, settings.bookingWindowDays),
      capacity: settings.dailyCapacity,
      days: range.map((d) => ({ date: d.date, remaining: d.remaining, full: d.full })),
    },
    { headers: { "cache-control": "no-store" } },
  );
});
