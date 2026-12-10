import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ADMIN_ROLES, manageableRoles } from "@/lib/roles";
import { PageHead } from "@/components/admin/manage/ui";
import { StaffManager, type StaffRow } from "@/components/admin/manage/StaffManager";

export const dynamic = "force-dynamic";
export const metadata = { title: "Staff · Admin" };

export default async function StaffPage() {
  const me = await requirePageUser(ADMIN_ROLES);
  const [users, outlets] = await Promise.all([
    prisma.user.findMany({ orderBy: [{ active: "desc" }, { role: "asc" }, { name: "asc" }], include: { outlet: { select: { name: true } } } }),
    prisma.outlet.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }),
  ]);
  const rows: StaffRow[] = users.map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, outletId: u.outletId, outletName: u.outlet?.name ?? null, active: u.active }));
  return (
    <div>
      <PageHead kicker="Logins for the gate, POS and admin" title="Staff">
        <Link href="/admin/accounts" className="poster-btn bg-white text-ink">
          ← Guest accounts
        </Link>
      </PageHead>
      <StaffManager rows={rows} outlets={outlets} meId={me.id} myRole={me.role} manageable={manageableRoles(me)} />
    </div>
  );
}
