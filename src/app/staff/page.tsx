import { requireRole } from "@/lib/auth";
import { logout } from "@/lib/actions";
import Scanner from "./Scanner";

export const dynamic = "force-dynamic";

export default async function Staff() {
  const role = await requireRole("gate", "service");
  return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1>{role === "service" ? "Service point" : role === "gate" ? "Gate / Security" : "Staff (admin)"}</h1>
        <form action={logout}><button className="btn ghost">Sign out</button></form>
      </div>
      <Scanner role={role} />
    </main>
  );
}
