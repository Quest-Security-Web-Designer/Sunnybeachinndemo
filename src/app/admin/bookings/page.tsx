import Link from "next/link";
import type { BookingSource, BookingStatus, PassType, Prisma } from "@prisma/client";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES } from "@/lib/passes";
import { ADMIN_ROLES } from "@/lib/roles";
import { dateToDb, dbToDate, formatJmDate, formatJmDateTime, isDateString, jmDateString } from "@/lib/time";
import { FField, FilterBar, METHOD_LABELS, PageHead, Pager, StatusPill, Table, inputCls, sp } from "@/components/admin/manage/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bookings · Admin" };

const PER_PAGE = 50;
const STATUSES: BookingStatus[] = ["confirmed", "pending_payment", "payment_failed", "cancelled"];
const SOURCES: BookingSource[] = ["online", "comp", "paid_offline"];
const PASSES: PassType[] = ["FAMILY", "DAY", "BEACH"];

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
  const today = jmDateString();

  const where: Prisma.BookingWhereInput = {};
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

  const [total, rows, people] = await Promise.all([
    prisma.booking.count({ where }),
    prisma.booking.findMany({
      where,
      orderBy: when === "past" ? [{ visitDate: "desc" }, { createdAt: "desc" }] : [{ visitDate: "asc" }, { createdAt: "asc" }],
      skip: (page - 1) * PER_PAGE,
      take: PER_PAGE,
      include: { payments: { orderBy: { createdAt: "desc" } }, account: { select: { id: true, status: true } } },
    }),
    prisma.booking.aggregate({ where: { ...where, status: "confirmed" }, _sum: { headcount: true, amountJmd: true } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));

  return (
    <div>
      <PageHead kicker="Passes & guest lists" title="Bookings">
        <Link href="/admin/bookings/new" className="poster-btn bg-coral text-white">
          + New manual booking
        </Link>
      </PageHead>

      <FilterBar action="/admin/bookings">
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

      <p className="mb-3 text-sm font-bold">
        {total} booking{total === 1 ? "" : "s"} · confirmed: {people._sum.headcount ?? 0} people · {formatJmd(people._sum.amountJmd ?? 0)}
        {date && isDateString(date) ? ` · ${formatJmDate(date)}` : ""}
      </p>

      <Table head={["Ref", "Visit", "Guest", "Pass", "People", "Amount", "Payment", "Source", "Status"]} empty={rows.length === 0}>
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
              <td className="text-xs">
                {pay ? (
                  <>
                    <div className="font-bold">{METHOD_LABELS[pay.method] ?? pay.method}</div>
                    <div className="text-ink/70">
                      {pay.provider}
                      {pay.providerRef ? ` · ${pay.providerRef}` : ""}
                    </div>
                  </>
                ) : (
                  "—"
                )}
              </td>
              <td>
                <StatusPill status={b.source} />
              </td>
              <td>
                <StatusPill status={b.status} />
                <div className="mt-1 text-[10px] text-ink/60">{formatJmDateTime(b.createdAt)}</div>
              </td>
            </tr>
          );
        })}
      </Table>
      <Pager page={page} pages={pages} base="/admin/bookings" params={{ q, date, when, status, pass, source }} />
    </div>
  );
}
