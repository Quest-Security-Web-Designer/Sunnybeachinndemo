import Link from "next/link";
import type { ReactNode } from "react";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatJmd } from "@/lib/money";
import { ACTIVITY_ACTIONS, activityWhere, fetchActivity, fetchScans, filtersToQuery, LOG_PAGE_SIZE, parseLogFilters, SCAN_ACTIONS, SCAN_RESULTS } from "@/lib/reports";
import { isAdmin, REPORT_ROLES } from "@/lib/roles";
import { formatJmDate, formatJmTime } from "@/lib/time";
import { deviceLabel } from "@/lib/activity-format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Activity · Admin" };

const ACTION_LABEL: Record<string, string> = {
  top_up: "Top-up",
  charge: "Credit charge",
  sale: "Sale",
  refund: "Refund",
  adjustment: "Adjustment",
  check_in: "Check-in",
  offline_double_admit: "Offline DOUBLE ADMIT",
  offline_double_admit_ack: "Double admit acknowledged",
  wristband_link: "Wristband link",
  wristband_deactivate: "Wristband off",
  booking_create: "Booking created",
  booking_cancel: "Booking cancelled",
  booking_paid: "Booking paid",
  booking_refund: "Booking auto-refunded",
  refund_failed: "Refund FAILED",
  booking_email_resend: "Email resent",
  wristband_generate: "Wristbands generated",
  settings_update: "Settings",
  staff_create: "Staff created",
  staff_update: "Staff updated",
  menu_update: "Menu",
  expiry_run: "Credit expiry",
};

const ACTION_TONE: Record<string, string> = {
  top_up: "bg-turquoise",
  charge: "bg-sun",
  sale: "bg-sun",
  refund: "bg-coral text-white",
  adjustment: "bg-coral text-white",
  check_in: "bg-teal text-white",
  offline_double_admit: "bg-chili text-white",
  offline_double_admit_ack: "bg-sand",
  wristband_link: "bg-teal text-white",
  wristband_deactivate: "bg-ink text-white",
  expiry_run: "bg-ink text-sun",
  booking_paid: "bg-turquoise",
  booking_refund: "bg-coral text-white",
  refund_failed: "bg-coral text-white",
  booking_email_resend: "bg-sand",
  wristband_generate: "bg-teal text-white",
};

const METHOD_LABEL: Record<string, string> = { credits: "Credits", card: "Card", lynk: "Lynk", wipay: "WiPay", cash: "Cash", comp: "Comp", offline: "Offline" };

const inputCls = "border-[3px] border-ink bg-white px-2 py-2 text-sm font-semibold text-ink";

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser(REPORT_ROLES);
  const sp = await searchParams;
  const tab = sp.tab === "scans" ? "scans" : "activity";
  const f = parseLogFilters(sp);
  const admin = isAdmin(user);

  const [staff, outlets] = await Promise.all([
    prisma.user.findMany({ where: admin ? {} : { outletId: user.outletId ?? "__none__" }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    admin ? prisma.outlet.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const myOutlet = !admin && user.outletId ? await prisma.outlet.findUnique({ where: { id: user.outletId }, select: { name: true } }) : null;

  const data = tab === "scans" ? await fetchScans(user, f) : await fetchActivity(user, f);
  // Top-ups filter: per-staff totals for the range, so the owner can reconcile each till's cash/card against them.
  const topUpByStaff =
    tab === "activity" && f.action === "top_up"
      ? await prisma.activityLog.groupBy({ by: ["staffId"], where: await activityWhere(user, f), _sum: { amountJmd: true }, _count: { _all: true }, orderBy: { _sum: { amountJmd: "desc" } } })
      : [];
  const staffName = new Map(staff.map((s) => [s.id, s.name]));
  const pages = Math.max(1, Math.ceil(data.total / LOG_PAGE_SIZE));
  const qs = (extra: Record<string, string | number | undefined>) => filtersToQuery(f, { tab: tab === "scans" ? "scans" : undefined, ...extra });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-coral">{admin ? "Every staff action · every scan" : `${myOutlet?.name ?? "Your outlet"} only`}</p>
          <h1 className="font-display text-6xl">{tab === "scans" ? "Scan log" : "Activity log"}</h1>
        </div>
        <a href={`/api/admin/activity/export?${qs({ page: undefined })}`} className="poster-btn bg-teal text-white" download>
          Export CSV ↓
        </a>
      </div>

      <nav className="flex gap-2" aria-label="Log type">
        <TabLink href={`/admin/activity?${filtersToQuery({ ...f, action: undefined, result: undefined, page: 1 })}`} active={tab === "activity"}>
          Activity
        </TabLink>
        <TabLink href={`/admin/activity?${filtersToQuery({ ...f, action: undefined, method: undefined, page: 1 }, { tab: "scans" })}`} active={tab === "scans"}>
          Scan log
        </TabLink>
      </nav>

      <form action="/admin/activity" method="get" className="poster-card flex flex-wrap items-end gap-3 bg-sun p-3">
        {tab === "scans" && <input type="hidden" name="tab" value="scans" />}
        <Field label="From">
          <input type="date" name="from" defaultValue={f.from} className={inputCls} />
        </Field>
        <Field label="To">
          <input type="date" name="to" defaultValue={f.to} className={inputCls} />
        </Field>
        <Field label="Action">
          <select name="action" defaultValue={f.action ?? ""} className={inputCls}>
            <option value="">All actions</option>
            {(tab === "scans" ? SCAN_ACTIONS : ACTIVITY_ACTIONS).map((a) => (
              <option key={a} value={a}>
                {ACTION_LABEL[a] ?? a.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </Field>
        {tab === "scans" ? (
          <Field label="Result">
            <select name="result" defaultValue={f.result ?? ""} className={inputCls}>
              <option value="">All results</option>
              {SCAN_RESULTS.map((r) => (
                <option key={r} value={r}>
                  {r.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label="Method">
            <select name="method" defaultValue={f.method ?? ""} className={inputCls}>
              <option value="">All methods</option>
              {Object.entries(METHOD_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Staff">
          <select name="staff" defaultValue={f.staffId ?? ""} className={inputCls}>
            <option value="">All staff</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        {admin && (
          <Field label="Outlet">
            <select name="outlet" defaultValue={f.outletId ?? ""} className={inputCls}>
              <option value="">All outlets</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={tab === "scans" ? "Guest, ref, device" : "Guest, booking ref, email"} className="min-w-48 flex-1">
          <input name="q" defaultValue={f.q ?? ""} placeholder="e.g. Campbell or SBI-" className={`${inputCls} w-full`} />
        </Field>
        <button className="poster-btn bg-ink text-sun">Filter</button>
        <Link href={tab === "scans" ? "/admin/activity?tab=scans" : "/admin/activity"} className="px-2 py-3 text-sm font-extrabold uppercase underline">
          Reset
        </Link>
      </form>

      <p className="text-sm font-extrabold uppercase tracking-wider">
        {data.total.toLocaleString("en-JM")} {tab === "scans" ? "scans" : "entries"} · {formatJmDate(f.from, { day: "numeric", month: "short" })} – {formatJmDate(f.to, { day: "numeric", month: "short", year: "numeric" })} · times are Jamaica time
      </p>

      {topUpByStaff.length > 0 && (
        <section className="poster-card bg-turquoise p-3" aria-label="Top-ups by staff" data-testid="topup-by-staff">
          <h2 className="font-display text-2xl">Top-ups by staff</h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {topUpByStaff.map((g) => (
              <li key={g.staffId ?? "none"}>
                <Link
                  href={`/admin/activity?${filtersToQuery({ ...f, staffId: g.staffId ?? undefined, page: 1 })}`}
                  className="inline-block border-[3px] border-ink bg-white px-3 py-1.5 text-sm font-bold hover:bg-sun"
                >
                  {(g.staffId && staffName.get(g.staffId)) ?? "Unknown"} · {g._count._all} · <span className="font-extrabold">{formatJmd(g._sum.amountJmd ?? 0)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="poster-card overflow-x-auto bg-white">
        {tab === "activity" ? <ActivityTable rows={(data as Awaited<ReturnType<typeof fetchActivity>>).rows} admin={admin} /> : <ScanTable rows={(data as Awaited<ReturnType<typeof fetchScans>>).rows} admin={admin} />}
      </div>

      <Pager page={f.page} pages={pages} href={(p) => `/admin/activity?${qs({ page: p })}`} />
    </div>
  );
}

function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="text-xs font-extrabold uppercase tracking-wider">{label}</span>
      {children}
    </label>
  );
}

function TabLink({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={`border-[3px] border-ink px-4 py-2 font-display text-xl ${active ? "bg-ink text-sun" : "bg-white text-ink hover:bg-sun"}`}>
      {children}
    </Link>
  );
}

function When({ d }: { d: Date }) {
  const s = d.toISOString();
  return (
    <time dateTime={s} className="whitespace-nowrap">
      <span className="font-extrabold">{formatJmTime(d)}</span>
      <br />
      <span className="text-xs text-ink/60">{new Intl.DateTimeFormat("en-JM", { timeZone: "America/Jamaica", day: "numeric", month: "short" }).format(d)}</span>
    </time>
  );
}

function Guest({ admin, accountId, bookingId, bookingRef, name }: { admin: boolean; accountId: string | null; bookingId: string | null; bookingRef: string | null; name: string | null }) {
  if (!bookingRef && !accountId) return <span className="text-ink/40">—</span>;
  return (
    <div className="leading-tight">
      {name && (admin && accountId ? (
        <Link href={`/admin/accounts/${accountId}`} className="font-extrabold underline decoration-2 underline-offset-2 hover:text-coral">
          {name}
        </Link>
      ) : (
        <span className="font-extrabold">{name}</span>
      ))}
      {bookingRef && (
        <div className="text-xs font-bold text-ink/60">
          {admin && bookingId ? (
            <Link href={`/admin/bookings/${bookingId}`} className="underline hover:text-coral">
              {bookingRef}
            </Link>
          ) : (
            bookingRef
          )}
        </div>
      )}
    </div>
  );
}

const th = "border-b-[3px] border-ink bg-ink px-3 py-2 text-left font-display text-base font-normal text-sand whitespace-nowrap";
const td = "border-b-2 border-ink/15 px-3 py-2 align-top text-sm";

function ActivityTable({ rows, admin }: { rows: Awaited<ReturnType<typeof fetchActivity>>["rows"]; admin: boolean }) {
  if (rows.length === 0) return <p className="p-6 font-display text-2xl">No activity matches those filters.</p>;
  return (
    <table className="w-full min-w-[60rem] border-collapse">
      <thead>
        <tr>
          {["Time", "Action", "Staff", "Outlet", "Guest / booking", "Amount", "Method", "Tablet", "Details"].map((h) => (
            <th key={h} scope="col" className={th}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="even:bg-sand/40">
            <td className={td}>
              <When d={r.createdAt} />
            </td>
            <td className={td}>
              <span className={`inline-block whitespace-nowrap border-2 border-ink px-1.5 py-0.5 text-xs font-extrabold uppercase ${ACTION_TONE[r.action] ?? "bg-white"}`}>{ACTION_LABEL[r.action] ?? r.action}</span>
            </td>
            <td className={`${td} font-bold`}>{r.staffName ?? <span className="text-ink/50">{r.action === "booking_paid" || r.action === "expiry_run" ? "System" : "—"}</span>}</td>
            <td className={td}>{r.outletName ?? <span className="text-ink/40">—</span>}</td>
            <td className={td}>
              <Guest admin={admin} accountId={r.accountId} bookingId={r.bookingId} bookingRef={r.bookingRef} name={r.customerName} />
            </td>
            <td className={`${td} whitespace-nowrap text-right font-extrabold ${r.amountJmd != null && r.amountJmd < 0 ? "text-chili" : ""}`}>{r.amountJmd != null ? formatJmd(r.amountJmd) : ""}</td>
            <td className={td}>{r.method ? METHOD_LABEL[r.method] ?? r.method : ""}</td>
            <td className={`${td} whitespace-nowrap text-xs font-bold`} title={r.deviceId ?? undefined}>{deviceLabel(r.deviceId)}</td>
            <td className={`${td} max-w-[26rem] text-xs`}>{r.details}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const RESULT_TONE: Record<string, string> = { ok: "bg-turquoise", rate_limited: "bg-ink text-white", bad_signature: "bg-coral text-white", bad_format: "bg-coral text-white" };

function ScanTable({ rows, admin }: { rows: Awaited<ReturnType<typeof fetchScans>>["rows"]; admin: boolean }) {
  if (rows.length === 0) return <p className="p-6 font-display text-2xl">No scans match those filters.</p>;
  return (
    <table className="w-full min-w-[60rem] border-collapse">
      <thead>
        <tr>
          {["Time", "Scan", "Result", "Staff", "Outlet / location", "Guest / booking", "Device", "Code", "IP"].map((h) => (
            <th key={h} scope="col" className={th}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="even:bg-sand/40">
            <td className={td}>
              <When d={r.createdAt} />
            </td>
            <td className={td}>
              <span className="font-bold">{r.action.replace(/_/g, " ")}</span>
              <div className="text-xs uppercase text-ink/60">{r.kind}</div>
            </td>
            <td className={td}>
              <span className={`inline-block whitespace-nowrap border-2 border-ink px-1.5 py-0.5 text-xs font-extrabold uppercase ${RESULT_TONE[r.result] ?? "bg-sun"}`}>{r.result.replace(/_/g, " ")}</span>
            </td>
            <td className={`${td} font-bold`}>{r.staffName ?? <span className="text-ink/40">—</span>}</td>
            <td className={td}>{r.outletName ?? r.location ?? ""}</td>
            <td className={td}>
              <Guest admin={admin} accountId={r.accountId} bookingId={r.bookingId} bookingRef={r.bookingRef} name={r.customerName} />
            </td>
            <td className={`${td} font-mono text-xs`}>{r.deviceId ?? ""}</td>
            <td className={`${td} font-mono text-xs`}>{r.codePrefix ?? ""}</td>
            <td className={`${td} font-mono text-xs`}>{r.ip ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Pager({ page, pages, href }: { page: number; pages: number; href: (p: number) => string }) {
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center justify-center gap-3" aria-label="Pages">
      {page > 1 ? (
        <Link href={href(page - 1)} className="poster-btn bg-white text-ink">
          ◀ Newer
        </Link>
      ) : (
        <span className="poster-btn bg-white text-ink opacity-40">◀ Newer</span>
      )}
      <span className="font-display text-2xl">
        Page {page} / {pages}
      </span>
      {page < pages ? (
        <Link href={href(page + 1)} className="poster-btn bg-white text-ink">
          Older ▶
        </Link>
      ) : (
        <span className="poster-btn bg-white text-ink opacity-40">Older ▶</span>
      )}
    </nav>
  );
}

