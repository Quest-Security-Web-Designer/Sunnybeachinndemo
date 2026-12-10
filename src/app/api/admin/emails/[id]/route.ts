import { HttpError, requireUser } from "@/lib/auth";
import { route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { ADMIN_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

/** One email incl. its stored HTML (render it only inside a sandboxed iframe). */
export const GET = route(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  await requireUser(ADMIN_ROLES);
  const { id } = await ctx.params;
  const e = await prisma.emailLog.findUnique({ where: { id } });
  if (!e) throw new HttpError(404, "Email not found.");
  return Response.json(e, { headers: { "cache-control": "no-store" } });
});
