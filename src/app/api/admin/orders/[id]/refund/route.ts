import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { refundOrder } from "@/lib/sales";
import { ADMIN_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

const Body = z.object({ reason: z.string().trim().min(3, "A reason is required.").max(200) });

/** Refund a POS order. Credits orders get an adjustment entry back on the ledger. */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const staff = await requireUser(ADMIN_ROLES);
  const { id } = await ctx.params;
  const { reason } = await parseJson(req, Body);
  const o = await prisma.order.findUnique({ where: { id }, select: { status: true } });
  if (!o) throw new HttpError(404, "Order not found.");
  if (o.status === "refunded") throw new HttpError(409, "Already refunded.");
  await refundOrder({ staff, orderId: id, reason });
  return Response.json({ ok: true });
});
