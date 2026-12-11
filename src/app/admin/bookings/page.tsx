import Link from "next/link";
import type { BookingSource, BookingStatus, PassType, Prisma } from "@prisma/client";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isExpiredUnpaid, refundDueJmd } from "@/lib/bookings";
import { getSettings } from "@/lib/settings";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES } from "@/lib/passes";
import { ADMIN_ROLES } from "@/lib/roles";
import { dateToDb, dbToDate, formatJmDate, formatJmDateTime, formatJmTime, isDateString, jmDateString } from "@/lib/time";
import { CardItem, CardList, EmptyState, FField, FilterBar, METHOD_LABELS, PageHead, Pager, StatusPill, Table, inputCls, sp } from "@/components/admin/manage/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bookings · Admin" };

const PER_PAGE = 50;
const STATUSES: BookingStatus[] = ["confirmed", "pending_payment", "payment_failed", "cancelled"];
const SOURCES: BookingSource[] = ["online", "comp", "paid_offline"];
const PASSES: PassType[] = ["FAMILY", "DAY", "BEACH"];
/** Arrival chips. "expected" = confirmed and not yet checked in at the gate. */
const SHOWS = [
  { id: "all", label: "All" },
  { id: "confirmed", label: "Confirmed" },
  { id: "expected", label: "Expected" },
  { id: "arrived", label: "Arrived" },
  { id: "failed", label: "Failed / cancelled" },
] as const;
type Show = (typeof SHOWS)[number]["id"];

export default async function BookingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePageUser(ADMIN_ROLES);
  const p = await searchParams;
  const q = sp(p.q);
  const date = sp(p.date);
  const when = sp(p.when) ?? "upcoming";
  const status = STATUSES.find((s) => s === sp(p.status));
  const pass = PASSES.find((s) => s === sp(p.pass));
  const source = SOURCES.find((s) => s === sp(p.source));
  const page = Math.max(1, Math.min(1000, Number(sp(p.page)) || 1));
  const show: Show = SHOWS.find((s) => s.id === sp(p.show))?.id ?? "all";
  const today = jmDateString();

  const where: Prisma.BookingWhereInput = {};
  const and: Prisma.BookingWhereInput[] = [];
  if (show === "confirmed") and.push({ status: "confirmed" });
  if (show === "expected") and.push({ status: "confirmed", OR: [{ account: { is: null } }, { account: { is: { checkedInAt: null } } }] });
  if (show === "arrived") and.push({ account: { is: { checkedInAt: { not: null } } } });
  if (show === "failed") and.push({ status: { in: ["payment_failed", "cancelled"] } });
  if (date && isDateString(date)) where.visitDate = dateToDb(date);
  else if (when === "today") where.visitDate = dateToDb(today);
  else if (when === "upcoming") where.visitDate = { gte: dateToDb(today) };
  else if (when === "past") where.visitDate = { lt: dateToDb(today) };
  if (status) where.status = status;
  if (pass) where.passType = pass;
  if (source) where.source = source;
  if (q) {
    where.OR = [
      { customerName: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      { ref: { contains: q.toUpperCase() } },
      { phone: { contains: q } },
      { payments: { some: { providerRef: { contains: q } } } },
    ];
  }
  if (and.length) where.AND = and;

  const [total, rows, people] = await Promise.all([
    prisma.booking.count({ where }),
    prisma.booking.findMany({
      where,
      orderBy: when === "past" ? [{ visitDate: "desc" }, { createdAt: "desc" }] : [{ visitDate: "asc" }, { createdAt: "asc" }],
      skip: (page - 1) * PER_PAGE,
      take: PER_PAGE,
      include: { payments: { orderBy: { createdAt: "desc" } }, account: { select: { id: true, status: true, checkedInAt: true } } },
    }),
    prisma.booking.aggregate({ where: { ...where, status: "confirmed" }, _sum: { headcount: true, amountJmd: true } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const { holdMinutes } = await getSettings();

  const filterParams = { q, date, when: when === "upcoming" ? undefined : when, status, pass, source };
  const activeFilters = [
    date && isDateString(date) ? formatJmDate(date, { weekday: "short", day: "numeric", month: "short" }) : null,
    !date && when !== "upcoming" ? ({ today: "Today only", past: "Past", all: "All dates" } as Record<string, string>)[when] ?? null : null,
    status ? status.replace(/_/g, " ") : null,
    pass ? PASS_NAMES[pass] : null,
    source ? source.replace(/_/g, " ") : null,
  ].filter((x): x is string => !!x);
  const chipHref = (id: Show) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...filterParams, show: id === "all" ? undefined : id })) if (v) u.set(k, v);
    const s = u.toString();
    return `/admin/bookings${s ? `?${s}` : ""}`;
  };
  const clearHref = date && isDateString(date) ? `/admin/bookings?date=${date}` : "/admin/bookings";
  const empty =
    rows.length === 0 ? (
      <EmptyState noun="bookings" q={q} filters={[...activeFilters, ...(show !== "all" ? [SHOWS.find((s) => s.id === show)!.label] : [])]} clearHref={clearHref} />
    ) : null;
  const arrival = (b: (typeof rows)[number]) =>
    b.account?.checkedInAt ? (
      <span className="whitespace-nowrap font-extrabold text-teal">✓ {formatJmTime(b.account.checkedInAt)}</span>
    ) : b.status === "confirmed" ? (
      <span className="whitespace-nowrap font-bold text-ink/60">Expected</span>
    ) : (
      <span className="text-ink/40">—</span>
    );
  const statusCell = (b: (typeof rows)[number]) => (
    <>
      <StatusPill status={isExpiredUnpaid(b, holdMinutes) ? "expired_unpaid" : b.status} />
      {refundDueJmd(b.payments) > 0 && (
        <div className="mt-1">
          <StatusPill status="refund_due" label={`Refund due ${formatJmd(refundDueJmd(b.payments))}`} />
        </div>
      )}
    </>
  );

  return (
    <div>
      <PageHead kicker="Passes & guest lists" title="Bookings">
        <Link href="/admin/bookings/new" className="poster-btn bg-coral text-white">
          + New manual booking
        </Link>
      </PageHead>

      <FilterBar action="/admin/bookings" active={activeFilters.length + (q ? 1 : 0)}>
        <FField label="Search name, email, ref, phone" className="min-w-56 flex-1">
          <input name="q" defaultValue={q} className={inputCls} placeholder="e.g. Campbell or SBI-7K3Q" />
        </FField>
        <FField label="Visit date">
          <input type="date" name="date" defaultValue={date} className={inputCls} />
        </FField>
        <FField label="When">
          <select name="when" defaultValue={when} className={inputCls}>
            <option value="upcoming">Today & upcoming</option>
            <option value="today">Today only</option>
            <option value="past">Past</option>
            <option value="all">All dates</option>
          </select>
        </FField>
        <FField label="Status">
          <select name="status" defaultValue={status ?? ""} className={inputCls}>
            <option value="">Any</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace("_", " ")}
              </option>
            ))}
          </select>
        </FField>
        <FField label="Pass">
          <select name="pass" defaultValue={pass ?? ""} className={inputCls}>
            <option value="">Any</option>
            {PASSES.map((s) => (
              <option key={s} value={s}>
                {PASS_NAMES[s]}
              </option>
            ))}
          </select>
        </FField>
        <FField label="Source">
          <select name="source" defaultValue={source ?? ""} className={inputCls}>
            <option value="">Any</option>
            <option value="online">Online</option>
            <option value="comp">Comp</option>
            <option value="paid_offline">Paid offline</option>
          </select>
        </FField>
      </FilterBar>

      <nav aria-label="Arrival filter" className="mb-3 flex flex-wrap gap-2">
        {SHOWS.map((s) => (
          <Link
            key={s.id}
            href={chipHref(s.id)}
            aria-current={show === s.id ? "page" : undefined}
            data-testid={`show-${s.id}`}
            className={`inline-flex min-h-11 items-center border-[3px] border-ink px-3 text-sm font-extrabold uppercase tracking-wider ${show === s.id ? "bg-ink text-sun" : "bg-white text-ink hover:bg-sun"}`}
          >
            {s.label}
          </Link>
        ))}
      </nav>

      <p className="mb-3 text-sm font-bold">
        {total} booking{total === 1 ? "" : "s"} · confirmed: {people._sum.headcount ?? 0} people · {formatJmd(people._sum.amountJmd ?? 0)}
        {date && isDateString(date) ? ` · ${formatJmDate(date)}` : ""}
      </p>

      <CardList empty={empty}>
        {rows.map((b) => (
          <CardItem key={b.id}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Link href={`/admin/bookings/${b.id}`} className="font-bold text-teal underline">
                  {b.customerName}
                </Link>
                <div className="font-mono text-xs font-bold">{b.ref}</div>
              </div>
              <div className="shrink-0 text-right">{statusCell(b)}</div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold">
              <span>{formatJmDate(dbToDate(b.visitDate), { weekday: "short", day: "numeric", month: "short" })}</span>
              <span>
                {PASS_NAMES[b.passType]} · {b.headcount} {b.headcount === 1 ? "person" : "people"}
              </span>
              <span>{formatJmd(b.amountJmd)}</span>
              <span className="ml-auto">{arrival(b)}</span>
            </div>
          </CardItem>
        ))}
      </CardList>

      <Table head={["Ref", "Visit", "Guest", "Pass", "People", "Amount", "Payment", "Source", "Arrived", "Status"]} empty={empty} desktopOnly>
        {rows.map((b) => {
          const pay = b.payments.find((x) => x.status === "succeeded" || x.status === "refunded") ?? b.payments[0];
          return (
            <tr key={b.id}>
              <td>
                <Link href={`/admin/bookings/${b.id}`} className="whitespace-nowrap font-mono font-bold text-teal underline">
                  {b.ref}
                </Link>
              </td>
              <td className="whitespace-nowrap">{formatJmDate(dbToDate(b.visitDate), { weekday: "short", day: "numeric", month: "short" })}</td>
              <td>
                <div className="font-bold">{b.customerName}</div>
                <div className="text-xs text-ink/70">{b.email.endsWith("@noemail.local") ? "no email" : b.email}</div>
              </td>
              <td className="whitespace-nowrap">{PASS_NAMES[b.passType]}</td>
              <td className="text-center font-display text-xl">
                {b.headcount}
                {b.passType === "BEACH" && (
                  <div className="font-sans text-[10px] font-bold text-ink/60">
                    {b.adults}A · {b.children}C
                  </div>
                )}
              </td>
              <td className="whitespace-nowrap font-bold">{formatJmd(b.amountJmd)}</td>
              <td className="whitespace-nowrap text-xs font-bold" title={pay ? `${pay.provider}${pay.providerRef ? ` · ${pay.providerRef}` : ""}` : undefined}>
                {pay ? (METHOD_LABELS[pay.method] ?? pay.method) : "—"}
              </td>
              <td>
                <StatusPill status={b.source} />
              </td>
              <td className="text-sm" data-testid="arrived-cell">
                {arrival(b)}
              </td>
              <td>
                {statusCell(b)}
                <div className="mt-1 text-[10px] text-ink/60">{formatJmDateTime(b.createdAt)}</div>
              </td>
            </tr>
          );
        })}
      </Table>
      <Pager page={page} pages={pages} base="/admin/bookings" params={{ q, date, when, status, pass, source, show: show === "all" ? undefined : show }} />
    </div>
  );
}
