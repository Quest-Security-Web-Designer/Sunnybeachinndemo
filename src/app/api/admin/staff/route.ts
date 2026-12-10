import { Prisma } from "@prisma/client";
import { z } from "zod";
import { HttpError, hashPassword, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { serializableTx } from "@/lib/db";
import { ADMIN_ROLES } from "@/lib/roles";
import { assertCanManageRole, resolveOutlet } from "./rules";

export const dynamic = "force-dynamic";

const ROLES = ["super_admin", "admin", "outlet_manager", "gate_staff", "outlet_staff"] as const;

const Body = z.object({
  email: z.string().trim().toLowerCase().max(120).regex(/^[^\s@]+@[^\s@]+$/, "Enter a valid email / login."),
  name: z.string().trim().min(2, "Enter the staff member's name.").max(80),
  role: z.enum(ROLES, { error: "Choose a role." }),
  outletId: z.string().max(64).nullish(),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
});

/** Create a staff login. super_admin: any role. admin: outlet_manager / gate_staff / outlet_staff only. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const actor = await requireUser(ADMIN_ROLES);
  const b = await parseJson(req, Body);
  assertCanManageRole(actor, b.role);
  const passwordHash = await hashPassword(b.password);
  try {
    const user = await serializableTx(async (tx) => {
      const outletId = await resolveOutlet(tx, b.role, b.outletId);
      const u = await tx.user.create({ data: { email: b.email, name: b.name, role: b.role, outletId, passwordHash } });
      await logActivity(tx, { action: "staff_create", staffId: actor.id, outletId, details: { userId: u.id, email: u.email, name: u.name, role: u.role } });
      return u;
    });
    return Response.json({ ok: true, id: user.id });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new HttpError(409, "A staff member with that email already exists.");
    throw e;
  }
});
