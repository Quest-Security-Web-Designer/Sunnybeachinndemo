import { notFound, redirect } from "next/navigation";
import { q, TICKET_COLS, type Ticket } from "@/lib/db";
import { lynkApprove, lynkDecline, checkPayment } from "@/lib/actions";
import { confirmPayment } from "@/lib/payments";
import { stripeEnabled } from "@/lib/stripe";
import { PASSES, money } from "@/lib/passes";

export const dynamic = "force-dynamic";

export default async function Pay({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ declined?: string; cancelled?: string; checked?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) notFound();
  if (stripeEnabled() && !sp.checked) await confirmPayment(id);
  const [t] = await q<Ticket>(`SELECT ${TICKET_COLS} FROM flow_ticket WHERE id=$1`, [id]);
  if (!t) notFound();
  if (t.status === "paid") redirect(`/ticket/${id}`);
  const summary = <>{PASSES[t.pass].name} · {t.people} {t.people === 1 ? "person" : "people"} · {t.visit_date}<div className="total" style={{ margin: ".8rem 0" }}>{money(t.total, t.currency, t.jmd_display)}</div></>;

  if (stripeEnabled()) {
    return (
      <main className="wrap" style={{ maxWidth: 480 }}>
        <div className="card">
          <h2>Sunny Beach Inn</h2>
          {summary}
          {t.status === "declined" ? (
            <><div className="err">This checkout expired or failed. You were not charged and no pass was issued.</div><a className="btn sea block" href="/">Start again</a></>
          ) : (
            <>
              {sp.cancelled && <div className="err">Payment cancelled. Nothing was charged. Your spot is held for about 30 minutes.</div>}
              {sp.checked && <div className="notice">We haven&apos;t received this payment yet. If you just paid, wait a few seconds and check again.</div>}
              {t.pay_url && <a className="btn sea block" href={t.pay_url}>Continue to secure payment</a>}
              <form action={checkPayment} style={{ marginTop: ".6rem" }}>
                <input type="hidden" name="id" value={id} />
                <button className="btn ghost block">I&apos;ve paid, show my pass</button>
              </form>
            </>
          )}
        </div>
      </main>
    );
  }

  return (
    <div className="lynk">
      <header>Payment (simulated)</header>
      <div className="body">
        <div className="muted" style={{ fontSize: ".8rem" }}>SIMULATED. Stands in for the real card checkout until Stripe is connected.</div>
        <h2 style={{ fontFamily: "Arial" }}>Sunny Beach Inn</h2>
        {summary}
        {(sp.declined || t.status === "declined") && <div className="err">Payment not completed: declined, or the beach filled up or closed for that day. No ticket was issued and you were not charged.</div>}
        {t.status === "pending" && (
          <form className="big">
            <input type="hidden" name="id" value={id} />
            <button className="btn sea" formAction={lynkApprove}>Approve payment</button>
            <button className="btn red" formAction={lynkDecline}>Decline</button>
          </form>
        )}
        {t.status === "declined" && <a className="btn block" href="/">Back to passes</a>}
      </div>
    </div>
  );
}
