import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { HttpError, hashPassword, requireUser, verifyPassword } from "@/lib/auth";
import { prisma, serializableTx } from "@/lib/db";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { ADMIN_ROLES } from "@/lib/roles";
import { assertCanManageRole, assertSuperAdminRemains, resolveOutlet } from "../rules";

export const dynamic = "force-dynamic";

const ROLES = ["super_admin", "admin", "outlet_manager", "gate_staff", "outlet_staff"] as const;

const Body = z
  .object({
    name: z.string().trim().min(2, "Enter the staff member's name.").max(80).optional(),
    role: z.enum(ROLES).optional(),
    outletId: z.string().max(64).nullish(),
    active: z.boolean().optional(),
    password: z.string().min(8, "Password must be at least 8 characters.").max(200).optional(),
    /** Required when changing your OWN password (re-authentication: a stolen session can't lock the owner out). */
    currentPassword: z.string().max(200).optional(),
  })
  .refine((b) => Object.entries(b).some(([k, v]) => k !== "currentPassword" && v !== undefined), "Nothing to change.");

/**
 * Edit a staff member: name, role/outlet, active, password reset.
 * Deactivation, role/outlet changes and password resets bump sessionVersion so existing sessions end.
 * Nobody can change their own role or deactivate themselves; at least one active super_admin must remain.
 */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const actor = await requireUser(ADMIN_ROLES);
  const { id } = await ctx.params;
  const b = await parseJson(req, Body);
  if (b.password && id === actor.id) {
    // bcrypt outside the serializable transaction.
    const me = await prisma.user.findUnique({ where: { id }, select: { passwordHash: true } });
    if (!me || !b.currentPassword || !(await verifyPassword(b.currentPassword, me.passwordHash))) throw new HttpError(403, "Enter your current password to change it.");
  }
  const passwordHash = b.password ? await hashPassword(b.password) : undefined;

  const result = await serializableTx(async (tx) => {
    const target = await tx.user.findUnique({ where: { id } });
    if (!target) throw new HttpError(404, "Staff member not found.");
    const self = target.id === actor.id;
    // Admins can't touch super_admin/admin accounts (other than their own name/password).
    if (!self) assertCanManageRole(actor, target.role);

    const newRole = b.role ?? target.role;
    if (newRole !== target.role) {
      if (self) throw new HttpError(403, "You can't change your own role.");
      assertCanManageRole(actor, newRole);
    }
    if (b.active === false && self) throw new HttpError(403, "You can't deactivate yourself.");

    const roleChanged = newRole !== target.role;
    const outletGiven = b.outletId !== undefined;
    let outletId = target.outletId;
    if (roleChanged || outletGiven) {
      if (self && outletGiven && (b.outletId ?? null) !== target.outletId) throw new HttpError(403, "You can't change your own outlet.");
      outletId = await resolveOutlet(tx, newRole, outletGiven ? b.outletId : target.outletId);
    }
    const outletChanged = outletId !== target.outletId;
    const deactivating = b.active === false && target.active;
    const activating = b.active === true && !target.active;

    // Removing a super admin (demote or deactivate) must leave at least one active super admin.
    if (target.role === "super_admin" && target.active && (newRole !== "super_admin" || deactivating)) await assertSuperAdminRemains(tx, target.id);

    const data: Prisma.UserUpdateInput = {};
    const changes: Record<string, unknown> = {};
    if (b.name && b.name !== target.name) {
      data.name = b.name;
      changes.name = { from: target.name, to: b.name };
    }
    if (roleChanged) {
      data.role = newRole;
      changes.role = { from: target.role, to: newRole };
    }
    if (outletChanged) {
      data.outlet = outletId ? { connect: { id: outletId } } : { disconnect: true };
      changes.outletId = { from: target.outletId, to: outletId };
    }
    if (deactivating || activating) {
      data.active = !!b.active;
      changes.active = { from: target.active, to: !!b.active };
    }
    if (passwordHash) {
      data.passwordHash = passwordHash;
      changes.passwordReset = true;
    }
    if (Object.keys(changes).length === 0) return { changed: false, endsOwnSession: false };
    // End existing sessions when access changes.
    if (roleChanged || outletChanged || deactivating || passwordHash) data.sessionVersion = { increment: 1 };
    await tx.user.update({ where: { id }, data });
    await logActivity(tx, { action: "staff_update", staffId: actor.id, outletId: outletId ?? target.outletId, details: { userId: id, email: target.email, changes } as Prisma.InputJsonValue });
    return { changed: true, endsOwnSession: self && !!passwordHash };
  });
  return Response.json({ ok: true, ...result });
});
