import { cookies } from "next/headers";
import type { Metadata } from "next";
import { q } from "@/lib/db";
import { todayJM } from "@/lib/passes";
import { selfCheckout } from "@/lib/actions";
import PatronShell from "../PatronShell";
import LeaveForm from "./LeaveForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Leaving the beach", robots: { index: false, follow: false } };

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
    <PatronShell>
      <main className="p-main p-sec">
        <div className="p-wrap p-narrow">
          <div className="p-panel p-center">
            {out === "0" && <p className="p-err" role="alert" style={{ marginTop: 0, marginBottom: 16 }}>Couldn&apos;t check out. Please tell security at the exit.</p>}
            {ready ? (
              <form action={selfCheckout}>
                <h1 style={{ fontSize: "2.6rem" }}>Leaving, {t.name.split(" ")[0]}?</h1>
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="from" value="sign" />
                <input type="hidden" name="n" value={t.inside} />
                <button className="p-btn p-btn-sun p-btn-block p-btn-big">I&apos;m leaving{t.inside > 1 ? ` (all ${t.inside})` : ""}</button>
                {t.inside > 1 && <p className="muted small" style={{ marginTop: 14 }}>Only some of you leaving? <a href="/leave?code=1">Choose how many</a></p>}
              </form>
            ) : (
              <>
                <h1 style={{ fontSize: "2.6rem" }}>Leaving Sunny Beach Inn?</h1>
                <p className="muted">Enter the 6-character entry code on your pass.</p>
                <LeaveForm />
              </>
            )}
          </div>
        </div>
      </main>
    </PatronShell>
  );
}

function Done() {
  return (
    <PatronShell>
      <main className="p-main p-sec">
        <div className="p-wrap p-narrow">
          <div className="p-panel p-center">
            <h1 style={{ fontSize: "2.6rem" }}>You&apos;re checked out</h1>
            <p className="lead" style={{ margin: "0 auto" }}>Thanks for visiting Sunny Beach Inn. See you next time!</p>
          </div>
        </div>
      </main>
    </PatronShell>
  );
}
