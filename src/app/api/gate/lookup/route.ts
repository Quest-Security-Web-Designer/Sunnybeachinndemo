import { z } from "zod";
import { clientIp, deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { gateLookup } from "@/lib/gate";
import { GATE_ROLES } from "@/lib/roles";
import { jmDateString } from "@/lib/time";

export const dynamic = "force-dynamic";

const Body = z.object({ code: z.string().trim().min(1, "Scan or type a code.").max(512) });

/** Look up a scanned booking QR or wristband at the gate. Validated, rate-limited and logged in lib/scan.ts. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(GATE_ROLES);
  const { code } = await parseJson(req, Body);
  const outcome = await gateLookup(code, { staff, deviceId: await deviceId(), ip: await clientIp() });
  return Response.json({ ...outcome, today: jmDateString() }, { status: outcome.ok || outcome.result !== "rate_limited" ? 200 : 429 });
});
