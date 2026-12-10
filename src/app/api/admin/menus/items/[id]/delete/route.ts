import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { prisma } from "@/lib/db";
import { MENU_ROLES } from "@/lib/roles";
import { assertMenuScope } from "../../../shared";

export const dynamic = "force-dynamic";

/** Hard-delete a menu item that has NEVER been ordered. Items with orders can only be deactivated (keeps sales history). */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const user = await requireUser(MENU_ROLES);
  const { id } = await ctx.params;
  const item = await prisma.menuItem.findUnique({ where: { id }, include: { _count: { select: { orderItems: true } } } });
  if (!item) throw new HttpError(404, "Menu item not found.");
  assertMenuScope(user, item.outletId);
  if (item._count.orderItems > 0) throw new HttpError(409, "This item has been sold, so it can't be deleted. Deactivate it instead.");
  await prisma.$transaction(async (tx) => {
    await tx.menuItem.delete({ where: { id } });
    await logActivity(tx, { action: "menu_update", staffId: user.id, outletId: item.outletId, details: { op: "delete", itemId: id, name: item.name, priceJmd: item.priceJmd } });
  });
  return Response.json({ ok: true });
});
