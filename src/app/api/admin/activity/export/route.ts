import { requireUser } from "@/lib/auth";
import { route } from "@/lib/api";
import { fetchActivity, fetchScans, parseLogFilters, toCsv } from "@/lib/reports";
import { REPORT_ROLES } from "@/lib/roles";
import { formatJmDateTime } from "@/lib/time";
import { deviceLabel } from "@/lib/activity-format";

export const dynamic = "force-dynamic";

/** CSV export of the activity log (default) or scan log (?tab=scans), with the same filters as the page. */
export const GET = route(async (req: Request) => {
  const user = await requireUser(REPORT_ROLES);
  const sp = new URL(req.url).searchParams;
  const f = parseLogFilters(sp);
  let csv: string;
  let name: string;
  if (sp.get("tab") === "scans") {
    const { rows } = await fetchScans(user, f, { all: true });
    csv = toCsv(
      ["Time (Jamaica)", "Time (UTC)", "Scan action", "Kind", "Result", "Staff", "Outlet", "Location", "Device", "IP", "Code prefix", "Booking ref", "Guest", "Account ID"],
      rows.map((r) => [formatJmDateTime(r.createdAt), r.createdAt, r.action, r.kind, r.result, r.staffName, r.outletName, r.location, r.deviceId, r.ip, r.codePrefix, r.bookingRef, r.customerName, r.accountId]),
    );
    name = `scan-log_${f.from}_to_${f.to}.csv`;
  } else {
    const { rows } = await fetchActivity(user, f, { all: true });
    csv = toCsv(
      ["Time (Jamaica)", "Time (UTC)", "Action", "Staff", "Outlet", "Booking ref", "Guest", "Account ID", "Amount (JMD)", "Method", "Tablet", "Details"],
      rows.map((r) => [formatJmDateTime(r.createdAt), r.createdAt, r.action, r.staffName ?? (r.action === "booking_paid" || r.action === "expiry_run" ? "System" : ""), r.outletName, r.bookingRef, r.customerName, r.accountId, r.amountJmd, r.method, deviceLabel(r.deviceId), r.details]),
    );
    name = `activity_${f.from}_to_${f.to}.csv`;
  }
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
});
