import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { adjustCredits } from "@/lib/sales";
import { ADMIN_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

const Body = z.object({
  amountJmd: z.number().int("Whole JMD only.").refine((n) => n !== 0, "Enter a non-zero amount."),
  reason: z.string().trim().min(3, "A reason is required.").max(200),
});

/** Admin credit adjustment (+/-), appended to the ledger with a mandatory reason. */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const staff = await requireUser(ADMIN_ROLES);
  const { id } = await ctx.params;
  const body = await parseJson(req, Body);
  if (!(await prisma.account.count({ where: { id } }))) throw new HttpError(404, "Account not found.");
  const r = await adjustCredits({ staff, accountId: id, amountJmd: body.amountJmd, reason: body.reason });
  return Response.json({ ok: true, balanceAfter: r.balanceAfter });
});
