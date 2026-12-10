import { requireUser } from "@/lib/auth";
import { route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { peopleOn } from "@/lib/capacity";
import { getSettings } from "@/lib/settings";
import { dateToDb, jmDateString } from "@/lib/time";
import { GATE_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

/** Today's gate counters: people checked in / people booked / daily capacity. */
export const GET = route(async () => {
  await requireUser(GATE_ROLES);
  const date = jmDateString();
  const [checked, booked, settings] = await Promise.all([
    prisma.booking.aggregate({
      where: { visitDate: dateToDb(date), status: "confirmed", account: { is: { status: "checked_in" } } },
      _sum: { headcount: true },
    }),
    peopleOn(date),
    getSettings(),
  ]);
  return Response.json(
    { date, checkedIn: checked._sum.headcount ?? 0, booked, capacity: settings.dailyCapacity },
    { headers: { "cache-control": "no-store, private" } },
  );
});
