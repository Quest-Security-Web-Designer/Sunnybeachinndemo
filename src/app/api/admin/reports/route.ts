import { HttpError, requireUser } from "@/lib/auth";
import { route } from "@/lib/api";
import { boardData } from "@/lib/reports";
import { REPORT_ROLES } from "@/lib/roles";
import { isDateString, jmDateString } from "@/lib/time";

export const dynamic = "force-dynamic";

/** Board figures for one Jamaica day (?date=YYYY-MM-DD). Outlet managers get only their outlet. */
export const GET = route(async (req: Request) => {
  const user = await requireUser(REPORT_ROLES);
  const date = new URL(req.url).searchParams.get("date") ?? jmDateString();
  if (!isDateString(date)) throw new HttpError(400, "Invalid date.");
  const data = await boardData(user, date);
  return Response.json(data, { headers: { "cache-control": "no-store" } });
});
