import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/roles";

export const dynamic = "force-dynamic";

/** Tablet-first staff shell (Sunny Beach Inn palette). Pages under /staff re-check roles themselves. */
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  return (
    <div className="min-h-dvh bg-sand">
      {user && (
        <header className="no-print flex items-center justify-between gap-4 border-b-[3px] border-ink bg-sun px-4 py-2">
          <Link href="/staff" className="font-display text-2xl">
            SBI STAFF
          </Link>
          <div className="flex items-center gap-3 text-sm font-bold">
            <span className="hidden sm:inline">
              {user.name} · {ROLE_LABELS[user.role]}
            </span>
            {(user.role === "super_admin" || user.role === "admin" || user.role === "outlet_manager") && (
              <Link href="/admin" className="border-2 border-ink bg-white px-3 py-1">
                Admin
              </Link>
            )}
            <form action="/api/auth/logout" method="post">
              <button className="border-2 border-ink bg-ink px-3 py-1 text-sun">Sign out</button>
            </form>
          </div>
        </header>
      )}
      {children}
    </div>
  );
}
