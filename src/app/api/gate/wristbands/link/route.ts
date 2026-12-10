import { z } from "zod";
import { HttpError, clientIp, deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { linkWristband } from "@/lib/gate";
import { rateLimit, SCAN_LIMIT } from "@/lib/ratelimit";
import { accountSummary } from "@/lib/scan";
import { GATE_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

const Body = z.object({
  accountId: z.string().min(1).max(64),
  code: z.string().trim().min(1, "Scan a wristband.").max(512),
  label: z.string().trim().max(40).optional(),
});

/** Link a pre-printed wristband to a checked-in guest (one band per person). */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(GATE_ROLES);
  const { accountId, code, label } = await parseJson(req, Body);
  const dev = await deviceId();
  const rl = await rateLimit(`scan:${staff.id}:${dev ?? "-"}`, SCAN_LIMIT.limit, SCAN_LIMIT.windowSec);
  if (!rl.ok) throw new HttpError(429, "Too many scans. Wait a moment.");
  const exists = await prisma.account.findUnique({ where: { id: accountId }, select: { id: true } });
  if (!exists) throw new HttpError(404, "Guest account not found.");
  const r = await linkWristband({ accountId, rawBand: code, label: label || null, staff, deviceId: dev, ip: await clientIp() });
  const account = await accountSummary(accountId);
  if (!r.ok) return Response.json({ ok: false, error: r.error, account }, { status: 409 });
  return Response.json({ ok: true, wristbandId: r.wristbandId, account });
});
