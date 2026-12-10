import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { newWristbandCode } from "@/lib/tokens";
import { ADMIN_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

const Body = z.object({ count: z.number().int().min(1, "At least 1.").max(200, "At most 200 at a time.") });

/** Add N new pre-printed wristband codes (random signed ids) to the unlinked pool. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(ADMIN_ROLES);
  const { count } = await parseJson(req, Body);
  const codes = Array.from({ length: count }, () => newWristbandCode());
  await prisma.$transaction(async (tx) => {
    await tx.wristband.createMany({ data: codes });
    await logActivity(tx, { action: "wristband_generate", staffId: staff.id, details: { count } });
  });
  return Response.json({ ok: true, count });
});
