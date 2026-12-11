import Link from "next/link";
import { q, TICKET_COLS, type Ticket } from "@/lib/db";
import { PASSES, ITEMS, money, usd, todayJM } from "@/lib/passes";
import { getCapacity, onBeach, phaseFor } from "@/lib/capacity";
import { setCapacity, checkPayment, setDemoTime, clearBeachAdmin } from "@/lib/actions";
import LiveTracker from "../LiveTracker";

export const dynamic = "force-dynamic";

export default async function Admin({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const sp = await searchParams;
  const today = todayJM();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : today;

  const CAPACITY = await getCapacity();
  const tickets = await q<Ticket>(`SELECT ${TICKET_COLS} FROM flow_ticket WHERE visit_date=$1 ORDER BY created_at DESC`, [date]);
  const paid = tickets.filter((t) => t.status === "paid");
  const revenue = paid.filter((t) => t.currency === "usd").reduce((s, t) => s + t.total, 0);
  const people = paid.reduce((s, t) => s + t.people, 0);
  const inside = await onBeach(date);
  const ph = await phaseFor(today);
  const [dt] = await q<{ value: string }>(`SELECT value FROM flow_setting WHERE key='demo_time'`);
  const arrived = paid.reduce((s, t) => s + Math.min(t.admitted_total, t.people), 0);
  const byPass = (Object.keys(PASSES) as (keyof typeof PASSES)[]).map((k) => {
    const ts = paid.filter((t) => t.pass === k);
    return { k, n: ts.length, people: ts.reduce((s, t) => s + t.people, 0), total: ts.filter((t) => t.currency === "usd").reduce((s, t) => s + t.total, 0) };
  });
  const items = await q<{ item: string; qty: string; used: string }>(
    `SELECT i.item, SUM(i.qty) qty, SUM(i.used) used FROM flow_item i JOIN flow_ticket t ON t.id=i.ticket_id WHERE t.visit_date=$1 AND t.status='paid' GROUP BY i.item ORDER BY i.item`, [date]);
  const events = await q<{ at: Date; kind: string; detail: string; ticket_id: string; name: string }>(
    `SELECT e.at, e.kind, e.detail, e.ticket_id, t.name FROM flow_event e LEFT JOIN flow_ticket t ON t.id=e.ticket_id WHERE (t.visit_date=$1 OR (e.ticket_id IS NULL AND (e.at AT TIME ZONE 'America/Jamaica')::date=$1)) ORDER BY e.at DESC LIMIT 60`, [date]);
  const time = (d: Date) => new Date(d).toLocaleTimeString("en-US", { timeZone: "America/Jamaica", hour: "numeric", minute: "2-digit" });

  return (
    <main className="wrap">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: ".5rem" }}>
        <div><h1 style={{ marginBottom: 0 }}>Admin · {date === today ? "Today" : date}</h1><p className="muted" style={{ marginTop: ".2rem" }}>Signed in as <b>Mrs Dibbs</b></p></div>
        <div style={{ display: "flex", gap: ".5rem", alignItems: "center" }}>
          <form style={{ display: "flex", gap: ".4rem" }}><input type="date" name="date" defaultValue={date} /><button className="btn">Go</button></form>
          <a className="btn sea" href="/staff" target="sbi-staff">Staff</a><a className="btn sea" href="/kitchen" target="sbi-kitchen">Kitchen</a>
          
        </div>
      </div>

      {date === today && <LiveTracker />}
      {date === today && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Closing time</h2>
          <p className="muted" style={{ marginTop: 0 }}>Entry and booking for today stop at <b>4 PM</b>. The beach closes at <b>5 PM</b> — security clears it, then marks it cleared so the count goes to zero.</p>
          <form action={setDemoTime} style={{ display: "flex", gap: ".4rem", alignItems: "center", flexWrap: "wrap" }}>
            <label>Demo clock (for showing the 4 PM / 5 PM rules):{" "}
              <select name="demo_time" defaultValue={dt?.value ?? ""}>
                <option value="">Real time</option><option value="15:30">3:30 PM</option><option value="16:00">4:00 PM</option><option value="16:45">4:45 PM</option><option value="17:00">5:00 PM</option>
              </select>
            </label>
            <button className="btn sea">Set</button>
            {dt && <b style={{ color: "var(--amber)" }}>Demo clock is ON ({dt.value})</b>}
          </form>
          {ph.phase === "beach_closed" && inside > 0 && (
            <form action={clearBeachAdmin} style={{ marginTop: ".6rem" }}><button className="btn" style={{ background: "var(--coral)" }}>Beach cleared — mark all {inside} as left</button></form>
          )}
        </div>
      )}
      <form action={setCapacity} className="card" style={{ display: "flex", gap: ".6rem", alignItems: "center", flexWrap: "wrap" }}>
        <b>Beach capacity</b><input type="number" name="capacity" min={1} max={1000} defaultValue={CAPACITY} style={{ width: 110 }} />
        <button className="btn">Save</button><span className="muted" style={{ fontSize: ".85rem" }}>Demo tip: set it low (e.g. 5) to show the beach filling up and a spot reopening when someone leaves.</span>
      </form>
      <div className="grid">
        <div className="card"><div className="muted">Sales (paid)</div><div className="stat">{usd(revenue)}</div><small className="muted">{paid.length} paid tickets</small></div>
        <div className="card"><div className="muted">On the beach now</div><div className="stat">{inside}<small> / {CAPACITY}</small></div><small className="muted">{CAPACITY - inside} spaces left</small></div>
        <div className="card"><div className="muted">Arrived / booked</div><div className="stat">{arrived}<small> / {people}</small></div><small className="muted">{people - arrived} still to arrive</small></div>
      </div>

      <div className="grid">
        <div className="card">
          <h2>By pass</h2>
          <table><thead><tr><th>Pass</th><th>Tickets</th><th>People</th><th>Sales</th></tr></thead>
            <tbody>{byPass.map((b) => <tr key={b.k}><td>{PASSES[b.k].name}</td><td>{b.n}</td><td>{b.people}</td><td>{usd(b.total)}</td></tr>)}</tbody></table>
        </div>
        <div className="card">
          <h2>Inclusions handed out</h2>
          {items.length ? (
            <table><thead><tr><th>Item</th><th>Used</th><th>Owed</th></tr></thead>
              <tbody>{items.map((i) => <tr key={i.item}><td>{ITEMS[i.item] ?? i.item}</td><td>{i.used}</td><td>{Number(i.qty) - Number(i.used)}</td></tr>)}</tbody></table>
          ) : <p className="none">No inclusions sold for this day.</p>}
        </div>
      </div>

      <div className="card">
        <h2>Tickets</h2>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Ref</th><th>Guest</th><th>Pass</th><th>People</th><th>Total</th><th>Status</th><th>In / Left</th></tr></thead>
            <tbody>
              {tickets.length ? tickets.map((t) => (
                <tr key={t.id}>
                  <td><Link href={`/ticket/${t.id}`} target="_blank">{t.ref}</Link></td>
                  <td>{t.name}<br /><small className="muted">{t.phone} · {t.email}</small></td>
                  <td>{PASSES[t.pass].name}{t.extra_chairs ? ` +${t.extra_chairs} chair` : ""}</td>
                  <td>{t.people}</td>
                  <td>{money(t.total, t.currency, t.jmd_display)}<br /><small className="muted">{t.lynk_ref ?? ""}</small></td>
                  <td><span className={`pill ${t.status}`}>{t.status}</span>{t.status === "pending" && t.stripe_session && <form action={checkPayment}><input type="hidden" name="id" value={t.id} /><input type="hidden" name="back" value="admin" /><button className="btn ghost" style={{ padding: ".2rem .6rem", fontSize: ".75rem", marginTop: ".3rem" }}>Check payment</button></form>}</td>
                  <td>{t.admitted_total}/{t.people} in · {t.left_total} left</td>
                </tr>
              )) : <tr><td colSpan={7} className="none">No tickets for this day yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2>Activity</h2>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Time</th><th>What</th><th>Guest</th><th>Detail</th></tr></thead>
            <tbody>
              {events.length ? events.map((e, i) => (
                <tr key={i}><td>{time(e.at)}</td><td>{({ order: "Order started", paid: "Paid", alert: "⚠ Check payment", declined: "Payment declined", in: "Entered", out: "Left (spot reopened)", out_quick: "Counted out (no scan)", closing: "Beach cleared", redeem: "Inclusion given" } as Record<string, string>)[e.kind] ?? e.kind}</td><td>{e.name}</td><td>{e.detail}</td></tr>
              )) : <tr><td colSpan={4} className="none">Nothing yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
