"use server";
import { randomBytes } from "crypto";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { q, tx, TICKET_COLS, type Ticket, type ItemRow } from "./db";
import { quote, todayJM, CAPACITY, ITEMS, type PassKey } from "./passes";
import { checkPassword, makeToken, requireRole, STAFF_COOKIE } from "./auth";

const int = (v: FormDataEntryValue | null) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : -1;
};
const str = (v: FormDataEntryValue | null, max = 120) => String(v ?? "").trim().slice(0, max);

export async function createOrder(_: unknown, fd: FormData): Promise<{ error?: string }> {
  const pass = str(fd.get("pass")) as PassKey;
  const order = { pass, adults: int(fd.get("adults")), children: int(fd.get("children")), extraChairs: int(fd.get("extraChairs")) };
  const qq = quote(order);
  if (!qq) return { error: "That combination isn't allowed. Check the number of people for this pass." };
  const date = str(fd.get("date"), 10);
  const today = todayJM();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) return { error: "Pick today or a future date." };
  const name = str(fd.get("name"));
  const phone = str(fd.get("phone"), 30);
  const email = str(fd.get("email"));
  if (name.length < 2 || phone.length < 7 || !/^\S+@\S+\.\S+$/.test(email)) return { error: "Enter your name, phone and a valid email." };

  const id = randomBytes(16).toString("base64url");
  await tx(async (c) => {
    await c.query(
      `INSERT INTO flow_ticket (id, pass, adults, children, people, extra_chairs, visit_date, name, phone, email, total)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, pass, order.adults, order.children, qq.people, order.extraChairs, date, name, phone, email, qq.total],
    );
    for (const [item, qty] of Object.entries(qq.items)) {
      await c.query(`INSERT INTO flow_item (ticket_id, item, qty) VALUES ($1,$2,$3)`, [id, item, qty]);
    }
    await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'order',$2)`, [id, qq.lines.join("; ")]);
  });
  redirect(`/pay/${id}`);
}

export async function lynkApprove(fd: FormData) { return lynkResult(fd, true); }
export async function lynkDecline(fd: FormData) { return lynkResult(fd, false); }

async function lynkResult(fd: FormData, approve: boolean) {
  const id = str(fd.get("id"), 40);
  const ref = "LYNK-" + randomBytes(4).toString("hex").toUpperCase();
  await tx(async (c) => {
    const [t] = (await c.query(`SELECT status FROM flow_ticket WHERE id=$1 FOR UPDATE`, [id])).rows;
    if (!t || t.status !== "pending") return; // idempotent: only a pending order can change
    if (approve) {
      await c.query(`UPDATE flow_ticket SET status='paid', lynk_ref=$2, paid_at=now() WHERE id=$1`, [id, ref]);
      await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'paid',$2)`, [id, `Lynk ${ref}`]);
    } else {
      await c.query(`UPDATE flow_ticket SET status='declined' WHERE id=$1`, [id]);
      await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'declined','Lynk payment declined')`, [id]);
    }
  });
  redirect(approve ? `/ticket/${id}` : `/pay/${id}?declined=1`);
}

export async function login(_: unknown, fd: FormData): Promise<{ error?: string }> {
  const role = checkPassword(str(fd.get("role")), str(fd.get("password")));
  if (!role) return { error: "Wrong password." };
  (await cookies()).set(STAFF_COOKIE, makeToken(role), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 12 * 3600 });
  redirect(role === "admin" ? "/admin" : "/staff");
}

export async function logout() {
  (await cookies()).delete(STAFF_COOKIE);
  redirect("/staff/login");
}

/* ---------- Scanning ---------- */

export type ScanView = {
  ok: boolean;
  message: string;
  tone: "green" | "amber" | "red";
  ticket?: Pick<Ticket, "id" | "pass" | "people" | "adults" | "children" | "name" | "visit_date" | "status" | "inside" | "admitted_total">;
  items?: { item: string; label: string; qty: number; used: number }[];
  onSite?: number;
};

function parseCode(raw: string): string {
  const s = raw.trim();
  const m = s.match(/\/ticket\/([A-Za-z0-9_-]{22})/);
  if (m) return m[1];
  return s.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 22);
}

async function onSite(): Promise<number> {
  const [r] = await q<{ n: string }>(`SELECT COALESCE(SUM(inside),0) AS n FROM flow_ticket WHERE visit_date = $1`, [todayJM()]);
  return Number(r.n);
}

async function view(id: string, message?: string, tone?: ScanView["tone"]): Promise<ScanView> {
  const [t] = await q<Ticket>(`SELECT ${TICKET_COLS} FROM flow_ticket WHERE id=$1`, [id]);
  if (!t) return { ok: false, tone: "red", message: "NOT A VALID TICKET — do not admit.", onSite: await onSite() };
  const items = (await q<ItemRow>(`SELECT * FROM flow_item WHERE ticket_id=$1 ORDER BY item`, [id])).map((i) => ({ item: i.item, label: ITEMS[i.item] ?? i.item, qty: i.qty, used: i.used }));
  let auto: string;
  let autoTone: ScanView["tone"];
  const today = todayJM();
  if (t.status !== "paid") { auto = "NOT PAID — do not admit."; autoTone = "red"; }
  else if (t.visit_date !== today) { auto = `WRONG DAY — ticket is for ${t.visit_date}.`; autoTone = "red"; }
  else if (t.inside >= t.people) { auto = `ALL ${t.people} ALREADY INSIDE — do not admit again.`; autoTone = "amber"; }
  else { auto = `VALID — ${t.people - t.inside} of ${t.people} can enter.`; autoTone = "green"; }
  return {
    ok: t.status === "paid" && t.visit_date === today,
    message: message ?? auto,
    tone: tone ?? autoTone,
    ticket: { id: t.id, pass: t.pass, people: t.people, adults: t.adults, children: t.children, name: t.name, visit_date: t.visit_date, status: t.status, inside: t.inside, admitted_total: t.admitted_total },
    items,
    onSite: await onSite(),
  };
}

export async function scan(raw: string): Promise<ScanView> {
  await requireRole("gate", "service");
  const id = parseCode(raw);
  if (id.length !== 22) return { ok: false, tone: "red", message: "NOT A VALID TICKET — do not admit.", onSite: await onSite() };
  return view(id);
}

export async function gateMove(rawId: string, dir: "in" | "out", n: number): Promise<ScanView> {
  await requireRole("gate");
  const id = parseCode(rawId);
  if (!Number.isInteger(n) || n < 1 || n > 50) return view(id, "Pick how many people.", "red");
  const today = todayJM();
  const res = await tx(async (c) => {
    // Lock the day so two gates can't both take the last spots.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('flow-gate-' || $1))`, [today]);
    const [t] = (await c.query(`SELECT status, to_char(visit_date,'YYYY-MM-DD') AS d, people, inside FROM flow_ticket WHERE id=$1 FOR UPDATE`, [id])).rows;
    if (!t) return { msg: "NOT A VALID TICKET — do not admit.", tone: "red" as const };
    if (t.status !== "paid") return { msg: "NOT PAID — do not admit.", tone: "red" as const };
    if (t.d !== today) return { msg: `WRONG DAY — ticket is for ${t.d}.`, tone: "red" as const };
    if (dir === "in") {
      if (t.inside + n > t.people) return { msg: `Only ${t.people - t.inside} more can enter on this ticket.`, tone: "red" as const };
      const [s] = (await c.query(`SELECT COALESCE(SUM(inside),0)::int AS n FROM flow_ticket WHERE visit_date=$1`, [today])).rows;
      if (s.n + n > CAPACITY) return { msg: `BEACH FULL — ${s.n}/${CAPACITY} on site. Wait for people to leave.`, tone: "red" as const };
      await c.query(`UPDATE flow_ticket SET inside = inside + $2, admitted_total = admitted_total + $2 WHERE id=$1`, [id, n]);
      await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'in',$2)`, [id, `${n} entered`]);
      return { msg: `ADMITTED ${n}. Welcome!`, tone: "green" as const };
    } else {
      if (n > t.inside) return { msg: `Only ${t.inside} from this ticket are inside.`, tone: "red" as const };
      await c.query(`UPDATE flow_ticket SET inside = inside - $2 WHERE id=$1`, [id, n]);
      await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'out',$2)`, [id, `${n} left`]);
      return { msg: `${n} LEFT — recorded for capacity.`, tone: "amber" as const };
    }
  });
  return view(id, res.msg, res.tone);
}

export async function redeem(rawId: string, item: string): Promise<ScanView> {
  await requireRole("service");
  const id = parseCode(rawId);
  const today = todayJM();
  const res = await tx(async (c) => {
    const [t] = (await c.query(`SELECT status, to_char(visit_date,'YYYY-MM-DD') AS d, inside FROM flow_ticket WHERE id=$1 FOR UPDATE`, [id])).rows;
    if (!t || t.status !== "paid") return { msg: "Not a paid ticket.", tone: "red" as const };
    if (t.d !== today) return { msg: `Ticket is for ${t.d}, not today.`, tone: "red" as const };
    if (t.inside < 1) return { msg: "Guest hasn't been checked in at the gate.", tone: "red" as const };
    const r = await c.query(`UPDATE flow_item SET used = used + 1 WHERE ticket_id=$1 AND item=$2 AND used < qty RETURNING qty, used`, [id, item]);
    if (!r.rowCount) return { msg: `No ${ITEMS[item] ?? item} left on this ticket — guest pays for extras.`, tone: "red" as const };
    await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'redeem',$2)`, [id, `${ITEMS[item] ?? item} (${r.rows[0].used}/${r.rows[0].qty})`]);
    return { msg: `GIVE 1 ${(ITEMS[item] ?? item).toUpperCase()} (${r.rows[0].used}/${r.rows[0].qty} used)`, tone: "green" as const };
  });
  return view(id, res.msg, res.tone);
}
