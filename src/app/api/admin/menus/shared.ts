import "server-only";
import { z } from "zod";
import { HttpError } from "@/lib/auth";
import { canManageMenu, type SessionUser } from "@/lib/roles";

/** "18.95" -> 1895 cents. Empty -> null. */
export const UsdField = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined) return undefined;
    if (v === null || v.trim() === "") return null;
    const s = v.trim().replace(/^US\$|^\$/, "");
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(s)) {
      ctx.addIssue({ code: "custom", message: "USD price must look like 14 or 18.95." });
      return z.NEVER;
    }
    return Math.round(Number(s) * 100);
  });

export const ItemFields = {
  name: z.string().trim().min(2, "Enter the item name.").max(80),
  category: z.string().trim().min(2, "Enter a category (e.g. Food, Drinks).").max(40),
  description: z.string().trim().max(300).nullish(),
  priceJmd: z.number({ error: "Enter the JMD price." }).int("JMD price must be a whole number.").min(1, "Price must be at least J$1.").max(1_000_000, "That price is too high."),
  priceUsd: UsdField,
  is18Plus: z.boolean(),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(9999),
};

export function assertMenuScope(user: SessionUser, outletId: string) {
  if (!canManageMenu(user, outletId)) throw new HttpError(403, "You can only edit your own outlet's menu.");
}
