"use server";
import { randomBytes } from "crypto";
import { redirect } from "next/navigation";
import { siteUrl } from "./site";
import { createCheckout, stripeEnabled } from "./stripe";
import { confirmPayment } from "./payments";
import { emailEnabled, scheduleTicketEmail, sendTicketEmail } from "./email";
import { q, tx, newRef, TICKET_COLS, type Ticket, type ItemRow } from "./db";
import type { PoolClient } from "pg";
import { quote, todayJM, ITEMS, jmdSum, PASSES, type PassKey } from "./passes";
import { closedForToday, getCapacity, taken, onBeach, phaseFor, cbHold } from "./capacity";
import { ensureCloudbedsFresh, syncCloudbedsNow } from "./cloudbeds";
import { revalidatePath } from "next/cache";

const STAFF = "Security Guard 1";
const KITCHEN = "Kitchen";

const int = (v: FormDataEntryValue | null) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : -1;
};
const str = (v: FormDataEntryValue | null, max = 120) => String(v ?? "").trim().slice(0, max);

const FULLY_BOOKED = "Sorry, this date is fully booked. Please pick another day.";

export async function createOrder(_: unknown, fd: FormData): Promise<{ error?: string; full?: boolean }> {
  const pass = str(fd.get("pass")) as PassKey;
  const order = { pass, adults: int(fd.get("adults")), children: int(fd.get("children")) };
  const qq = quote(order);
  if (!qq) return { error: "That combination isn't allowed. Check the number of people for this pass." };
  const date = str(fd.get("date"), 10);
  const today = todayJM();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) return { error: "Pick today or a future date." };
  if (await closedForToday(date)) return { error: "Bookings for today closed at 4 PM (the beach closes at 5 PM). Please pick another day." };
  const name = str(fd.get("name"));
  const phone = str(fd.get("phone"), 30);
  const email = str(fd.get("email"));
  if (name.length < 2 || phone.length < 7 || !/^\S+@\S+\.\S+$/.test(email)) return { error: "Enter your name, phone and a valid email." };

  await ensureCloudbedsFresh(); // pick up recent Cloudbeds sales first (max ~4 s, never throws)
  const id = randomBytes(16).toString("base64url");
  const ref = newRef();
  const full = await tx(async (c) => {
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('flow-cap-' || $1))`, [date]);
    const cap = await getCapacity(c);
    const t = await taken(date, c);
    // Keep back what Cloudbeds could still sell for this day (0 when Cloudbeds is off).
    if (t + qq.people + (await cbHold(date, c)) > cap) return true;
    await c.query(
      `INSERT INTO flow_ticket (id, ref, pass, adults, children, people, visit_date, name, phone, email, total, currency, jmd_display)
       VALUES ($1,$11,$2,$3,$4,$5,$6,$7,$8,$9,$10,'usd',$12)`,
      [id, pass, order.adults, order.children, qq.people, date, name, phone, email, qq.total, ref, jmdSum(qq.lineItems)],
    );
    for (const [item, qty] of Object.entries(qq.items)) {
      await c.query(`INSERT INTO flow_item (ticket_id, item, qty) VALUES ($1,$2,$3)`, [id, item, qty]);
    }
    await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'order',$2)`, [id, qq.lines.join("; ")]);
    return false;
  });
  // Patrons never see capacity numbers: same message whether the day is full or just can't fit this group.
  if (full) return { error: FULLY_BOOKED, full: true };
  if (!stripeEnabled()) redirect(`/pay/${id}`);

  const baseUrl = await siteUrl();
  let url: string | null = null;
  try {
    const sess = await createCheckout({ ticketId: id, ref, email, lineItems: qq.lineItems, baseUrl, description: `Sunny Beach Inn ${PASSES[pass].name} · ${date} · ${ref}` });
    await q(`UPDATE flow_ticket SET stripe_session=$2, pay_url=$3 WHERE id=$1`, [id, sess.id, sess.url]);
    url = sess.url;
  } catch (e) {
    await q(`UPDATE flow_ticket SET status='declined' WHERE id=$1 AND status='pending'`, [id]);
    await q(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'declined',$2)`, [id, `Could not start checkout: ${(e as Error).message}`.slice(0, 300)]);
    return { error: "We couldn't open the secure payment page. Nothing was charged. Please try again in a moment." };
  }
  if (!url) return { error: "We couldn't open the secure payment page. Nothing was charged." };
  redirect(url);
}

export async function simApprove(fd: FormData) { return simResult(fd, true); }
export async function simDecline(fd: FormData) { return simResult(fd, false); }

async function simResult(fd: FormData, approve: boolean) {
  const id = str(fd.get("id"), 40);
  if (stripeEnabled()) redirect(`/pay/${id}`); // real payments are on: the simulator must never issue tickets
  const ref = "pi_sim_" + randomBytes(6).toString("hex");
  let why: "declined" | "full" | "closed" = "declined";
  let nowPaid = false;
  await tx(async (c) => {
    const [t] = (await c.query(`SELECT status FROM flow_ticket WHERE id=$1 FOR UPDATE`, [id])).rows;
    if (!t || t.status !== "pending") return; // idempotent: only a pending order can change
    if (approve) {
      const [tk] = (await c.query(`SELECT to_char(visit_date,'YYYY-MM-DD') d, people FROM flow_ticket WHERE id=$1`, [id])).rows;
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('flow-cap-' || $1))`, [tk.d]);
      if (await closedForToday(tk.d, c)) { approve = false; why = "closed"; }
      else if ((await taken(tk.d, c, id)) + tk.people + (await cbHold(tk.d, c)) > (await getCapacity(c))) { approve = false; why = "full"; }
    }
    if (approve) {
      await c.query(`UPDATE flow_ticket SET status='paid', lynk_ref=$2, paid_at=now() WHERE id=$1`, [id, ref]);
      await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'paid',$2)`, [id, `Stripe (simulated) ${ref}`]);
      nowPaid = true;
    } else {
      await c.query(`UPDATE flow_ticket SET status='declined' WHERE id=$1`, [id]);
      const detail = why === "full" ? "Not charged: day filled up during checkout" : why === "closed" ? "Not charged: bookings for that day closed" : "Card declined (simulated Stripe)";
      await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'declined',$2)`, [id, detail]);
    }
  });
  // No real payment here, so no email unless explicitly opted in (EMAIL_SIMULATED=1, never on a public site):
  // otherwise anyone could make the inn email any address for free.
  if (nowPaid && process.env.EMAIL_SIMULATED?.trim() === "1") await scheduleTicketEmail(id);
  redirect(approve ? `/ticket/${id}` : `/pay/${id}?${why === "declined" ? "declined" : why}=1`);
}

/* ---------- Scanning ---------- */

export type ScanView = {
  ok: boolean;
  message: string;
  tone: "green" | "amber" | "red";
  ticket?: Pick<Ticket, "id" | "ref" | "pass" | "people" | "adults" | "children" | "name" | "visit_date" | "status" | "inside" | "admitted_total" | "left_total" | "source">;
  /** Cloudbeds: the reservation number and the codes of the other passes on the same reservation. */
  cloudbeds?: { reservation: string; others: string[] };
  items?: { item: string; label: string; qty: number; used: number }[];
};

async function resolve(raw: string): Promise<string | null> {
  const s = raw.trim();
  const m = s.match(/\/ticket\/([A-Za-z0-9_-]{22})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{22}$/.test(s)) return s;
  const ref = s.toUpperCase().replace(/[\s-]/g, "");
  if (/^[A-Z0-9]{6}$/.test(ref)) {
    const [r] = await q<{ id: string }>(`SELECT id FROM flow_ticket WHERE ref=$1`, [ref]);
    return r?.id ?? null;
  }
  // Cloudbeds reservation number (e.g. 65J0M3AG69): its first pass, today's first.
  if (/^[A-Z0-9]{8,16}$/.test(ref)) {
    const [r] = await q<{ id: string }>(
      `SELECT id FROM flow_ticket WHERE source='cloudbeds' AND upper(split_part(ext_ref, ':', 1))=$1
       ORDER BY (visit_date=$2::date) DESC, (status='paid') DESC, length(ext_ref), ext_ref LIMIT 1`, [ref, todayJM()]);
    return r?.id ?? null;
  }
  return null;
}
const BAD = (why: string): ScanView => ({ ok: false, tone: "red", message: why });


async function view(id: string, message?: string, tone?: ScanView["tone"]): Promise<ScanView> {
  const [t] = await q<Ticket>(`SELECT ${TICKET_COLS} FROM flow_ticket WHERE id=$1`, [id]);
  if (!t) return BAD("CODE NOT FOUND — check the code and try again. Do not admit.");
  const items = (await q<ItemRow>(`SELECT * FROM flow_item WHERE ticket_id=$1 ORDER BY item`, [id])).map((i) => ({ item: i.item, label: ITEMS[i.item] ?? i.item, qty: i.qty, used: i.used }));
  let auto: string;
  let autoTone: ScanView["tone"];
  const today = todayJM();
  if (t.status !== "paid") { auto = "NOT PAID — do not admit."; autoTone = "red"; }
  else if (t.visit_date !== today) { auto = `WRONG DAY — ticket is for ${t.visit_date}.`; autoTone = "red"; }
  else if (t.admitted_total >= t.people) { auto = t.inside ? `VALID TICKET — all ${t.people} already checked in (${t.inside} on the beach).` : `TICKET USED — all ${t.people} have entered and left. Do not admit.`; autoTone = t.inside ? "green" : "amber"; }
  else { auto = `VALID — ${t.people - t.admitted_total} of ${t.people} can enter.`; autoTone = "green"; }
  let cloudbeds: ScanView["cloudbeds"];
  if (t.source === "cloudbeds" && t.ext_ref) {
    const reservation = t.ext_ref.split(":")[0];
    const others = (await q<{ ref: string }>(`SELECT ref FROM flow_ticket WHERE source='cloudbeds' AND split_part(ext_ref, ':', 1)=$1 AND id<>$2 AND status='paid' ORDER BY length(ext_ref), ext_ref`, [reservation, t.id])).map((r) => r.ref);
    cloudbeds = { reservation, others };
  }
  return {
    cloudbeds,
    ok: t.status === "paid" && t.visit_date === today,
    message: message ?? auto,
    tone: tone ?? autoTone,
    ticket: { id: t.id, ref: t.ref, pass: t.pass, people: t.people, adults: t.adults, children: t.children, name: t.name, visit_date: t.visit_date, status: t.status, inside: t.inside, admitted_total: t.admitted_total, left_total: t.left_total, source: t.source },
    items,
  };
}

export async function scan(raw: string): Promise<ScanView> {
  if (!raw.trim()) return BAD("Enter or scan a code first.");
  const id = await resolve(raw);
  if (!id) return BAD("CODE NOT FOUND — check the code and try again. Do not admit.");
  return view(id);
}

export async function gateMove(rawId: string, dir: "in" | "out", n: number): Promise<ScanView> {
  const id = await resolve(rawId);
  if (!id) return BAD("CODE NOT FOUND.");
  if (!Number.isInteger(n) || n < 1 || n > 50) return view(id, "Pick how many people.", "red");
  const today = todayJM();
  const res = await tx(async (c) => {
    // Lock the day so two gates can't both take the last spots.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('flow-gate-' || $1))`, [today]);
    const [t] = (await c.query(`SELECT status, to_char(visit_date,'YYYY-MM-DD') AS d, people, inside, admitted_total FROM flow_ticket WHERE id=$1 FOR UPDATE`, [id])).rows;
    if (!t) return { msg: "CODE NOT FOUND.", tone: "red" as const };
    if (t.status !== "paid") return { msg: "NOT PAID — do not admit.", tone: "red" as const };
    if (t.d !== today) return { msg: `WRONG DAY — ticket is for ${t.d}.`, tone: "red" as const };
    if (dir === "in") {
      if (await closedForToday(today, c)) return { msg: "ENTRY CLOSED — no entry after 4 PM (beach closes at 5 PM).", tone: "red" as const };
      if (t.admitted_total + n > t.people) return { msg: t.admitted_total >= t.people ? "Everyone on this ticket has already entered. Do not admit." : `Only ${t.people - t.admitted_total} more can enter on this ticket.`, tone: "red" as const };
      const cap = await getCapacity(c);
      const here = await onBeach(today, c);
      if (here + n > cap) return { msg: `BEACH FULL — ${here}/${cap} on the beach. Wait for someone to leave.`, tone: "red" as const };
      await c.query(`UPDATE flow_ticket SET inside = inside + $2, admitted_total = admitted_total + $2 WHERE id=$1`, [id, n]);
      await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'in',$2)`, [id, `${n} entered · ${STAFF}`]);
      return { msg: `ADMITTED ${n}. Welcome!`, tone: "green" as const };
    } else {
      return checkOut(c, id, t.inside, n, STAFF, today);
    }
  });
  return view(id, res.msg, res.tone);
}

async function spotsMsg(c: PoolClient, today: string) {
  const cap = await getCapacity(c);
  const open = Math.max(0, cap - (await taken(today, c)) - (await cbHold(today, c)));
  const closed = await closedForToday(today, c);
  return closed ? `${await onBeach(today, c)} still on the beach.` : `${open} of ${cap} spots now available.`;
}

async function checkOut(c: PoolClient, id: string, inside: number, n: number, who: string, today: string) {
  if (inside < 1) return { msg: "Nobody from this ticket is on the beach.", tone: "red" as const };
  if (n > inside) return { msg: `Only ${inside} from this ticket are on the beach.`, tone: "red" as const };
  await c.query(`UPDATE flow_ticket SET inside = inside - $2, left_total = left_total + $2 WHERE id=$1`, [id, n]);
  await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'out',$2)`, [id, `${n} left · ${who}`]);
  return { msg: `${n} LEFT — ${await spotsMsg(c, today)}`, tone: "amber" as const };
}

/** Guest checks themselves out (ticket page "I'm leaving" or the exit-sign page). Holding the ticket link/code is enough. */
async function selfOut(id: string, n: number, how: string): Promise<{ ok: boolean; msg: string }> {
  const today = todayJM();
  if (!Number.isInteger(n) || n < 1 || n > 50) return { ok: false, msg: "Pick how many are leaving." };
  return tx(async (c) => {
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('flow-gate-' || $1))`, [today]);
    const [t] = (await c.query(`SELECT status, to_char(visit_date,'YYYY-MM-DD') AS d, inside FROM flow_ticket WHERE id=$1 FOR UPDATE`, [id])).rows;
    if (!t || t.status !== "paid" || t.d !== today) return { ok: false, msg: "This pass isn't on the beach today." };
    const r = await checkOut(c, id, t.inside, n, how, today);
    return { ok: r.tone !== "red", msg: r.tone === "red" ? r.msg : "Thanks for visiting Sunny Beach Inn! You're checked out." };
  });
}

export async function selfCheckout(fd: FormData) {
  const id = str(fd.get("id"), 40);
  const fromSign = fd.get("from") === "sign";
  const r = await selfOut(id, int(fd.get("n")), fromSign ? "self check-out (exit sign)" : "self check-out (ticket page)");
  redirect(fromSign ? `/leave?out=${r.ok ? "1" : "0"}` : `/ticket/${id}?out=${r.ok ? "1" : "0"}`);
}

export async function leaveByCode(_: unknown, fd: FormData): Promise<{ ok?: boolean; msg?: string }> {
  const raw = str(fd.get("code"), 80);
  const id = await resolve(raw);
  if (!id) return { ok: false, msg: "Code not found. Check the code on your pass and try again." };
  return selfOut(id, int(fd.get("n")), "self check-out (exit sign)");
}

/** Security counts people walking out without scanning. Keeps the headcount accurate. */
export async function quickExit(n: number): Promise<{ ok: boolean; msg: string }> {
  const today = todayJM();
  if (!Number.isInteger(n) || n < 1 || n > 20) return { ok: false, msg: "Pick how many left." };
  return tx(async (c) => {
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('flow-gate-' || $1))`, [today]);
    const here = await onBeach(today, c);
    if (n > here) return { ok: false, msg: `Only ${here} counted on the beach.` };
    await c.query(`INSERT INTO flow_exit (visit_date, n, source) VALUES ($1,$2,'quick')`, [today, n]);
    await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES (NULL,'out_quick',$1)`, [`${n} counted out at the exit (no scan) · ${STAFF}`]);
    return { ok: true, msg: `${n} counted out — ${await spotsMsg(c, today)}` };
  });
}

/** 5 PM: everyone still counted on the beach is marked as left. */
export async function clearBeach(fd?: FormData): Promise<{ ok: boolean; msg: string }> {
  const today = todayJM();
  const who = fd ? "Mrs Dibbs" : STAFF;
  const res = await tx(async (c) => {
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('flow-gate-' || $1))`, [today]);
    const p = await phaseFor(today, c);
    if (p.phase !== "beach_closed") return { ok: false, msg: "The beach closes at 5 PM. Clearing is only available after closing." };
    const rows = (await c.query(`UPDATE flow_ticket SET left_total = left_total + inside, inside = 0 WHERE visit_date=$1 AND status='paid' AND inside > 0 RETURNING id, (left_total) AS lt`, [today])).rows;
    for (const r of rows) await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'out',$2)`, [r.id, `Marked left at closing · ${who}`]);
    await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES (NULL,'closing',$1)`, [`Beach cleared at closing (${rows.length} ticket${rows.length === 1 ? "" : "s"}) · ${who}`]);
    return { ok: true, msg: `Beach cleared — everyone marked as left (${rows.length} ticket${rows.length === 1 ? "" : "s"}).` };
  });
  if (fd) revalidatePath("/admin");
  return res;
}
export async function clearBeachAdmin(fd: FormData) { await clearBeach(fd); }

/** Demo only: pretend it's a given time today, to show the 4 PM / 5 PM rules. Empty = real time. */
export async function setDemoTime(fd: FormData) {
  const v = str(fd.get("demo_time"), 5);
  if (/^\d{2}:\d{2}$/.test(v)) {
    await q(`INSERT INTO flow_setting (key, value) VALUES ('demo_time',$1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [v]);
  } else {
    await q(`DELETE FROM flow_setting WHERE key='demo_time'`);
  }
  revalidatePath("/admin");
}

export async function redeem(rawId: string, item: string, station: "kitchen" | "staff" = "staff"): Promise<ScanView> {
  const id = await resolve(rawId);
  if (!id) return BAD("CODE NOT FOUND.");
  const who = station === "kitchen" ? KITCHEN : STAFF;
  const today = todayJM();
  const res = await tx(async (c) => {
    const [t] = (await c.query(`SELECT status, to_char(visit_date,'YYYY-MM-DD') AS d, inside FROM flow_ticket WHERE id=$1 FOR UPDATE`, [id])).rows;
    if (!t || t.status !== "paid") return { msg: "Not a paid ticket.", tone: "red" as const };
    if (t.d !== today) return { msg: `Ticket is for ${t.d}, not today.`, tone: "red" as const };
    if (t.inside < 1) return { msg: "Guest isn't checked in on the beach — send them to the gate first.", tone: "red" as const };
    const r = await c.query(`UPDATE flow_item SET used = used + 1 WHERE ticket_id=$1 AND item=$2 AND used < qty RETURNING qty, used`, [id, item]);
    if (!r.rowCount) return { msg: `No ${ITEMS[item] ?? item} left on this ticket — guest pays for extras.`, tone: "red" as const };
    await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'redeem',$2)`, [id, `${ITEMS[item] ?? item} (${r.rows[0].used}/${r.rows[0].qty}) · ${who}`]);
    return { msg: `GIVE 1 ${(ITEMS[item] ?? item).toUpperCase()} (${r.rows[0].used}/${r.rows[0].qty} used)`, tone: "green" as const };
  });
  return view(id, res.msg, res.tone);
}

export async function setCapacity(fd: FormData) {
  const n = Number(fd.get("capacity"));
  if (Number.isInteger(n) && n >= 1 && n <= 1000) {
    await q(`INSERT INTO flow_setting (key, value) VALUES ('capacity', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(n)]);
    await q(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES (NULL, 'setting', $1)`, [`Capacity set to ${n} · Mrs Dibbs`]);
  }
  revalidatePath("/admin");
}

/** "I've paid" / admin "Check payment": one Stripe lookup for a pending ticket. */
export async function checkPayment(fd: FormData) {
  const id = str(fd.get("id"), 40);
  const back = str(fd.get("back"), 20);
  const st = await confirmPayment(id);
  if (back === "admin") { revalidatePath("/admin"); return; }
  redirect(st === "paid" ? `/ticket/${id}` : `/pay/${id}?checked=1`);
}

/**
 * Admin "Resend email": clears the sent mark and sends again. Refused within 2 minutes of the last send, and
 * after 5 send attempts (sent or failed) for the ticket in the last 24 hours.
 * NOTE: like every admin action in this demo, there is no sign-in yet; add the admin check here when it exists.
 */
export async function resendEmail(fd: FormData) {
  const id = str(fd.get("id"), 40);
  if (emailEnabled()) {
    // One atomic step, so two clicks can't both clear the mark (and an in-flight send isn't cleared).
    const r = await q(
      `UPDATE flow_ticket SET emailed_at=NULL WHERE id=$1 AND status='paid'
         AND (emailed_at IS NULL OR emailed_at < now() - interval '2 minutes')
         AND NOT EXISTS (SELECT 1 FROM flow_event WHERE ticket_id=$1 AND kind IN ('emailed','email_failed') AND at > now() - interval '2 minutes')
         AND (SELECT COUNT(*) FROM flow_event WHERE ticket_id=$1 AND kind IN ('emailed','email_failed') AND at > now() - interval '24 hours') < 5
       RETURNING id`,
      [id],
    );
    if (r.length) await sendTicketEmail(id);
  }
  revalidatePath("/admin");
}

/* ---------- Cloudbeds (admin) ---------- */

/** Admin "Sync Cloudbeds now" (at most once a minute). Result/errors are shown from the stored status. */
export async function syncCloudbedsAdmin() {
  await syncCloudbedsNow();
  revalidatePath("/admin");
}

/** Admin: Cloudbeds Day Pass units (total and Family) used for the hold-back, and the on/off switch. */
export async function setCloudbeds(fd: FormData) {
  const units = Number(fd.get("cb_units"));
  const fam = Number(fd.get("cb_family_units"));
  const on = fd.get("cb_enabled") === "1" ? "1" : "0";
  const per = Number(fd.get("cb_unit_people") ?? 1);
  const put = (k: string, v: string) => q(`INSERT INTO flow_setting (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, v]);
  if (Number.isInteger(units) && units >= 0 && units <= 200 && Number.isInteger(fam) && fam >= 0 && fam <= units && Number.isInteger(per) && per >= 1 && per <= 4) {
    await put("cb_units", String(units));
    await put("cb_family_units", String(fam));
    await put("cb_unit_people", String(per));
    await put("cb_enabled", on);
    await q(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES (NULL, 'setting', $1)`, [`Cloudbeds ${on === "1" ? "on" : "off"} · ${units} Day Pass units, ${fam} Family, ${per} per other unit · Mrs Dibbs`]);
  }
  revalidatePath("/admin");
}
