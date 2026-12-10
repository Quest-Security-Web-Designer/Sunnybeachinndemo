import { requireUser } from "@/lib/auth";
import { route } from "@/lib/api";
import { fetchActivity, fetchScans, LOG_PAGE_SIZE, parseLogFilters } from "@/lib/reports";
import { REPORT_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

/** Activity log (or ?tab=scans for the scan log) as JSON, paginated. Outlet managers: their outlet only. */
export const GET = route(async (req: Request) => {
  const user = await requireUser(REPORT_ROLES);
  const sp = new URL(req.url).searchParams;
  const f = parseLogFilters(sp);
  const data = sp.get("tab") === "scans" ? await fetchScans(user, f) : await fetchActivity(user, f);
  return Response.json({ ...data, page: f.page, pageSize: LOG_PAGE_SIZE, filters: f }, { headers: { "cache-control": "no-store" } });
});
