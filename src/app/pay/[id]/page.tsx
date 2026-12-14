import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { q, TICKET_COLS, type Ticket } from "@/lib/db";
import { simApprove, simDecline, checkPayment } from "@/lib/actions";
import { confirmPayment } from "@/lib/payments";
import { stripeEnabled } from "@/lib/stripe";
import { PASSES, money, quote, price, usd, jmdTotal } from "@/lib/passes";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Payment", robots: { index: false, follow: false } };

export default async function Pay({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ declined?: string; full?: string; closed?: string; cancelled?: string; checked?: string }> }) {
  // Our own checkout is retired (guests pay on the hotel's Cloudbeds booking engine). The simulator
  // stays available for local testing only.
  if (process.env.ALLOW_SIMULATOR?.trim() !== "1") notFound();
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

  const qq = quote({ pass: t.pass, adults: t.adults, children: t.children });
  return (
    <div className="sco">
      <header><b>Sunny Beach Inn</b><span className="pill pending">TEST MODE · simulated Stripe</span></header>
      <div className="body">
        <div className="muted" style={{ fontSize: ".85rem", marginBottom: ".4rem" }}>{PASSES[t.pass].name} · {t.visit_date}</div>
        {qq?.lineItems.map((l) => (
          <div className="li" key={l.name}><span>{l.qty} × {l.name}</span><span style={{ textAlign: "right", whiteSpace: "nowrap" }}>{usd(l.unit * l.qty)} <small>({jmdTotal([l])})</small>{l.qty > 1 && <><br /><small>{price(l.unit)} each</small></>}</span></div>
        ))}
        <div className="tot"><span>Total due</span><span style={{ textAlign: "right" }}>{money(t.total, t.currency, t.jmd_display)}</span></div>
        <p className="muted" style={{ fontSize: ".78rem", margin: ".3rem 0 1rem" }}>Charged in US dollars.</p>
        {sp.full ? <div className="err" role="alert">Sorry, this date is fully booked. Please pick another day. You were not charged.</div>
          : sp.closed ? <div className="err" role="alert">Bookings for that day have closed (entry ends at 4 PM). Please pick another day. You were not charged.</div>
          : (sp.declined || t.status === "declined") && <div className="err" role="alert">Payment not completed. You were not charged and no pass was issued.</div>}
        {t.status === "pending" && (
          <form>
            <input type="hidden" name="id" value={id} />
            <div className="muted" style={{ fontSize: ".8rem" }}>Email</div>
            <div className="field">{t.email}</div>
            <div className="muted" style={{ fontSize: ".8rem", marginTop: ".5rem" }}>Card information</div>
            <div className="field">4242 4242 4242 4242 <span style={{ float: "right" }}>12 / 34 · 123</span></div>
            <div className="field">{t.name}</div>
            <button className="pay" formAction={simApprove} style={{ marginTop: ".8rem" }}>Pay {money(t.total, t.currency)}</button>
            <button className="decl" formAction={simDecline}>Simulate a declined card</button>
          </form>
        )}
        {t.status === "declined" && <a className="btn block" href="/">Back to passes</a>}
        <div className="powered">Simulated checkout · no real card is charged · Powered by Stripe when live</div>
      </div>
    </div>
  );
}
