import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { prisma } from "@/lib/db";
import { usdCentsToJmd } from "@/lib/money";
import { ADMIN_ROLES } from "@/lib/roles";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const Body = z.object({
  outletId: z.string().min(1).max(64),
  /** Item ids to reprice; omit for every item in the outlet that has a USD price. */
  itemIds: z.array(z.string().min(1).max(64)).max(500).optional(),
  confirm: z.boolean().default(false),
});

/**
 * "Reprice from USD" (super_admin/admin): JMD = USD x current USD_TO_JMD_RATE, rounded to the nearest 10.
 * confirm=false returns a preview; confirm=true recomputes on the server and applies it.
 */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const user = await requireUser(ADMIN_ROLES);
  const b = await parseJson(req, Body);
  const settings = await getSettings();
  const rate = settings.usdToJmdRate;
  const items = await prisma.menuItem.findMany({
    where: { outletId: b.outletId, priceUsdCents: { not: null }, ...(b.itemIds ? { id: { in: b.itemIds } } : {}) },
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }],
  });
  const preview = items.map((i) => ({ id: i.id, name: i.name, priceUsdCents: i.priceUsdCents!, fromJmd: i.priceJmd, toJmd: usdCentsToJmd(i.priceUsdCents!, rate) }));
  const changed = preview.filter((p) => p.toJmd !== p.fromJmd && p.toJmd > 0);
  if (!b.confirm) return Response.json({ ok: true, rate, preview, changedCount: changed.length });
  if (changed.length === 0) throw new HttpError(409, "Nothing to change: prices already match the current rate.");
  await prisma.$transaction(async (tx) => {
    for (const p of changed) await tx.menuItem.update({ where: { id: p.id }, data: { priceJmd: p.toJmd } });
    await logActivity(tx, {
      action: "menu_update",
      staffId: user.id,
      outletId: b.outletId,
      details: { op: "reprice_from_usd", rate, items: changed.map((p) => ({ itemId: p.id, name: p.name, from: p.fromJmd, to: p.toJmd })) } as Prisma.InputJsonValue,
    });
  });
  return Response.json({ ok: true, rate, applied: changed.length });
});
