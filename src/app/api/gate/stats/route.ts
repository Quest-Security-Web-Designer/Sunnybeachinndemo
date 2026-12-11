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
    // People actually through the gate (check-in can be partial).
    prisma.account.aggregate({
      where: { visitDate: dateToDb(date), status: "checked_in", booking: { status: "confirmed" } },
      _sum: { admittedCount: true },
    }),
    peopleOn(date),
    getSettings(),
  ]);
  return Response.json(
    { date, checkedIn: checked._sum.admittedCount ?? 0, booked, capacity: settings.dailyCapacity },
    { headers: { "cache-control": "no-store, private" } },
  );
});
