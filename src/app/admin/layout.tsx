import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { REPORT_ROLES, ROLE_LABELS } from "@/lib/roles";

export const dynamic = "force-dynamic";

const NAV: { href: string; label: string; roles: string[] }[] = [
  { href: "/admin", label: "Board", roles: ["super_admin", "admin", "outlet_manager"] },
  { href: "/admin/bookings", label: "Bookings", roles: ["super_admin", "admin"] },
  { href: "/admin/accounts", label: "Accounts", roles: ["super_admin", "admin"] },
  { href: "/admin/activity", label: "Activity", roles: ["super_admin", "admin", "outlet_manager"] },
  { href: "/admin/menus", label: "Menus", roles: ["super_admin", "admin", "outlet_manager"] },
  { href: "/admin/staff", label: "Staff", roles: ["super_admin", "admin"] },
  { href: "/admin/wristbands", label: "Wristbands", roles: ["super_admin", "admin"] },
  { href: "/admin/emails", label: "Emails", roles: ["super_admin", "admin"] },
  { href: "/admin/settings", label: "Settings", roles: ["super_admin"] },
];

/** Admin shell. Each page ALSO calls requirePageUser with its own roles. */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser(REPORT_ROLES);
  return (
    <div className="min-h-dvh bg-sand">
      <header className="no-print border-b-[3px] border-ink bg-teal text-white">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
          <Link href="/admin" className="font-display text-2xl text-sun">
            SUNNY BEACH INN · ADMIN
          </Link>
          <div className="flex items-center gap-3 text-sm font-bold">
            <span>
              {user.name} · {ROLE_LABELS[user.role]}
            </span>
            <Link href="/staff" className="border-2 border-white px-3 py-1">
              Staff apps
            </Link>
            <form action="/api/auth/logout" method="post">
              <button className="border-2 border-ink bg-sun px-3 py-1 text-ink">Sign out</button>
            </form>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto bg-ink px-2">
          {NAV.filter((n) => n.roles.includes(user.role)).map((n) => (
            <Link key={n.href} href={n.href} className="whitespace-nowrap px-3 py-2 font-display text-lg text-sand hover:bg-coral hover:text-ink">
              {n.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl p-4">{children}</main>
    </div>
  );
}
