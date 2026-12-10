import "server-only";
import type { Role } from "@prisma/client";
import { HttpError } from "@/lib/auth";
import type { Tx } from "@/lib/db";
import { manageableRoles, type SessionUser } from "@/lib/roles";

/** Staff-management rules shared by the create and update routes. */
export const OUTLET_ROLES: Role[] = ["outlet_manager", "outlet_staff"];

export function assertCanManageRole(actor: SessionUser, role: Role) {
  if (!manageableRoles(actor).includes(role)) throw new HttpError(403, "You can't manage staff with that role.");
}

/** Outlet roles must have a (real, active) outlet; other roles never have one. */
export async function resolveOutlet(tx: Tx, role: Role, outletId: string | null | undefined): Promise<string | null> {
  if (!OUTLET_ROLES.includes(role)) return null;
  if (!outletId) throw new HttpError(400, "Choose the outlet for an outlet manager or outlet staff member.");
  const o = await tx.outlet.findUnique({ where: { id: outletId }, select: { active: true } });
  if (!o || !o.active) throw new HttpError(400, "That outlet doesn't exist.");
  return outletId;
}

/** There must always remain at least one active super_admin. Call inside a serializable tx. */
export async function assertSuperAdminRemains(tx: Tx, excludingUserId: string) {
  const others = await tx.user.count({ where: { role: "super_admin", active: true, id: { not: excludingUserId } } });
  if (others < 1) throw new HttpError(409, "There must always be at least one active super admin.");
}
