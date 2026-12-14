import { randomBytes } from "crypto";
import { Pool, type PoolClient } from "pg";

const g = globalThis as unknown as { __pool?: Pool; __schema?: Promise<void> };

function pool(): Pool {
  if (!g.__pool) {
    g.__pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  }
  return g.__pool;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS flow_ticket (
  id text PRIMARY KEY,
  pass text NOT NULL,
  adults int NOT NULL,
  children int NOT NULL,
  people int NOT NULL CHECK (people > 0),
  visit_date date NOT NULL,
  name text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL,
  total int NOT NULL CHECK (total > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','declined')),
  lynk_ref text,
  inside int NOT NULL DEFAULT 0 CHECK (inside >= 0 AND inside <= people),
  admitted_total int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  emailed_at timestamptz,
  source text NOT NULL DEFAULT 'site',
  ext_ref text
);
CREATE TABLE IF NOT EXISTS flow_item (
  ticket_id text NOT NULL REFERENCES flow_ticket(id),
  item text NOT NULL,
  qty int NOT NULL CHECK (qty > 0),
  used int NOT NULL DEFAULT 0 CHECK (used >= 0 AND used <= qty),
  PRIMARY KEY (ticket_id, item)
);
CREATE TABLE IF NOT EXISTS flow_event (
  id bigserial PRIMARY KEY,
  ticket_id text REFERENCES flow_ticket(id),
  kind text NOT NULL,
  detail text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS flow_event_at ON flow_event(at DESC);
CREATE INDEX IF NOT EXISTS flow_ticket_date ON flow_ticket(visit_date);
ALTER TABLE flow_ticket ADD COLUMN IF NOT EXISTS ref text;
ALTER TABLE flow_ticket ADD COLUMN IF NOT EXISTS left_total int NOT NULL DEFAULT 0;
UPDATE flow_ticket SET ref = upper(substr(md5(id),1,6)) WHERE ref IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS flow_ticket_ref ON flow_ticket(ref);
CREATE TABLE IF NOT EXISTS flow_setting (key text PRIMARY KEY, value text NOT NULL);
ALTER TABLE flow_ticket ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'jmd';
ALTER TABLE flow_ticket ADD COLUMN IF NOT EXISTS jmd_display int;
ALTER TABLE flow_ticket ADD COLUMN IF NOT EXISTS stripe_session text;
ALTER TABLE flow_ticket ADD COLUMN IF NOT EXISTS pay_url text;
CREATE TABLE IF NOT EXISTS flow_exit (
  id bigserial PRIMARY KEY,
  visit_date date NOT NULL,
  n int NOT NULL CHECK (n > 0),
  source text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
`;

/**
 * One-time migrations, applied in order and recorded in flow_migration.
 * Never edit a migration that has shipped; add a new one.
 */
const MIGRATIONS: { id: string; sql: string }[] = [
  {
    // Mrs Dibbs: no chair rentals/add-ons. Chairs included in the Day Pass / Family pass stay.
    // Guests who already PAID for an extra chair keep it (their flow_item row stays redeemable).
    // Unpaid orders that included one are cancelled (never charged) so totals always match line items.
    // Then the extra_chairs column goes.
    id: "2026-12-11-remove-extra-chairs-v2",
    sql: `DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='flow_ticket' AND column_name='extra_chairs') THEN
              INSERT INTO flow_event (ticket_id, kind, detail)
                SELECT id, 'declined', 'Cancelled before payment: chair add-on discontinued' FROM flow_ticket
                WHERE status='pending' AND extra_chairs > 0;
              UPDATE flow_ticket SET status='declined' WHERE status='pending' AND extra_chairs > 0;
              DELETE FROM flow_item i USING flow_ticket t
                WHERE i.ticket_id = t.id AND i.item = 'extra_chair' AND t.status <> 'paid';
              ALTER TABLE flow_ticket DROP COLUMN extra_chairs;
            END IF;
          END $$;`,
  },
  {
    // Receipt emails: set when a ticket's receipt + QR email is claimed/sent (exactly-once guard).
    id: "2026-12-11-ticket-emailed-at",
    sql: `ALTER TABLE flow_ticket ADD COLUMN IF NOT EXISTS emailed_at timestamptz;`,
  },
  {
    // Cloudbeds Day Pass import: where a ticket was sold, and the Cloudbeds room line it came from
    // ('<reservationID>:<n>'), unique so a re-run of the import can never create a second ticket.
    id: "2026-12-11-cloudbeds-import",
    sql: `ALTER TABLE flow_ticket ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'site';
          ALTER TABLE flow_ticket ADD COLUMN IF NOT EXISTS ext_ref text;
          DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='flow_ticket_source_check') THEN
              ALTER TABLE flow_ticket ADD CONSTRAINT flow_ticket_source_check CHECK (source IN ('site','cloudbeds'));
            END IF;
          END $$;
          CREATE UNIQUE INDEX IF NOT EXISTS flow_ticket_ext_ref ON flow_ticket(ext_ref);`,
  },
  {
    // Paid gate: a Cloudbeds ticket is only 'paid' once Cloudbeds shows the reservation fully paid.
    // The old importer marked EVERY active reservation 'paid' (confirmed is not the same as paid: card
    // guarantee, deposit, pay at property). So every imported ticket for today or later that nobody has used
    // yet goes back to 'pending' (it keeps its spot), emailed or not. cb_last_full is cleared so the next sync
    // is a full one and re-confirms each reservation with getReservation; tickets that are paid become 'paid'
    // again without a second email (sendTicketEmail only sends when emailed_at IS NULL).
    id: "2026-12-12-cloudbeds-paid-gate",
    sql: `INSERT INTO flow_event (ticket_id, kind, detail)
            SELECT t.id, 'cb_pending', 'Waiting for payment check in Cloudbeds (paid check added)' FROM flow_ticket t
            WHERE t.source='cloudbeds' AND t.status='paid' AND t.admitted_total=0 AND t.inside=0
              AND t.visit_date >= (now() AT TIME ZONE 'America/Jamaica')::date;
          UPDATE flow_ticket t SET status='pending', paid_at=NULL
            WHERE t.source='cloudbeds' AND t.status='paid' AND t.admitted_total=0 AND t.inside=0
              AND t.visit_date >= (now() AT TIME ZONE 'America/Jamaica')::date;
          DELETE FROM flow_event WHERE kind='cb_unconfirmed';
          DELETE FROM flow_setting WHERE key IN ('cb_last_full','cb_last_sync');`,
  },
  {
    // The public concept demo's payment simulator could mark site orders 'paid' with no payment (lynk_ref
    // 'pi_sim_…'). Those passes are void: unused ones for today or later are cancelled (spot released).
    id: "2026-12-12-void-simulated-payments",
    sql: `INSERT INTO flow_event (ticket_id, kind, detail)
            SELECT t.id, 'declined', 'Void: test payment from the old demo checkout (no money taken)' FROM flow_ticket t
            WHERE t.source<>'cloudbeds' AND t.status='paid' AND t.lynk_ref LIKE 'pi\\_sim\\_%' AND t.admitted_total=0 AND t.inside=0
              AND t.visit_date >= (now() AT TIME ZONE 'America/Jamaica')::date;
          UPDATE flow_ticket t SET status='declined'
            WHERE t.source<>'cloudbeds' AND t.status='paid' AND t.lynk_ref LIKE 'pi\\_sim\\_%' AND t.admitted_total=0 AND t.inside=0
              AND t.visit_date >= (now() AT TIME ZONE 'America/Jamaica')::date;`,
  },
  {
    // Only Cloudbeds takes money. Every other 'paid' pass came from the retired demo checkout (simulator
    // 'LYNK-'/'SIM-'/'pi_sim_' refs, Stripe test mode): unused ones for today or later are void (spot released).
    id: "2026-12-14-void-non-cloudbeds-paid",
    sql: `INSERT INTO flow_event (ticket_id, kind, detail)
            SELECT t.id, 'declined', 'Void: not a Cloudbeds booking (old demo checkout, no money taken)' FROM flow_ticket t
            WHERE t.source<>'cloudbeds' AND t.status='paid' AND t.admitted_total=0 AND t.inside=0
              AND t.visit_date >= (now() AT TIME ZONE 'America/Jamaica')::date;
          UPDATE flow_ticket t SET status='declined'
            WHERE t.source<>'cloudbeds' AND t.status='paid' AND t.admitted_total=0 AND t.inside=0
              AND t.visit_date >= (now() AT TIME ZONE 'America/Jamaica')::date;`,
  },
];

async function migrate() {
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('flow-migrate'))`);
    await c.query(SCHEMA);
    await c.query(`CREATE TABLE IF NOT EXISTS flow_migration (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await c.query(`SELECT id FROM flow_migration`)).rows.map((r) => r.id as string));
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await c.query(m.sql);
      await c.query(`INSERT INTO flow_migration (id) VALUES ($1)`, [m.id]);
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

async function ensureSchema() {
  if (!g.__schema) {
    g.__schema = migrate().catch((e) => {
      g.__schema = undefined;
      throw e;
    });
  }
  return g.__schema;
}

export async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  await ensureSchema();
  const r = await pool().query(sql, params);
  return r.rows as T[];
}

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  await ensureSchema();
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export type Ticket = {
  id: string;
  pass: "entry" | "day" | "family";
  adults: number;
  children: number;
  people: number;
  visit_date: string;
  name: string;
  phone: string;
  email: string;
  total: number;
  status: "pending" | "paid" | "declined";
  lynk_ref: string | null;
  currency: string;
  jmd_display: number | null;
  stripe_session: string | null;
  pay_url: string | null;
  inside: number;
  admitted_total: number;
  left_total: number;
  ref: string;
  created_at: Date;
  paid_at: Date | null;
  emailed_at: Date | null;
  source: "site" | "cloudbeds";
  ext_ref: string | null;
};
export type ItemRow = { ticket_id: string; item: string; qty: number; used: number };

export const TICKET_COLS = `id, pass, adults, children, people, to_char(visit_date,'YYYY-MM-DD') AS visit_date, name, phone, email, total, status, lynk_ref, currency, jmd_display, stripe_session, pay_url, inside, admitted_total, left_total, ref, created_at, paid_at, emailed_at, source, ext_ref`;

const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** 6-letter code printed under the QR (staff can type it at the gate). */
export function newRef() { const b = randomBytes(6); let r = ""; for (const x of b) r += ALPHA[x % ALPHA.length]; return r; }
