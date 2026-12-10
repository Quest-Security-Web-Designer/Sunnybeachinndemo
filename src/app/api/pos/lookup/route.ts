import { z } from "zod";
import { clientIp, deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { POS_ROLES } from "@/lib/roles";
import { resolveScan } from "@/lib/scan";
import type { PosLookupResponse } from "@/components/pos/types";
import { posAccount, posOutlet } from "../_lib";

export const dynamic = "force-dynamic";

const Body = z.object({
  outletId: z.string().trim().min(1).max(64),
  code: z.string().trim().min(1, "Scan or type a code.").max(512),
});

/** Look up a guest QR / wristband at an outlet till (before a credits charge or a top-up). Validated, rate-limited and logged in lib/scan.ts. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(POS_ROLES);
  const { outletId, code } = await parseJson(req, Body);
  const outlet = await posOutlet(staff, { id: outletId });
  const r = await resolveScan(code, { action: "pos_lookup", staffId: staff.id, deviceId: await deviceId(), outletId: outlet.id, location: outlet.slug, ip: await clientIp() });
  const body: PosLookupResponse = r.ok
    ? { ok: true, result: "ok", message: "Valid", account: posAccount(r.account) }
    : { ok: false, result: r.result, message: r.message, account: r.account ? posAccount(r.account) : undefined };
  return Response.json(body, { status: r.result === "rate_limited" ? 429 : 200 });
});
