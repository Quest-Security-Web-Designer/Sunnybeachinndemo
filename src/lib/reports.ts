import "server-only";
import { Prisma, type PayMethod } from "@prisma/client";
import { prisma } from "./db";
import { availabilityRange, capacityWhere, peopleOn, type DayAvailability } from "./capacity";
import { isAdmin, type SessionUser } from "./roles";
import type { ScanResult } from "./scan";
import { getSettings } from "./settings";
import { addDays, creditExpiryInstant, dateToDb, isDateString, jmDateString, jmInstant } from "./time";
import { formatActivityDetails, type DetailsContext } from "./activity-format";

/**
 * Reporting queries for the admin board, activity log and CSV exports.
 * All date ranges are Jamaica calendar days: [jmInstant(from,'00:00'), jmInstant(to+1,'00:00')).
 * Outlet managers are scoped to their own outlet everywhere (no booking/pass revenue).
 */

export type ReportScope = { outletId: string | null; full: boolean };

/** Admins see everything. Outlet managers see only their outlet (and never pass revenue). */
export function reportScope(u: SessionUser): ReportScope {
  if (isAdmin(u)) return { outletId: null, full: true };
  // A manager with no outlet sees nothing (impossible id).
  return { outletId: u.outletId ?? "__no_outlet__", full: false };
}

export function jmRange(from: string, to: string = from): { gte: Date; lt: Date } {
  return { gte: jmInstant(from, "00:00"), lt: jmInstant(addDays(to, 1), "00:00") };
}

const JM_DAY_SQL = Prisma.sql`(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Jamaica')::date`;

export const OUTLET_METHODS = ["credits", "card", "lynk", "cash"] as const;
export const TOPUP_METHODS = ["card", "lynk", "cash"] as const;
export const PASS_PROVIDERS = ["wipay", "lynk", "comp", "offline"] as const;

export type MoneyCount = { total: number; count: number };
const zero = (): MoneyCount => ({ total: 0, count: 0 });

export type OutletRow = { id: string; slug: string; name: string; byMethod: Record<(typeof OUTLET_METHODS)[number], MoneyCount>; total: MoneyCount };

/** Outlet POS sales (Orders, excluding refunded), per outlet and per method. */
export async function outletSales(scope: ReportScope, from: string, to: string = from): Promise<OutletRow[]> {
  const outlets = await prisma.outlet.findMany({ where: scope.outletId ? { id: scope.outletId } : {}, orderBy: { sortOrder: "asc" } });
  const grouped = await prisma.order.groupBy({
    by: ["outletId", "method"],
    where: { createdAt: jmRange(from, to), status: { not: "refunded" }, ...(scope.outletId ? { outletId: scope.outletId } : {}) },
    _sum: { totalJmd: true },
    _count: { _all: true },
  });
  return outlets.map((o) => {
    const byMethod = Object.fromEntries(OUTLET_METHODS.map((m) => [m, zero()])) as OutletRow["byMethod"];
    const total = zero();
    for (const g of grouped) {
      if (g.outletId !== o.id) continue;
      const m = g.method as (typeof OUTLET_METHODS)[number];
      const t = g._sum.totalJmd ?? 0;
      const c = g._count._all;
      if (byMethod[m]) {
        byMethod[m].total += t;
        byMethod[m].count += c;
      }
      total.total += t;
      total.count += c;
    }
    return { id: o.id, slug: o.slug, name: o.name, byMethod, total };
  });
}

/** Online pass sales (succeeded booking payments whose money arrived in the range, i.e. booking.paidAt), by provider/method. */
export async function passSalesByProvider(scope: ReportScope, from: string, to: string = from): Promise<Record<(typeof PASS_PROVIDERS)[number], MoneyCount>> {
  const out = Object.fromEntries(PASS_PROVIDERS.map((p) => [p, zero()])) as Record<(typeof PASS_PROVIDERS)[number], MoneyCount>;
  if (!scope.full) return out;
  const grouped = await prisma.payment.groupBy({
    by: ["method"],
    where: { kind: "booking", status: "succeeded", booking: { paidAt: jmRange(from, to) } },
    _sum: { amountJmd: true },
    _count: { _all: true },
  });
  for (const g of grouped) {
    const k = g.method as (typeof PASS_PROVIDERS)[number];
    if (out[k]) out[k] = { total: g._sum.amountJmd ?? 0, count: g._count._all };
  }
  return out;
}

/** In-person top-ups (succeeded), by method. */
export async function topUpsByMethod(scope: ReportScope, from: string, to: string = from) {
  const byMethod = Object.fromEntries(TOPUP_METHODS.map((m) => [m, zero()])) as Record<(typeof TOPUP_METHODS)[number], MoneyCount>;
  const grouped = await prisma.payment.groupBy({
    by: ["method"],
    where: { kind: "top_up", status: "succeeded", createdAt: jmRange(from, to), ...(scope.outletId ? { outletId: scope.outletId } : {}) },
    _sum: { amountJmd: true },
    _count: { _all: true },
  });
  const total = zero();
  for (const g of grouped) {
    const k = g.method as (typeof TOPUP_METHODS)[number];
    const t = g._sum.amountJmd ?? 0;
    if (byMethod[k]) byMethod[k] = { total: t, count: g._count._all };
    total.total += t;
    total.count += g._count._all;
  }
  return { byMethod, total };
}

export type CreditFlow = { purchased: number; toppedUp: number; spent: number; expired: number; adjustments: number };

/**
 * Refunded credit orders are left out entirely, like outletSales does: neither their charge counts as
 * "spent" nor the refund adjustment (dedupeKey refund:<orderId>) as an adjustment. So "credits spent"
 * reconciles with "sales by method: credits".
 */
const NOT_REFUNDED_SQL = Prisma.sql`AND NOT ("type" = 'charge' AND "orderId" IS NOT NULL AND "orderId" IN (SELECT "id" FROM "Order" WHERE "status" = 'refunded'))
    AND ("dedupeKey" IS NULL OR "dedupeKey" NOT LIKE 'refund:%')`;

/** Credits loaded vs spent vs expired vs adjusted (from the ledger). Amounts are positive numbers except adjustments (signed). */
export async function creditFlow(scope: ReportScope, from: string, to: string = from): Promise<CreditFlow> {
  const r = jmRange(from, to);
  const outletFilter = scope.outletId ? Prisma.sql`AND "outletId" = ${scope.outletId}` : Prisma.empty;
  const grouped = await prisma.$queryRaw<{ type: string; total: bigint | null }[]>`
    SELECT "type"::text AS type, SUM("amount")::bigint AS total
    FROM "LedgerEntry"
    WHERE "createdAt" >= ${r.gte} AND "createdAt" < ${r.lt} ${outletFilter} ${NOT_REFUNDED_SQL}
    GROUP BY 1`;
  const get = (t: string) => Number(grouped.find((g) => g.type === t)?.total ?? 0);
  return {
    purchased: get("purchase"),
    toppedUp: get("top_up"),
    spent: 0 - get("charge"),
    expired: 0 - get("expiry"),
    adjustments: get("adjustment"),
  };
}

export type DailyCredit = { date: string; spent: number; expired: number };

/** Per-day credits spent vs expired over a range (Jamaica days). */
export async function dailyCredits(scope: ReportScope, from: string, to: string): Promise<DailyCredit[]> {
  const r = jmRange(from, to);
  const outletFilter = scope.outletId ? Prisma.sql`AND "outletId" = ${scope.outletId}` : Prisma.empty;
  const rows = await prisma.$queryRaw<{ day: Date; type: string; total: bigint }[]>`
    SELECT ${JM_DAY_SQL} AS day, "type"::text AS type, SUM("amount")::bigint AS total
    FROM "LedgerEntry"
    WHERE "createdAt" >= ${r.gte} AND "createdAt" < ${r.lt} AND "type" IN ('charge','expiry') ${outletFilter} ${NOT_REFUNDED_SQL}
    GROUP BY 1, 2`;
  const out: DailyCredit[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, spent: 0, expired: 0 });
  for (const row of rows) {
    const day = row.day.toISOString().slice(0, 10);
    const e = out.find((o) => o.date === day);
    if (!e) continue;
    if (row.type === "charge") e.spent += -Number(row.total);
    else e.expired += -Number(row.total);
  }
  return out;
}

export type DailyOutlet = { date: string; byOutlet: Record<string, number> };

/** Per-day outlet sales (excluding refunded) over a range. */
export async function dailyOutletSales(scope: ReportScope, from: string, to: string): Promise<DailyOutlet[]> {
  const r = jmRange(from, to);
  const outletFilter = scope.outletId ? Prisma.sql`AND "outletId" = ${scope.outletId}` : Prisma.empty;
  const rows = await prisma.$queryRaw<{ day: Date; outletId: string; total: bigint }[]>`
    SELECT ${JM_DAY_SQL} AS day, "outletId", SUM("totalJmd")::bigint AS total
    FROM "Order"
    WHERE "createdAt" >= ${r.gte} AND "createdAt" < ${r.lt} AND "status" <> 'refunded' ${outletFilter}
    GROUP BY 1, 2`;
  const out: DailyOutlet[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, byOutlet: {} });
  for (const row of rows) {
    const e = out.find((o) => o.date === row.day.toISOString().slice(0, 10));
    if (e) e.byOutlet[row.outletId] = (e.byOutlet[row.outletId] ?? 0) + Number(row.total);
  }
  return out;
}

/** People booked / checked in for a visit date. */
export async function peopleReport(date: string) {
  const settings = await getSettings();
  const visitDate = dateToDb(date);
  const [booked, bookingsCount, checkedIn, admitted, toArrive, byPass] = await Promise.all([
    peopleOn(date),
    prisma.booking.count({ where: { visitDate, ...capacityWhere() } }),
    prisma.booking.aggregate({
      where: { visitDate, status: "confirmed", account: { checkedInAt: { not: null } } },
      _sum: { headcount: true },
      _count: { _all: true },
    }),
    // People actually through the gate (check-in can be partial).
    prisma.account.aggregate({ where: { visitDate, checkedInAt: { not: null }, booking: { status: "confirmed" } }, _sum: { admittedCount: true } }),
    // Paid bookings nobody has checked in for yet (cancelled bookings excluded): matches Accounts "pending".
    prisma.booking.aggregate({ where: { visitDate, status: "confirmed", account: { is: { status: "pending" } } }, _sum: { headcount: true }, _count: { _all: true } }),
    prisma.booking.groupBy({ by: ["passType"], where: { visitDate, ...capacityWhere() }, _sum: { headcount: true }, _count: { _all: true } }),
  ]);
  return {
    capacity: settings.dailyCapacity,
    booked,
    bookings: bookingsCount,
    checkedInPeople: admitted._sum.admittedCount ?? 0,
    checkedInBookings: checkedIn._count._all,
    toArriveBookings: toArrive._count._all,
    toArrivePeople: toArrive._sum.headcount ?? 0,
    byPass: Object.fromEntries(byPass.map((p) => [p.passType, { people: p._sum.headcount ?? 0, bookings: p._count._all }])) as Partial<Record<"FAMILY" | "DAY" | "BEACH", { people: number; bookings: number }>>,
  };
}

/** Monday on or before `date`. */
export function weekStart(date: string): string {
  const dow = dateToDb(date).getUTCDay(); // 0 = Sunday
  return addDays(date, -((dow + 6) % 7));
}

/** Booked-people calendar: 6 weeks (Mon-Sun grid) starting with the week that contains `from`. */
export async function bookingCalendar(from: string, weeks = 6): Promise<DayAvailability[]> {
  const settings = await getSettings();
  return availabilityRange(weekStart(from), weeks * 7, settings.dailyCapacity);
}

/** Status of the credit expiry job (for the super_admin card). */
export async function expiryStatus(now: Date = new Date()) {
  const settings = await getSettings();
  const today = jmDateString(now);
  const expiresAt = creditExpiryInstant(today, settings.creditExpiryTime);
  // Cancelled bookings' accounts can never spend, so their credits aren't "outstanding".
  const todaysAccounts = await prisma.account.findMany({ where: { visitDate: dateToDb(today), booking: { status: { not: "cancelled" } } }, select: { id: true, ledgerEntries: { where: { type: "expiry" }, select: { id: true } } } });
  const ids = todaysAccounts.map((a) => a.id);
  const sums = ids.length ? await prisma.ledgerEntry.groupBy({ by: ["accountId"], where: { accountId: { in: ids } }, _sum: { amount: true } }) : [];
  const outstanding = sums.filter((s) => (s._sum.amount ?? 0) > 0);
  const expiredToday = todaysAccounts.filter((a) => a.ledgerEntries.length > 0).length;
  const lastRun = await prisma.activityLog.findFirst({ where: { action: "expiry_run" }, orderBy: { createdAt: "desc" }, include: { staff: { select: { name: true } } } });
  const pastTime = now.getTime() >= expiresAt.getTime();
  const state: "done" | "overdue" | "scheduled" = outstanding.length === 0 && (pastTime || expiredToday > 0) ? "done" : pastTime ? "overdue" : "scheduled";
  return {
    today,
    expiryTime: settings.creditExpiryTime,
    expiresAt,
    pastTime,
    state,
    accountsWithCredits: outstanding.length,
    creditsOutstanding: outstanding.reduce((s, o) => s + (o._sum.amount ?? 0), 0),
    accountsExpiredToday: expiredToday,
    lastRun: lastRun ? { at: lastRun.createdAt, by: lastRun.staff?.name ?? "Scheduled job", details: lastRun.details as Record<string, unknown> | null } : null,
  };
}

/** "Taken" headline: pass sales + outlet sales (top-ups are excluded so credits aren't counted twice). */
export function takenSummary(outlets: OutletRow[], passes: Record<(typeof PASS_PROVIDERS)[number], MoneyCount>) {
  const outlet = outlets.reduce((s, o) => s + o.total.total, 0);
  const pass = PASS_PROVIDERS.reduce((s, p) => s + passes[p].total, 0);
  return { pass, outlet, total: pass + outlet };
}

/** Everything the admin board needs, scoped to the user. */
export async function boardData(u: SessionUser, date: string) {
  const scope = reportScope(u);
  const weekFrom = addDays(date, -6);
  const lastWeekDate = addDays(date, -7);
  const [outlets, passes, topUps, creditsDay, creditsWeek, daily, dailySales, outletsLastWeek, passesLastWeek] = await Promise.all([
    outletSales(scope, date),
    passSalesByProvider(scope, date),
    topUpsByMethod(scope, date),
    creditFlow(scope, date),
    creditFlow(scope, weekFrom, date),
    dailyCredits(scope, weekFrom, date),
    dailyOutletSales(scope, weekFrom, date),
    outletSales(scope, lastWeekDate),
    passSalesByProvider(scope, lastWeekDate),
  ]);
  const taken = takenSummary(outlets, passes);
  const takenLastWeek = { date: lastWeekDate, ...takenSummary(outletsLastWeek, passesLastWeek) };
  const people = scope.full ? await peopleReport(date) : null;
  const calendar = scope.full ? await bookingCalendar(date) : null;

  const methodTotals: Record<PayMethod, number> = { credits: 0, card: 0, lynk: 0, wipay: 0, cash: 0, comp: 0, offline: 0 };
  for (const o of outlets) for (const m of OUTLET_METHODS) methodTotals[m] += o.byMethod[m].total;
  methodTotals.wipay += passes.wipay.total;
  methodTotals.lynk += passes.lynk.total;
  methodTotals.offline += passes.offline.total;

  return { scope, date, people, outlets, passes, topUps, creditsDay, creditsWeek, daily, dailySales, calendar, methodTotals, taken, takenLastWeek };
}

// ---------------------------------------------------------------- Activity & scan log filters

export const ACTIVITY_ACTIONS = [
  "top_up",
  "charge",
  "sale",
  "refund",
  "adjustment",
  "check_in",
  "offline_double_admit",
  "offline_double_admit_ack",
  "wristband_link",
  "wristband_deactivate",
  "booking_create",
  "booking_cancel",
  "booking_paid",
  "booking_refund",
  "refund_failed",
  "booking_email_resend",
  "wristband_generate",
  "settings_update",
  "staff_create",
  "staff_update",
  "menu_update",
  "expiry_run",
] as const;

/** Every ScanResult the scan log can hold (typed against ScanResult so new results can't be forgotten). */
export const SCAN_RESULTS = [
  "ok",
  "bad_format",
  "bad_signature",
  "not_found",
  "unlinked",
  "not_yet_valid",
  "expired",
  "cancelled",
  "not_checked_in",
  "already_checked_in",
  "deactivated",
  "rate_limited",
  "insufficient_funds",
  "credits_expired",
] as const satisfies readonly ScanResult[];

export const SCAN_ACTIONS = ["gate_lookup", "check_in", "pos_lookup", "charge", "top_up", "link_wristband", "public_view"] as const;

const METHODS: PayMethod[] = ["credits", "card", "lynk", "wipay", "cash", "comp", "offline"];

export type LogFilters = {
  from: string;
  to: string;
  action?: string;
  result?: string;
  staffId?: string;
  outletId?: string;
  method?: PayMethod;
  q?: string;
  page: number;
};

type Params = Record<string, string | string[] | undefined> | URLSearchParams;

function getParam(p: Params, k: string): string | undefined {
  const v = p instanceof URLSearchParams ? p.get(k) ?? undefined : p[k];
  const s = Array.isArray(v) ? v[0] : v;
  const t = s?.trim();
  return t ? t.slice(0, 100) : undefined;
}

/** Parse + validate filter params (whitelists only; anything unknown is dropped). Default: last 7 days. */
export function parseLogFilters(p: Params): LogFilters {
  const today = jmDateString();
  let from = getParam(p, "from");
  let to = getParam(p, "to");
  if (!from || !isDateString(from)) from = addDays(today, -6);
  if (!to || !isDateString(to)) to = today;
  if (from > to) [from, to] = [to, from];
  // Cap the window at a year.
  if (from < addDays(to, -366)) from = addDays(to, -366);
  const action = getParam(p, "action");
  const result = getParam(p, "result");
  const method = getParam(p, "method");
  const staffId = getParam(p, "staff");
  const outletId = getParam(p, "outlet");
  const page = Math.max(1, Math.min(10_000, Number(getParam(p, "page")) || 1));
  return {
    from,
    to,
    action: action && ([...ACTIVITY_ACTIONS, ...SCAN_ACTIONS] as readonly string[]).includes(action) ? action : undefined,
    result: result && (SCAN_RESULTS as readonly string[]).includes(result) ? result : undefined,
    method: method && METHODS.includes(method as PayMethod) ? (method as PayMethod) : undefined,
    staffId: staffId && /^[a-z0-9]{10,40}$/i.test(staffId) ? staffId : undefined,
    outletId: outletId && /^[a-z0-9]{10,40}$/i.test(outletId) ? outletId : undefined,
    q: getParam(p, "q"),
    page,
  };
}

/** Same filters as a query string (for pagination / export links). */
export function filtersToQuery(f: LogFilters, extra: Record<string, string | number | undefined> = {}): string {
  const sp = new URLSearchParams();
  sp.set("from", f.from);
  sp.set("to", f.to);
  if (f.action) sp.set("action", f.action);
  if (f.result) sp.set("result", f.result);
  if (f.method) sp.set("method", f.method);
  if (f.staffId) sp.set("staff", f.staffId);
  if (f.outletId) sp.set("outlet", f.outletId);
  if (f.q) sp.set("q", f.q);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") sp.set(k, String(v));
  return sp.toString();
}

function bookingSearch(q: string): Prisma.BookingWhereInput {
  return {
    OR: [
      { ref: { contains: q.toUpperCase() } },
      { customerName: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
    ],
  };
}

/** Prisma where-clause for the activity log, with the user's outlet scope enforced. */
export async function activityWhere(u: SessionUser, f: LogFilters): Promise<Prisma.ActivityLogWhereInput> {
  const scope = reportScope(u);
  const and: Prisma.ActivityLogWhereInput[] = [{ createdAt: jmRange(f.from, f.to) }];
  if (scope.outletId) and.push({ outletId: scope.outletId });
  else if (f.outletId) and.push({ outletId: f.outletId });
  if (f.action) and.push({ action: f.action });
  if (f.method) and.push({ method: f.method });
  if (f.staffId) and.push({ staffId: f.staffId });
  if (f.q) {
    const bookings = await prisma.booking.findMany({ where: bookingSearch(f.q), select: { id: true }, take: 500 });
    const ids = bookings.map((b) => b.id);
    and.push({ OR: [{ bookingId: { in: ids } }, { account: { bookingId: { in: ids } } }, { accountId: f.q }, { bookingId: f.q }] });
  }
  return { AND: and };
}

export async function scanWhere(u: SessionUser, f: LogFilters): Promise<Prisma.ScanLogWhereInput> {
  const scope = reportScope(u);
  const and: Prisma.ScanLogWhereInput[] = [{ createdAt: jmRange(f.from, f.to) }];
  if (scope.outletId) and.push({ outletId: scope.outletId });
  else if (f.outletId) and.push({ outletId: f.outletId });
  if (f.action && (SCAN_ACTIONS as readonly string[]).includes(f.action)) and.push({ action: f.action });
  if (f.result) and.push({ result: f.result });
  if (f.staffId) and.push({ staffId: f.staffId });
  if (f.q) {
    and.push({ OR: [{ account: { booking: bookingSearch(f.q) } }, { deviceId: f.q }, { accountId: f.q }] });
  }
  return { AND: and };
}

export const LOG_PAGE_SIZE = 50;
export const EXPORT_MAX_ROWS = 20_000;

export type ActivityRow = Awaited<ReturnType<typeof fetchActivity>>["rows"][number];

/** Activity rows with staff/outlet/account/booking resolved. take=null means export (capped). */
export async function fetchActivity(u: SessionUser, f: LogFilters, opts: { all?: boolean } = {}) {
  const where = await activityWhere(u, f);
  const [total, rows] = await Promise.all([
    prisma.activityLog.count({ where }),
    prisma.activityLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: opts.all ? 0 : (f.page - 1) * LOG_PAGE_SIZE,
      take: opts.all ? EXPORT_MAX_ROWS : LOG_PAGE_SIZE,
      include: {
        staff: { select: { id: true, name: true } },
        outlet: { select: { id: true, name: true, slug: true } },
        account: { select: { id: true, booking: { select: { id: true, ref: true, customerName: true } } } },
      },
    }),
  ]);
  // Rows with only a bookingId (booking_create/cancel/paid) — resolve the booking separately.
  const missing = [...new Set(rows.filter((r) => r.bookingId && !r.account).map((r) => r.bookingId!))];
  const bookings = missing.length
    ? await prisma.booking.findMany({ where: { id: { in: missing } }, select: { id: true, ref: true, customerName: true, account: { select: { id: true } } } })
    : [];
  const bmap = new Map(bookings.map((b) => [b.id, b]));
  const ctx: DetailsContext = rows.some((r) => r.action === "staff_update")
    ? { outlets: Object.fromEntries((await prisma.outlet.findMany({ select: { id: true, name: true } })).map((o) => [o.id, o.name])) }
    : {};
  return {
    total,
    rows: rows.map((r) => {
      const b = r.account?.booking ?? (r.bookingId ? bmap.get(r.bookingId) : undefined);
      const accountId = r.accountId ?? (r.bookingId ? bmap.get(r.bookingId)?.account?.id : undefined) ?? null;
      return {
        id: r.id,
        createdAt: r.createdAt,
        action: r.action,
        staffName: r.staff?.name ?? null,
        outletName: r.outlet?.name ?? null,
        outletSlug: r.outlet?.slug ?? null,
        accountId,
        bookingId: b?.id ?? r.bookingId ?? null,
        bookingRef: b?.ref ?? null,
        customerName: b?.customerName ?? null,
        amountJmd: r.amountJmd,
        method: r.method,
        deviceId: r.deviceId,
        details: summarizeDetails(r.details, r.action, ctx),
      };
    }),
  };
}

export async function fetchScans(u: SessionUser, f: LogFilters, opts: { all?: boolean } = {}) {
  const where = await scanWhere(u, f);
  const [total, rows] = await Promise.all([
    prisma.scanLog.count({ where }),
    prisma.scanLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: opts.all ? 0 : (f.page - 1) * LOG_PAGE_SIZE,
      take: opts.all ? EXPORT_MAX_ROWS : LOG_PAGE_SIZE,
      include: {
        staff: { select: { name: true } },
        outlet: { select: { name: true } },
        account: { select: { id: true, booking: { select: { id: true, ref: true, customerName: true } } } },
      },
    }),
  ]);
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      action: r.action,
      kind: r.kind,
      result: r.result,
      staffName: r.staff?.name ?? null,
      outletName: r.outlet?.name ?? null,
      location: r.location,
      deviceId: r.deviceId,
      ip: r.ip,
      codePrefix: r.codePrefix,
      accountId: r.account?.id ?? null,
      bookingId: r.account?.booking.id ?? null,
      bookingRef: r.account?.booking.ref ?? null,
      customerName: r.account?.booking.customerName ?? null,
    })),
  };
}

/** One-line human summary of the JSON details column (see activity-format.ts). */
export function summarizeDetails(d: Prisma.JsonValue | null, action = "", ctx: DetailsContext = {}): string {
  return formatActivityDetails(action, d, ctx);
}

// ---------------------------------------------------------------- CSV

/** Escape one CSV cell. Strings starting with = + - @ (or tab/CR) get a leading ' to block formula injection. */
export function csvCell(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
