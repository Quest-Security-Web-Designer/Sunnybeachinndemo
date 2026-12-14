import { notFound } from "next/navigation";
import QRCode from "qrcode";
import type { Metadata } from "next";
import { q, TICKET_COLS, type Ticket, type ItemRow } from "@/lib/db";
import { PASSES, ITEMS, money, todayJM } from "@/lib/passes";
import { selfCheckout } from "@/lib/actions";
import PatronShell, { TEL, PHONE, WHATSAPP } from "../../PatronShell";
import Remember from "./Remember";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your beach pass", robots: { index: false, follow: false } };

const longDate = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ out?: string }> }) {
  const { id } = await params;
  const { out } = await searchParams;
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) notFound();
  const [t] = await q<Ticket>(`SELECT ${TICKET_COLS} FROM flow_ticket WHERE id=$1`, [id]);
  // Passes come from Cloudbeds bookings. Old test tickets from the retired site checkout only show when the simulator is on.
  if (!t || (t.source !== "cloudbeds" && process.env.ALLOW_SIMULATOR?.trim() !== "1")) notFound();

  // A family pass is stored as 4 people but may be a family of 3: say "up to 4", as the email does.
  const who = t.pass === "family" ? "Family (up to 4 people)" : `${t.people} ${t.people === 1 ? "person" : "people"}`;
  if (t.status !== "paid") {
    const pending = t.status === "pending";
    return (
      <PatronShell>
        <main className="p-main p-sec">
          <div className="p-wrap p-narrow">
            <div className="p-panel p-center">
              <span className={`p-pill ${pending ? "pending" : "declined"}`}>{pending ? "CONFIRMING PAYMENT" : "CANCELLED"}</span>
              <h1 style={{ fontSize: "2.4rem", marginTop: 16 }}>{pending ? "Almost there" : "This booking was cancelled"}</h1>
              {pending ? (
                <p className="lead" style={{ margin: "0 auto" }}>We&apos;re confirming your payment, your QR will be emailed shortly.</p>
              ) : (
                <p className="lead" style={{ margin: "0 auto" }}>This pass is no longer valid. If you think this is a mistake, please contact us.</p>
              )}
              <p className="muted" style={{ marginTop: 20 }}>{PASSES[t.pass].name} · {who} · {longDate(t.visit_date)}</p>
              <p className="small muted">Questions? Call <a href={TEL}>{PHONE}</a> or <a href={WHATSAPP} target="_blank" rel="noopener">WhatsApp us</a>.</p>
            </div>
          </div>
        </main>
      </PatronShell>
    );
  }

  const items = await q<ItemRow>(`SELECT * FROM flow_item WHERE ticket_id=$1 ORDER BY item`, [id]);
  const svg = await QRCode.toString(id, { type: "svg", margin: 1, width: 260, errorCorrectionLevel: "M" });
  const canLeave = t.inside > 0 && t.visit_date === todayJM();
  return (
    <PatronShell>
      <main className="p-main p-sec" style={{ paddingTop: 28 }}>
        <div className="p-wrap p-narrow">
          <Remember id={id} />
          {out === "1" && <p className="p-ok" role="status">Thanks for visiting Sunny Beach Inn! You&apos;re checked out.</p>}
          {out === "0" && <p className="p-err" role="status" style={{ marginBottom: 16 }}>Couldn&apos;t check out. Please see security at the exit.</p>}
          {canLeave && (
            <form action={selfCheckout} className="p-panel p-center" style={{ marginBottom: 20 }}>
              <h2 style={{ fontSize: "1.9rem" }}>Leaving the beach?</h2>
              <p className="muted">Check yourself out here, no need to wait for security.</p>
              <input type="hidden" name="id" value={id} />
              <label className="p-field" htmlFor="n" style={{ marginTop: 0 }}>How many are leaving?</label>
              <select id="n" name="n" defaultValue={t.inside} style={{ maxWidth: 220 }}>{Array.from({ length: t.inside }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === t.inside ? `${n} (everyone)` : n}</option>)}</select>
              <div style={{ marginTop: 14 }}><button className="p-btn p-btn-sun">I&apos;m leaving</button></div>
            </form>
          )}
          <div className="p-panel p-center">
            <span className="p-pill paid">PAID</span>
            <h1 style={{ fontSize: "2.6rem", marginTop: 14 }}>{PASSES[t.pass].name}</h1>
            <p style={{ margin: 0, fontWeight: 600 }}>{t.name} · {who}</p>
            <p className="muted" style={{ margin: "4px 0 0" }}>{longDate(t.visit_date)}</p>
            <div className="p-qr" dangerouslySetInnerHTML={{ __html: svg }} />
            <p className="muted small" style={{ margin: "0 0 6px" }}>Your entry code</p>
            <div className="p-ref">{t.ref}</div>
            <p className="muted small" style={{ marginTop: 12 }}>Paid {money(t.total, t.currency, t.jmd_display)}</p>
          </div>
          <div className="p-panel">
            <h2 style={{ fontSize: "1.8rem" }}>On this pass</h2>
            {items.length ? (
              <table>
                <thead><tr><th>Item</th><th>Included</th><th>Used</th></tr></thead>
                <tbody>{items.map((i) => <tr key={i.item}><td>{ITEMS[i.item] ?? i.item}</td><td>{i.qty}</td><td>{i.used}</td></tr>)}</tbody>
              </table>
            ) : (
              <p className="muted">Beach entry. Food and drinks can be bought on the day.</p>
            )}
            <div className="p-note">
              <p>Show this QR code (or tell staff your code <b>{t.ref}</b>) at the entrance. Staff scan the same code when they hand over anything included.</p>
              <p>Entry until 4 PM. The beach closes at 5 PM. No outside food or drinks.</p>
            </div>
            <p className="muted small" style={{ marginTop: 14, marginBottom: 0 }}>Entered {t.admitted_total} of {t.pass === "family" ? "up to 4" : t.people} · Left {t.left_total}</p>
          </div>
        </div>
      </main>
    </PatronShell>
  );
}
