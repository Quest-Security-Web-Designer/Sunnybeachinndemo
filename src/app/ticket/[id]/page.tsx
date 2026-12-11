import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { q, TICKET_COLS, type Ticket, type ItemRow } from "@/lib/db";
import { PASSES, ITEMS, money } from "@/lib/passes";
import { confirmPayment } from "@/lib/payments";

export const dynamic = "force-dynamic";

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) notFound();
  await confirmPayment(id); // returning from Stripe: confirm with Stripe before showing a pass
  const [t] = await q<Ticket>(`SELECT ${TICKET_COLS} FROM flow_ticket WHERE id=$1`, [id]);
  if (!t) notFound();
  if (t.status !== "paid") redirect(`/pay/${id}`);
  const items = await q<ItemRow>(`SELECT * FROM flow_item WHERE ticket_id=$1 ORDER BY item`, [id]);
  const svg = await QRCode.toString(id, { type: "svg", margin: 1, width: 260, errorCorrectionLevel: "M" });
  return (
    <main className="wrap" style={{ maxWidth: 520 }}>
      <div className="card center">
        <span className="pill paid">PAID</span>
        <h1>{PASSES[t.pass].name}</h1>
        <div>{t.name} · {t.people} {t.people === 1 ? "person" : "people"}{t.pass !== "day" && t.children ? ` (${t.adults} adult, ${t.children} child)` : ""}</div>
        <div className="muted">Visit date: <b>{t.visit_date}</b></div>
        <div className="qr" style={{ margin: "1rem 0" }} dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="muted" style={{ fontSize: ".85rem" }}>Your entry code</div>
        <div className="refbox">{t.ref}</div>
        <div className="muted" style={{ fontSize: ".8rem", marginTop: ".4rem" }}>{money(t.total, t.currency, t.jmd_display)}</div>
      </div>
      <div className="card">
        <h2>On this QR</h2>
        {items.length ? (
          <table>
            <thead><tr><th>Item</th><th>Included</th><th>Used</th></tr></thead>
            <tbody>{items.map((i) => <tr key={i.item}><td>{ITEMS[i.item] ?? i.item}</td><td>{i.qty}</td><td>{i.used}</td></tr>)}</tbody>
          </table>
        ) : (
          <p className="none">Entry only. Food, drinks and chairs can be bought on the day.</p>
        )}
        <div className="notice">Show this QR code (or tell staff your code <b>{t.ref}</b>) at the entrance. No outside food or drinks. Entry closes at 4 PM; the beach closes at 5 PM.</div>
        <p className="muted" style={{ fontSize: ".85rem" }}>Show this QR at the gate. Staff scan the same QR when they hand over your inclusions. Anything extra is paid on the day.</p>
        <p className="muted" style={{ fontSize: ".85rem" }}>Entered {t.admitted_total} of {t.people} · Left {t.left_total}</p>
      </div>
    </main>
  );
}
