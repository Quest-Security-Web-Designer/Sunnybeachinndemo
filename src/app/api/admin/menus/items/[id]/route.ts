import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { prisma } from "@/lib/db";
import { MENU_ROLES } from "@/lib/roles";
import { ItemFields, assertMenuScope } from "../../shared";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    name: ItemFields.name.optional(),
    category: ItemFields.category.optional(),
    description: ItemFields.description,
    priceJmd: ItemFields.priceJmd.optional(),
    priceUsd: ItemFields.priceUsd,
    is18Plus: z.boolean().optional(),
    active: z.boolean().optional(),
    sortOrder: ItemFields.sortOrder.optional(),
  })
  .strict();

const TRACKED = ["name", "category", "description", "priceJmd", "priceUsdCents", "is18Plus", "active", "sortOrder"] as const;

/** Edit a menu item (incl. deactivate via active=false). The outlet can never be changed. */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const user = await requireUser(MENU_ROLES);
  const { id } = await ctx.params;
  const b = await parseJson(req, Body);
  const item = await prisma.menuItem.findUnique({ where: { id } });
  if (!item) throw new HttpError(404, "Menu item not found.");
  assertMenuScope(user, item.outletId);

  const next = {
    name: b.name ?? item.name,
    category: b.category ?? item.category,
    description: b.description === undefined ? item.description : b.description || null,
    priceJmd: b.priceJmd ?? item.priceJmd,
    priceUsdCents: b.priceUsd === undefined ? item.priceUsdCents : b.priceUsd,
    is18Plus: b.is18Plus ?? item.is18Plus,
    active: b.active ?? item.active,
    sortOrder: b.sortOrder ?? item.sortOrder,
  };
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of TRACKED) if (next[k] !== item[k]) changes[k] = { from: item[k], to: next[k] };
  if (Object.keys(changes).length === 0) return Response.json({ ok: true, changed: false });

  await prisma.$transaction(async (tx) => {
    await tx.menuItem.update({ where: { id }, data: next });
    await logActivity(tx, { action: "menu_update", staffId: user.id, outletId: item.outletId, details: { op: "update", itemId: id, name: next.name, changes } as Prisma.InputJsonValue });
  });
  return Response.json({ ok: true, changed: true });
});
