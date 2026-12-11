import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { acknowledgeDoubleAdmit } from "@/lib/gate";
import { ADMIN_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

const Body = z.object({ id: z.string().min(1).max(64) });

/** Acknowledge an offline double-admit alert on the admin board (recorded in the activity log). */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const user = await requireUser(ADMIN_ROLES);
  const { id } = await parseJson(req, Body);
  if (!(await acknowledgeDoubleAdmit(id, user))) throw new HttpError(404, "Alert not found.");
  return Response.json({ ok: true });
});
