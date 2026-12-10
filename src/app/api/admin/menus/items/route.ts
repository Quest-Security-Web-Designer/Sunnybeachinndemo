import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { prisma } from "@/lib/db";
import { MENU_ROLES } from "@/lib/roles";
import { ItemFields, assertMenuScope } from "../shared";

export const dynamic = "force-dynamic";

const Body = z.object({ outletId: z.string().min(1).max(64), ...ItemFields });

/** Add a menu item. Admins: any outlet. Outlet managers: their own outlet only. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const user = await requireUser(MENU_ROLES);
  const b = await parseJson(req, Body);
  assertMenuScope(user, b.outletId);
  const outlet = await prisma.outlet.findUnique({ where: { id: b.outletId } });
  if (!outlet) throw new HttpError(404, "Outlet not found.");
  const item = await prisma.$transaction(async (tx) => {
    const item = await tx.menuItem.create({
      data: {
        outletId: b.outletId,
        name: b.name,
        category: b.category,
        description: b.description || null,
        priceJmd: b.priceJmd,
        priceUsdCents: b.priceUsd ?? null,
        is18Plus: b.is18Plus,
        active: b.active,
        sortOrder: b.sortOrder,
      },
    });
    await logActivity(tx, { action: "menu_update", staffId: user.id, outletId: b.outletId, details: { op: "create", itemId: item.id, name: item.name, priceJmd: item.priceJmd, priceUsdCents: item.priceUsdCents } });
    return item;
  });
  return Response.json({ ok: true, id: item.id });
});
