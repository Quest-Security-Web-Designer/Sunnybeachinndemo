import { z } from "zod";
import { HttpError, deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { checkInAccount } from "@/lib/gate";
import { accountSummary } from "@/lib/scan";
import { GATE_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

const Body = z.object({
  accountId: z.string().min(1).max(64),
  clientEventId: z.uuid().optional(),
});

const REASONS: Record<string, string> = {
  already_checked_in: "Already checked in.",
  wrong_date: "This booking is not for today.",
  not_confirmed: "This booking is not confirmed (cancelled or unpaid).",
  duplicate_event: "This check-in was already recorded.",
};

/** Check a guest in (online). Atomic in lib/gate.ts: pending -> checked_in only once. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(GATE_ROLES);
  const { accountId, clientEventId } = await parseJson(req, Body);
  const exists = await prisma.account.findUnique({ where: { id: accountId }, select: { id: true } });
  if (!exists) throw new HttpError(404, "Guest account not found.");
  const r = await checkInAccount({ accountId, staff, deviceId: await deviceId(), clientEventId: clientEventId ?? null });
  const account = await accountSummary(accountId);
  if (r.ok) return Response.json({ ok: true, checkedInAt: r.checkedInAt.toISOString(), account });
  return Response.json({ ok: false, reason: r.reason, message: REASONS[r.reason], account }, { status: 409 });
});
