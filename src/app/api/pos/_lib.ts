import "server-only";
import type { Outlet } from "@prisma/client";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/auth";
import { canUseOutlet, type SessionUser } from "@/lib/roles";
import { PASS_NAMES } from "@/lib/passes";
import type { AccountSummary } from "@/lib/scan";
import { jmDateString, jmInstant } from "@/lib/time";
import type { PosAccount, PosMenuItem, PosSummary } from "@/components/pos/types";

/** Resolve the outlet from the DB (by id or slug) and enforce outlet scope for this staff member. */
export async function posOutlet(staff: SessionUser, by: { id?: string; slug?: string }): Promise<Outlet> {
  const outlet = by.id
    ? await prisma.outlet.findUnique({ where: { id: by.id } })
    : by.slug
      ? await prisma.outlet.findUnique({ where: { slug: by.slug } })
      : null;
  if (!outlet || !outlet.active) throw new HttpError(404, "Outlet not found.");
  if (!canUseOutlet(staff, outlet.id)) throw new HttpError(403, "You can't use this outlet's till.");
  return outlet;
}

export async function posMenu(outletId: string): Promise<PosMenuItem[]> {
  const items = await prisma.menuItem.findMany({
    where: { outletId, active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, category: true, priceJmd: true, is18Plus: true },
  });
  return items;
}

/** Only what the till needs to show. Never the full wristband list or codes. */
export function posAccount(a: AccountSummary): PosAccount {
  const band = a.wristbandId ? a.wristbands.find((w) => w.id === a.wristbandId) : null;
  return {
    name: a.name,
    bookingRef: a.bookingRef,
    passType: a.passType,
    passName: PASS_NAMES[a.passType],
    headcount: a.headcount,
    status: a.status,
    balance: a.balance,
    creditsExpireAt: a.creditsExpireAt,
    creditsExpired: a.creditsExpired,
    via: a.via,
    bandLabel: band ? band.label ?? `Band …${band.codeTail}` : null,
  };
}

/** Today's (Jamaica date) takings at an outlet, from succeeded Payment rows. */
export async function posSummary(outletId: string, staffId: string): Promise<PosSummary> {
  const today = jmDateString();
  const since = jmInstant(today, "00:00");
  const where = { outletId, createdAt: { gte: since }, status: "succeeded" as const, kind: { in: ["order" as const, "top_up" as const] } };
  const [all, mine] = await Promise.all([
    prisma.payment.groupBy({ by: ["kind", "method"], where, _count: { _all: true }, _sum: { amountJmd: true } }),
    prisma.payment.groupBy({ by: ["kind"], where: { ...where, staffId }, _count: { _all: true }, _sum: { amountJmd: true } }),
  ]);
  const empty = () => ({ count: 0, totalJmd: 0, byMethod: {} as Record<string, { count: number; totalJmd: number }> });
  const sales = empty();
  const topUps = empty();
  for (const g of all) {
    const bucket = g.kind === "order" ? sales : topUps;
    const c = g._count._all;
    const t = g._sum.amountJmd ?? 0;
    bucket.count += c;
    bucket.totalJmd += t;
    const m = (bucket.byMethod[g.method] ??= { count: 0, totalJmd: 0 });
    m.count += c;
    m.totalJmd += t;
  }
  const mineSales = mine.find((g) => g.kind === "order");
  const mineTopUps = mine.find((g) => g.kind === "top_up");
  return {
    date: today,
    sales,
    topUps,
    mine: {
      count: mineSales?._count._all ?? 0,
      totalJmd: mineSales?._sum.amountJmd ?? 0,
      topUpCount: mineTopUps?._count._all ?? 0,
      topUpJmd: mineTopUps?._sum.amountJmd ?? 0,
    },
  };
}
