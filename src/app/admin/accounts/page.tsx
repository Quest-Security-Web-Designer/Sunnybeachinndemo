import Link from "next/link";
import type { AccountStatus, PassType, Prisma } from "@prisma/client";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getBalances } from "@/lib/ledger";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES } from "@/lib/passes";
import { ADMIN_ROLES } from "@/lib/roles";
import { dateToDb, dbToDate, formatJmDate, formatJmDateTime, isDateString, jmDateString } from "@/lib/time";
import { FField, FilterBar, PageHead, Pager, StatusPill, Table, inputCls, sp } from "@/components/admin/manage/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Guest accounts · Admin" };

const PER_PAGE = 60;
const STATUSES: AccountStatus[] = ["pending", "checked_in", "expired"];
const PASSES: PassType[] = ["FAMILY", "DAY", "BEACH"];

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePageUser(ADMIN_ROLES);
  const p = await searchParams;
  const q = sp(p.q);
  const today = jmDateString();
  const anyDate = sp(p.all) === "1";
  const rawDate = sp(p.date);
  const date = rawDate && isDateString(rawDate) ? rawDate : today;
  const status = STATUSES.find((s) => s === sp(p.status));
  const pass = PASSES.find((s) => s === sp(p.pass));
  const page = Math.max(1, Math.min(1000, Number(sp(p.page)) || 1));

  const where: Prisma.AccountWhereInput = {};
  if (!anyDate) where.visitDate = dateToDb(date);
  if (status) where.status = status;
  const bw: Prisma.BookingWhereInput = {};
  if (pass) bw.passType = pass;
  if (q) {
    bw.OR = [{ customerName: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }, { ref: { contains: q.toUpperCase() } }, { phone: { contains: q } }];
  }
  if (Object.keys(bw).length) where.booking = bw;

  const [total, rows, counts] = await Promise.all([
    prisma.account.count({ where }),
    prisma.account.findMany({
      where,
      orderBy: anyDate ? [{ visitDate: "desc" }, { createdAt: "desc" }] : [{ status: "asc" }, { createdAt: "asc" }],
      skip: (page - 1) * PER_PAGE,
      take: PER_PAGE,
      include: { booking: true, _count: { select: { wristbands: { where: { active: true } } } } },
    }),
    anyDate ? Promise.resolve([]) : prisma.account.groupBy({ by: ["status"], where: { visitDate: dateToDb(date) }, _count: { _all: true } }),
  ]);
  const balances = await getBalances(rows.map((r) => r.id));
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const c = Object.fromEntries(counts.map((x) => [x.status, x._count._all])) as Partial<Record<AccountStatus, number>>;

  return (
    <div>
      <PageHead kicker="Guest credit accounts" title="Accounts">
        <Link href="/admin/staff" className="poster-btn bg-white text-ink">
          Staff accounts →
        </Link>
      </PageHead>

      <FilterBar action="/admin/accounts">
        <FField label="Search name, ref, email, phone" className="min-w-56 flex-1">
          <input name="q" defaultValue={q} className={inputCls} placeholder="e.g. Campbell" />
        </FField>
        <FField label="Visit date">
          <input type="date" name="date" defaultValue={anyDate ? "" : date} className={inputCls} />
        </FField>
        <label className="flex items-center gap-2 self-center pt-4 text-sm font-extrabold uppercase">
          <input type="checkbox" name="all" value="1" defaultChecked={anyDate} className="size-5 accent-coral" /> Any date
        </label>
        <FField label="Status">
          <select name="status" defaultValue={status ?? ""} className={inputCls}>
            <option value="">Any</option>
            <option value="pending">Pending</option>
            <option value="checked_in">Checked in</option>
            <option value="expired">Expired</option>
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
      </FilterBar>

      <p className="mb-3 text-sm font-bold">
        {anyDate ? "All dates" : formatJmDate(date)}
        {date === today && !anyDate ? " (today)" : ""} · {total} account{total === 1 ? "" : "s"}
        {!anyDate && ` · ${c.checked_in ?? 0} checked in · ${c.pending ?? 0} pending · ${c.expired ?? 0} expired`}
      </p>

      <Table head={["Guest", "Ref", "Visit", "Pass", "People", "Status", "Balance", "Bands", ""]} empty={rows.length === 0}>
        {rows.map((a) => (
          <tr key={a.id}>
            <td>
              <Link href={`/admin/accounts/${a.id}`} className="font-bold text-teal underline">
                {a.booking.customerName}
              </Link>
              {a.booking.status === "cancelled" && <div className="text-xs font-extrabold uppercase text-chili">Booking cancelled</div>}
            </td>
            <td className="font-mono text-xs font-bold">{a.booking.ref}</td>
            <td className="whitespace-nowrap">{formatJmDate(dbToDate(a.visitDate), { weekday: "short", day: "numeric", month: "short" })}</td>
            <td className="whitespace-nowrap">{PASS_NAMES[a.booking.passType]}</td>
            <td className="text-center font-display text-xl">{a.booking.headcount}</td>
            <td>
              <StatusPill status={a.status} />
              {a.checkedInAt && <div className="mt-1 text-[10px] text-ink/60">{formatJmDateTime(a.checkedInAt)}</div>}
            </td>
            <td className="whitespace-nowrap font-display text-xl">{formatJmd(balances.get(a.id) ?? 0)}</td>
            <td className="text-center font-bold">{a._count.wristbands}</td>
            <td>
              <Link href={`/admin/accounts/${a.id}`} className="whitespace-nowrap border-2 border-ink bg-sun px-2 py-1 text-xs font-extrabold uppercase">
                Open
              </Link>
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={page} pages={pages} base="/admin/accounts" params={{ q, date: anyDate ? undefined : date, all: anyDate ? "1" : undefined, status, pass }} />
    </div>
  );
}
