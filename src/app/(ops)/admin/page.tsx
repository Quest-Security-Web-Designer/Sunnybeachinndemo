import Link from "next/link";
import { q, TICKET_COLS, type Ticket } from "@/lib/db";
import { PASSES, ITEMS, money, usd, todayJM } from "@/lib/passes";
import { getCapacity, onBeach, phaseFor, cbSettings, cbBooked, holdFrom } from "@/lib/capacity";
import { setCapacity, checkPayment, setDemoTime, clearBeachAdmin, resendEmail, syncCloudbedsAdmin, setCloudbeds } from "@/lib/actions";
import { ensureCloudbedsFresh, cloudbedsStatus } from "@/lib/cloudbeds";
import LiveTracker from "../LiveTracker";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { opsAuthorized } from "@/lib/opsauth";

export const dynamic = "force-dynamic";

export default async function Admin({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  if (!opsAuthorized((await headers()).get("authorization"))) notFound(); // guest data: check here too, not only in middleware
  const sp = await searchParams;
  const today = todayJM();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : today;

  await ensureCloudbedsFresh(); // max ~4 s; never throws
  const CAPACITY = await getCapacity();
  const cbs = await cbSettings();
  const cbStat = await cloudbedsStatus();
  const cbDay = await cbBooked(date);
  const cbHoldDay = holdFrom(cbs, cbDay.units, cbDay.family);
  // Alerts that need a person: Cloudbeds problems, Stripe mismatches. Upcoming visits only.
  const alerts = await q<{ at: Date; detail: string; ticket_id: string; name: string; ref: string; d: string }>(
    `SELECT e.at, e.detail, e.ticket_id, t.name, t.ref, to_char(t.visit_date,'YYYY-MM-DD') d FROM flow_event e JOIN flow_ticket t ON t.id=e.ticket_id
     WHERE e.kind='alert' AND t.visit_date >= $1::date ORDER BY t.visit_date, e.at DESC LIMIT 40`, [today]);
  const overDays = await q<{ d: string; n: number }>(
    `WITH held AS (SELECT visit_date, SUM(people - left_total)::int n FROM flow_ticket WHERE visit_date >= $1::date AND visit_date < $1::date + 61 AND status='paid' GROUP BY visit_date),
          gone AS (SELECT visit_date, SUM(n)::int n FROM flow_exit WHERE visit_date >= $1::date GROUP BY visit_date)
     SELECT to_char(h.visit_date,'YYYY-MM-DD') d, (h.n - COALESCE(g.n,0))::int n FROM held h LEFT JOIN gone g USING (visit_date)
     WHERE h.n - COALESCE(g.n,0) > $2 ORDER BY 1`, [today, CAPACITY]);
  const jmTime = (iso: string | null) => (iso && /^\d{4}-/.test(iso) ? new Date(iso.slice(0, 24)).toLocaleString("en-US", { timeZone: "America/Jamaica", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never");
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
  const lastMail = new Map((await q<{ ticket_id: string; kind: string }>(
    `SELECT DISTINCT ON (e.ticket_id) e.ticket_id, e.kind FROM flow_event e JOIN flow_ticket t ON t.id=e.ticket_id WHERE t.visit_date=$1 AND e.kind IN ('emailed','email_failed') ORDER BY e.ticket_id, e.at DESC, e.id DESC`, [date])).map((r) => [r.ticket_id, r.kind]));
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
      <form action={setCloudbeds} className="card" style={{ display: "flex", gap: ".6rem", alignItems: "center", flexWrap: "wrap" }}>
        <b>Cloudbeds Day Pass units</b>
        <label>Total <input type="number" name="cb_units" min={0} max={200} defaultValue={cbs.units} style={{ width: 80 }} /></label>
        <label>Family <input type="number" name="cb_family_units" min={0} max={200} defaultValue={cbs.familyUnits} style={{ width: 80 }} /></label>
        <label>People per other unit <input type="number" name="cb_unit_people" min={1} max={4} defaultValue={cbs.unitPeople} style={{ width: 60 }} /></label>
        <label><input type="checkbox" name="cb_enabled" value="1" defaultChecked={cbs.enabled} /> Cloudbeds sync + hold on</label>
        <button className="btn">Save</button><span className="muted" style={{ fontSize: ".85rem" }}>Our site keeps back what Cloudbeds could still sell: each unsold Family unit counts as 4 people, any other unit as {cbs.unitPeople} (raise this if Cloudbeds lets one Beach Escape / Sunny Experience unit take more people).</span>
      </form>
      {(alerts.length > 0 || overDays.length > 0) && (
        <div className="card" style={{ borderLeft: "6px solid var(--coral)" }}>
          <h2 style={{ marginTop: 0 }}>⚠ Alerts</h2>
          {overDays.map((o) => <p key={o.d} style={{ margin: ".2rem 0" }}><b>Over capacity on <Link href={`/admin?date=${o.d}`}>{o.d}</Link>: {o.n} booked of {CAPACITY}</b> (Cloudbeds sold after we were full) — contact guests to move dates.</p>)}
          {alerts.length > 0 && (
            <table><thead><tr><th>Visit</th><th>Ref</th><th>Guest</th><th>Alert</th></tr></thead>
              <tbody>{alerts.map((a, i) => <tr key={i}><td><Link href={`/admin?date=${a.d}`}>{a.d}</Link></td><td><Link href={`/ticket/${a.ticket_id}`} target="_blank">{a.ref}</Link></td><td>{a.name}</td><td>{a.detail}</td></tr>)}</tbody></table>
          )}
        </div>
      )}
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Cloudbeds Day Pass</h2>
        {!cbStat.configured ? (
          <p className="muted" style={{ margin: 0 }}>Not connected (CLOUDBEDS_API_KEY is not set), so Cloudbeds sales are not imported. {cbs.enabled ? <>Still holding <b>{cbHoldDay}</b> spot{cbHoldDay === 1 ? "" : "s"} a day for what Cloudbeds could sell.</> : "Hold is OFF."}</p>
        ) : (
          <>
            <p style={{ marginTop: 0 }}>
              {date === today ? "Today" : date}: <b>{cbDay.people}</b> people booked on Cloudbeds ({cbDay.units} unit{cbDay.units === 1 ? "" : "s"}, {cbDay.family} Family) · holding <b>{cbHoldDay}</b> spot{cbHoldDay === 1 ? "" : "s"} for Cloudbeds{!cbs.enabled && " (hold and sync are OFF)"}
            </p>
            <p className="muted" style={{ fontSize: ".85rem" }}>
              Last sync attempt: {jmTime(cbStat.lastTry)} · last good sync: {jmTime(cbStat.lastOk)}{cbStat.lastResult && <> · {cbStat.lastResult}</>}
              {cbStat.lastError && <><br /><b style={{ color: "var(--coral)" }}>Last error: {cbStat.lastError}</b></>}
            </p>
            <form action={syncCloudbedsAdmin}><button className="btn sea">Sync Cloudbeds now</button> <small className="muted">(at most once a minute; it also syncs by itself every 10 minutes while the site is in use)</small></form>
          </>
        )}
      </div>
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
                  <td>{PASSES[t.pass].name}{t.source === "cloudbeds" && <><br /><span className="pill cloudbeds">Cloudbeds</span> <small className="muted">{t.ext_ref}</small></>}</td>
                  <td>{t.people}</td>
                  <td>{money(t.total, t.currency, t.jmd_display)}<br /><small className="muted">{t.lynk_ref ?? ""}</small></td>
                  <td><span className={`pill ${t.status}`}>{t.status}</span>{t.status === "pending" && t.stripe_session && <form action={checkPayment}><input type="hidden" name="id" value={t.id} /><input type="hidden" name="back" value="admin" /><button className="btn ghost" style={{ padding: ".2rem .6rem", fontSize: ".75rem", marginTop: ".3rem" }}>Check payment</button></form>}
                    {t.status === "paid" && <div style={{ marginTop: ".3rem" }}>
                      {t.emailed_at ? <small className="muted">emailed</small> : lastMail.get(t.id) === "email_failed" ? <small style={{ color: "var(--coral)", fontWeight: 700 }}>email failed</small> : null}
                      {t.email && <form action={resendEmail}><input type="hidden" name="id" value={t.id} /><button className="btn ghost" style={{ padding: ".2rem .6rem", fontSize: ".75rem", marginTop: ".2rem" }}>Resend email</button></form>}
                    </div>}</td>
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
                <tr key={i}><td>{time(e.at)}</td><td>{({ order: "Order started", paid: "Paid", alert: "⚠ Alert", changed: "Changed (Cloudbeds)", setting: "Setting", declined: "Payment declined", in: "Entered", out: "Left (spot reopened)", out_quick: "Counted out (no scan)", closing: "Beach cleared", redeem: "Inclusion given", emailed: "Receipt emailed", email_failed: "Email failed", cb_unconfirmed: "Awaiting Cloudbeds confirmation" } as Record<string, string>)[e.kind] ?? e.kind}</td><td>{e.name}</td><td>{e.detail}</td></tr>
              )) : <tr><td colSpan={4} className="none">Nothing yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
