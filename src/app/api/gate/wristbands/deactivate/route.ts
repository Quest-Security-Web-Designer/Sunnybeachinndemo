import { z } from "zod";
import { HttpError, deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { deactivateWristband } from "@/lib/gate";
import { accountSummary } from "@/lib/scan";
import { GATE_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

const Body = z.object({ wristbandId: z.string().min(1).max(64) });

/** Deactivate a lost wristband (permanent). */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(GATE_ROLES);
  const { wristbandId } = await parseJson(req, Body);
  const band = await prisma.wristband.findUnique({ where: { id: wristbandId }, select: { accountId: true } });
  if (!band) throw new HttpError(404, "Wristband not found.");
  const r = await deactivateWristband({ wristbandId, staff, deviceId: await deviceId() });
  const account = band.accountId ? await accountSummary(band.accountId) : null;
  if (!r.ok) return Response.json({ ok: false, error: r.error, account }, { status: 409 });
  return Response.json({ ok: true, account });
});
