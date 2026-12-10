import { z } from "zod";
import { clientIp, deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { POS_ROLES } from "@/lib/roles";
import { topUp, TOP_UP_MAX } from "@/lib/sales";
import type { PosTopUpResponse } from "@/components/pos/types";
import { posAccount, posOutlet } from "../_lib";

export const dynamic = "force-dynamic";

const Body = z.object({
  outletId: z.string().trim().min(1).max(64),
  code: z.string().trim().min(1, "Scan the guest's QR code or wristband.").max(512),
  amountJmd: z.number().int("Whole dollars only.").min(1, "Enter an amount.").max(TOP_UP_MAX, `Max ${TOP_UP_MAX.toLocaleString("en-JM")} per top-up.`),
  method: z.enum(["card", "lynk", "cash"], "Choose card, Lynk or cash."),
  ref: z.string().trim().max(64).optional().nullable(),
});

/** Add credits to a checked-in guest's account, paid in person. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(POS_ROLES);
  const body = await parseJson(req, Body);
  const outlet = await posOutlet(staff, { id: body.outletId });
  const out = await topUp({
    staff,
    outletId: outlet.id,
    scan: body.code,
    amountJmd: body.amountJmd,
    method: body.method,
    providerRef: body.ref,
    deviceId: await deviceId(),
    ip: await clientIp(),
  });
  const res: PosTopUpResponse = out.ok
    ? { ok: true, balanceAfter: out.balanceAfter, amountJmd: body.amountJmd, method: body.method, account: posAccount(out.account), ref: body.ref?.trim() || null, at: new Date().toISOString() }
    : { ok: false, result: out.result, message: out.message, account: out.account ? posAccount(out.account) : undefined };
  return Response.json(res, { status: !out.ok && out.result === "rate_limited" ? 429 : 200 });
});
