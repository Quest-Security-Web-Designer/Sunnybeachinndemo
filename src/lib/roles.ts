import type { Role } from "@prisma/client";

/** Client-safe role helpers. */
export const ROLE_LABELS: Record<Role, string> = {
  super_admin: "Super admin",
  admin: "Admin",
  outlet_manager: "Outlet manager",
  gate_staff: "Gate staff",
  outlet_staff: "Outlet staff",
};

export const ADMIN_ROLES: Role[] = ["super_admin", "admin"];
export const GATE_ROLES: Role[] = ["super_admin", "admin", "gate_staff"];
export const POS_ROLES: Role[] = ["super_admin", "admin", "outlet_manager", "outlet_staff"];
export const MENU_ROLES: Role[] = ["super_admin", "admin", "outlet_manager"];
export const REPORT_ROLES: Role[] = ["super_admin", "admin", "outlet_manager"];

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
  outletId: string | null;
};

/**
 * Per-top-up ceiling for outlet staff (insider control): bigger in-person top-ups must be recorded by an outlet
 * manager or admin. Every top-up is in Activity (filter: Top-up + staff) for the owner to reconcile.
 */
export const STAFF_TOP_UP_LIMIT = 20_000;

/** The largest single top-up this user may record, or null for no role ceiling (managers, admins). */
export function topUpRoleLimit(u: Pick<SessionUser, "role">): number | null {
  return u.role === "outlet_staff" ? STAFF_TOP_UP_LIMIT : null;
}

export function isAdmin(u: Pick<SessionUser, "role">): boolean {
  return u.role === "super_admin" || u.role === "admin";
}

/** Can this user sell / top up at this outlet? Admins: any outlet. Managers & outlet staff: their own outlet only. */
export function canUseOutlet(u: SessionUser, outletId: string): boolean {
  if (isAdmin(u)) return true;
  if (u.role === "outlet_manager" || u.role === "outlet_staff") return u.outletId === outletId;
  return false;
}

/** Can this user edit the menu/prices of this outlet? */
export function canManageMenu(u: SessionUser, outletId: string): boolean {
  if (isAdmin(u)) return true;
  return u.role === "outlet_manager" && u.outletId === outletId;
}

/** Which roles may this user create/edit? super_admin: all. admin: everyone except super_admin/admin. */
export function manageableRoles(u: Pick<SessionUser, "role">): Role[] {
  if (u.role === "super_admin") return ["super_admin", "admin", "outlet_manager", "gate_staff", "outlet_staff"];
  if (u.role === "admin") return ["outlet_manager", "gate_staff", "outlet_staff"];
  return [];
}
