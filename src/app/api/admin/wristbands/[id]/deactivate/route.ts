import { HttpError, deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { deactivateWristband } from "@/lib/gate";
import { ADMIN_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

/** Deactivate a lost wristband (permanent). */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const staff = await requireUser(ADMIN_ROLES);
  const { id } = await ctx.params;
  if (!(await prisma.wristband.count({ where: { id } }))) throw new HttpError(404, "Wristband not found.");
  const r = await deactivateWristband({ wristbandId: id, staff, deviceId: await deviceId() });
  if (!r.ok) throw new HttpError(409, r.error);
  return Response.json({ ok: true });
});
