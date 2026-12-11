import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { env } from "@/lib/env";
import { runCreditExpiry } from "@/lib/expiry";
import { expiryStatus } from "@/lib/reports";

export const dynamic = "force-dynamic";

const Body = z.object({ force: z.boolean().default(false) });

/** Status of the credit expiry job (super_admin). */
export const GET = route(async () => {
  await requireUser(["super_admin"]);
  return Response.json({ demoMode: env.demoMode, ...(await expiryStatus()) });
});

/**
 * Run the credit expiry job now (super_admin). force=true expires TODAY's credits immediately,
 * ignoring the clock — only allowed in DEMO_MODE. Idempotent either way (only positive balances are expired, under the account lock).
 */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const user = await requireUser(["super_admin"]);
  const { force } = await parseJson(req, Body);
  if (force && !env.demoMode) throw new HttpError(403, "Forcing the expiry early is only available in demo mode.");
  const result = await runCreditExpiry({ force, staffId: user.id });
  return Response.json({ ok: true, ...result });
});
