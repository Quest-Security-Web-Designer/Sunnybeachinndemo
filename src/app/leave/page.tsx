import { cookies } from "next/headers";
import { q } from "@/lib/db";
import { todayJM } from "@/lib/passes";
import { selfCheckout } from "@/lib/actions";
import LeaveForm from "./LeaveForm";

export const dynamic = "force-dynamic";

/** Exit-sign QR lands here. If this phone has opened its pass, it's one tap to leave. */
export default async function Leave({ searchParams }: { searchParams: Promise<{ out?: string; code?: string }> }) {
  const { out, code } = await searchParams;
  if (out === "1") return <Done />;
  const id = (await cookies()).get("sbi_t")?.value ?? "";
  const [t] = /^[A-Za-z0-9_-]{22}$/.test(id)
    ? await q<{ name: string; inside: number; d: string; status: string }>(`SELECT name, inside, to_char(visit_date,'YYYY-MM-DD') d, status FROM flow_ticket WHERE id=$1`, [id])
    : [];
  const ready = !code && t && t.status === "paid" && t.d === todayJM() && t.inside > 0;
  return (
    <main className="wrap" style={{ maxWidth: 480 }}>
      <div className="card center">
        {out === "0" && <p role="alert" style={{ color: "var(--coral)", fontWeight: 700 }}>Couldn&apos;t check out — please tell security at the exit.</p>}
        {ready ? (
          <form action={selfCheckout}>
            <h1 style={{ marginTop: 0 }}>Leaving, {t.name.split(" ")[0]}?</h1>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="from" value="sign" />
            <input type="hidden" name="n" value={t.inside} />
            <button className="btn" style={{ width: "100%", fontSize: "1.5rem", padding: "1.2rem" }}>
              I&apos;m leaving{t.inside > 1 ? ` (all ${t.inside})` : ""}
            </button>
            {t.inside > 1 && <p className="muted" style={{ fontSize: ".85rem" }}>Only some of you leaving? <a href="/leave?code=1">Choose how many</a></p>}
          </form>
        ) : (
          <>
            <h1 style={{ marginTop: 0 }}>Leaving Sunny Beach Inn?</h1>
            <p className="muted">Enter the 6-letter code on your pass.</p>
            <LeaveForm />
          </>
        )}
      </div>
    </main>
  );
}

function Done() {
  return (
    <main className="wrap" style={{ maxWidth: 480 }}>
      <div className="card center"><h1 style={{ marginTop: 0 }}>You&apos;re checked out 🌴</h1><p>Thanks for visiting Sunny Beach Inn — see you next time!</p></div>
    </main>
  );
}
