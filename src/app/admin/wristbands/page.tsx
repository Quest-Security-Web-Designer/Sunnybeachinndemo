import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ADMIN_ROLES } from "@/lib/roles";
import { dbToDate, formatJmDate, formatJmDateTime } from "@/lib/time";
import { EmptyState, FField, FilterBar, PageHead, Pager, Stat, StatusPill, Table, inputCls, sp } from "@/components/admin/manage/ui";
import { GenerateWristbands } from "@/components/admin/manage/WristbandTools";
import { DeactivateBandButton } from "@/components/admin/manage/AccountActions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Wristbands · Admin" };

const PER_PAGE = 60;

export default async function WristbandsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePageUser(ADMIN_ROLES);
  const p = await searchParams;
  const q = sp(p.q);
  const state = ["free", "linked", "deactivated"].find((s) => s === sp(p.state));
  const page = Math.max(1, Math.min(1000, Number(sp(p.page)) || 1));

  const where: Prisma.WristbandWhereInput = {};
  if (state === "free") Object.assign(where, { active: true, accountId: null });
  if (state === "linked") Object.assign(where, { active: true, accountId: { not: null } });
  if (state === "deactivated") where.active = false;
  if (q) {
    where.OR = [
      { code: { contains: q } },
      { label: { contains: q, mode: "insensitive" } },
      { account: { booking: { OR: [{ customerName: { contains: q, mode: "insensitive" } }, { ref: { contains: q.toUpperCase() } }] } } },
    ];
  }

  const [free, linked, deactivated, total, rows] = await Promise.all([
    prisma.wristband.count({ where: { active: true, accountId: null } }),
    prisma.wristband.count({ where: { active: true, accountId: { not: null } } }),
    prisma.wristband.count({ where: { active: false } }),
    prisma.wristband.count({ where }),
    prisma.wristband.findMany({
      where,
      orderBy: [{ linkedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      skip: (page - 1) * PER_PAGE,
      take: PER_PAGE,
      include: { account: { select: { id: true, visitDate: true, status: true, booking: { select: { customerName: true, ref: true } } } } },
    }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));

  return (
    <div>
      <PageHead kicker="Pre-printed band pool" title="Wristbands">
        <Link href="/admin/wristbands/print" className="poster-btn bg-ink text-sun">
          Print unlinked codes
        </Link>
      </PageHead>

      <div className="mb-6 grid items-start gap-4 sm:grid-cols-3 lg:grid-cols-4">
        <Stat label="Free (unlinked)" value={free} tone="sun" />
        <Stat label="Linked to guests" value={linked} tone="turquoise" />
        <Stat label="Deactivated" value={deactivated} tone="coral" />
        <GenerateWristbands />
      </div>

      <FilterBar action="/admin/wristbands">
        <FField label="Search code, label, guest, ref" className="min-w-56 flex-1">
          <input name="q" defaultValue={q} className={inputCls} />
        </FField>
        <FField label="State">
          <select name="state" defaultValue={state ?? ""} className={inputCls}>
            <option value="">Any</option>
            <option value="free">Free</option>
            <option value="linked">Linked</option>
            <option value="deactivated">Deactivated</option>
          </select>
        </FField>
      </FilterBar>

      <Table
        head={["Code", "State", "Label", "Guest", "Visit", "Linked", ""]}
        empty={rows.length === 0 ? <EmptyState noun="wristbands" q={q} filters={state ? [state] : []} clearHref="/admin/wristbands" /> : null}
      >
        {rows.map((w) => {
          const st = !w.active ? "deactivated" : w.accountId ? "linked" : "free";
          return (
            <tr key={w.id}>
              <td className="whitespace-nowrap" title={w.code}>
                <span className="font-mono text-base font-extrabold tracking-wider">{w.code.slice(5, 13)}</span>
              </td>
              <td>
                <StatusPill status={st} />
              </td>
              <td>{w.label ?? "—"}</td>
              <td>
                {w.account ? (
                  <Link className="font-bold text-teal underline" href={`/admin/accounts/${w.account.id}`}>
                    {w.account.booking.customerName}
                  </Link>
                ) : (
                  "—"
                )}
                {w.account && <div className="font-mono text-[10px]">{w.account.booking.ref}</div>}
              </td>
              <td className="whitespace-nowrap">{w.account ? formatJmDate(dbToDate(w.account.visitDate), { day: "numeric", month: "short" }) : "—"}</td>
              <td className="whitespace-nowrap text-xs">{w.linkedAt ? formatJmDateTime(w.linkedAt) : w.deactivatedAt ? `off ${formatJmDateTime(w.deactivatedAt)}` : "—"}</td>
              <td>{w.active && <DeactivateBandButton wristbandId={w.id} label="this wristband" quiet />}</td>
            </tr>
          );
        })}
      </Table>
      <Pager page={page} pages={pages} base="/admin/wristbands" params={{ q, state }} />
    </div>
  );
}
