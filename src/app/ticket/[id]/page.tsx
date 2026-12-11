import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { q, TICKET_COLS, type Ticket, type ItemRow } from "@/lib/db";
import { PASSES, ITEMS, money } from "@/lib/passes";
import { confirmPayment } from "@/lib/payments";
import { selfCheckout } from "@/lib/actions";
import { todayJM } from "@/lib/passes";
import Remember from "./Remember";

export const dynamic = "force-dynamic";

export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ out?: string }> }) {
  const { id } = await params;
  const { out } = await searchParams;
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) notFound();
  await confirmPayment(id); // returning from Stripe: confirm with Stripe before showing a pass
  const [t] = await q<Ticket>(`SELECT ${TICKET_COLS} FROM flow_ticket WHERE id=$1`, [id]);
  if (!t) notFound();
  if (t.status !== "paid") redirect(`/pay/${id}`);
  const items = await q<ItemRow>(`SELECT * FROM flow_item WHERE ticket_id=$1 ORDER BY item`, [id]);
  const svg = await QRCode.toString(id, { type: "svg", margin: 1, width: 260, errorCorrectionLevel: "M" });
  const canLeave = t.inside > 0 && t.visit_date === todayJM();
  return (
    <main className="wrap" style={{ maxWidth: 520 }}>
      <Remember id={id} />
      {out === "1" && <div className="card center" role="status" style={{ borderLeft: "6px solid var(--green)" }}><b>Thanks for visiting Sunny Beach Inn! You&apos;re checked out.</b></div>}
      {out === "0" && <div className="card center" role="status" style={{ borderLeft: "6px solid var(--coral)" }}><b>Couldn&apos;t check out. Please see security at the exit.</b></div>}
      {canLeave && (
        <form action={selfCheckout} className="card center">
          <h2 style={{ marginTop: 0 }}>Leaving the beach?</h2>
          <p className="muted" style={{ marginTop: 0 }}>Check yourself out here — no need to wait for security.</p>
          <input type="hidden" name="id" value={id} />
          <label>How many are leaving?{" "}
            <select name="n" defaultValue={t.inside}>{Array.from({ length: t.inside }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === t.inside ? `${n} (everyone)` : n}</option>)}</select>
          </label>{" "}
          <button className="btn">I&apos;m leaving</button>
        </form>
      )}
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
