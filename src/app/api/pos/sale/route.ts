import { z } from "zod";
import { clientIp, deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { POS_ROLES } from "@/lib/roles";
import { findSaleReceipt, recordSale, type SaleResult } from "@/lib/sales";
import type { PosSaleResponse } from "@/components/pos/types";
import { posAccount, posOutlet } from "../_lib";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    outletId: z.string().trim().min(1).max(64),
    items: z
      .array(z.object({ menuItemId: z.string().trim().min(1).max(64), qty: z.number().int("Whole quantities only.").min(1, "Quantity must be at least 1.").max(99, "Max 99 of one item.") }))
      .min(1, "Add at least one item.")
      .max(50, "Too many lines on one order."),
    method: z.enum(["credits", "card", "lynk", "cash"], "Choose how it was paid."),
    code: z.string().trim().max(512).optional().nullable(),
    ref: z.string().trim().max(64).optional().nullable(),
    /** What the till showed. Only used to refuse the sale if prices changed underneath it; the charge is always priced from the DB. */
    expectedTotalJmd: z.number().int().min(0).optional(),
    /** Idempotency key (crypto.randomUUID, one per charge sheet). A retry with the same id returns the original receipt. */
    clientRequestId: z.uuid().optional(),
  })
  .refine((b) => b.method !== "credits" || !!b.code, { message: "Scan the guest's QR code or wristband." });

export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(POS_ROLES);
  const body = await parseJson(req, Body);
  const outlet = await posOutlet(staff, { id: body.outletId });

  // A retry of a sale that already went through (the till lost the response): same receipt, nothing new written.
  // Checked before the menu/price checks, which may have changed since the original sale.
  if (body.clientRequestId) {
    const prior = await findSaleReceipt(staff, body.clientRequestId);
    if (prior) return Response.json(receipt(prior));
  }

  // Merge duplicate lines, then check the menu is still current (recordSale re-checks and re-prices on its own).
  const merged = new Map<string, number>();
  for (const i of body.items) merged.set(i.menuItemId, (merged.get(i.menuItemId) ?? 0) + i.qty);
  const items = [...merged].map(([menuItemId, qty]) => ({ menuItemId, qty }));
  if (items.some((i) => i.qty > 99)) return Response.json({ error: "Max 99 of one item." }, { status: 400 });
  const menu = await prisma.menuItem.findMany({ where: { id: { in: items.map((i) => i.menuItemId) }, outletId: outlet.id, active: true } });
  const priceOf = new Map(menu.map((m) => [m.id, m]));
  if (menu.length !== items.length) {
    const res: PosSaleResponse = { ok: false, result: "menu_changed", message: "An item on this order is no longer on the menu. The menu has been reloaded; check the order and charge again." };
    return Response.json(res);
  }
  const total = items.reduce((s, i) => s + priceOf.get(i.menuItemId)!.priceJmd * i.qty, 0);
  if (body.expectedTotalJmd !== undefined && body.expectedTotalJmd !== total) {
    const res: PosSaleResponse = { ok: false, result: "menu_changed", message: "Prices changed since the menu was loaded. The menu has been reloaded; check the total and charge again.", totalJmd: total };
    return Response.json(res);
  }

  const out = await recordSale({
    staff,
    outletId: outlet.id,
    items,
    method: body.method,
    scan: body.method === "credits" ? body.code : null,
    providerRef: body.method === "credits" ? null : body.ref,
    deviceId: await deviceId(),
    ip: await clientIp(),
    clientRequestId: body.clientRequestId ?? null,
  });
  if (!out.ok) {
    const res: PosSaleResponse = { ok: false, result: out.result, message: out.message, account: out.account ? posAccount(out.account) : undefined, totalJmd: out.totalJmd };
    return Response.json(res, { status: out.result === "rate_limited" ? 429 : 200 });
  }
  return Response.json(receipt(out));
});

function receipt(out: Extract<SaleResult, { ok: true }>): PosSaleResponse {
  return {
    ok: true,
    orderId: out.orderId,
    totalJmd: out.totalJmd,
    method: out.method,
    balanceAfter: out.balanceAfter,
    account: out.account ? posAccount(out.account) : undefined,
    lines: out.lines,
    ref: out.ref,
    at: out.at,
    replayed: out.replayed || undefined,
  };
}
