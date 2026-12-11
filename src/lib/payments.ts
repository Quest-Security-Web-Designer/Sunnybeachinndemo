import { q, tx, TICKET_COLS, type Ticket } from "./db";
import { getCheckout, stripeEnabled } from "./stripe";
import { scheduleTicketEmail } from "./email";

/**
 * Ask Stripe whether a pending ticket's checkout was paid. Only marks a ticket paid when the
 * session stored on the ticket (not anything from the URL) is paid for exactly the ticket's amount.
 */
export async function confirmPayment(id: string): Promise<Ticket["status"] | null> {
  const [t] = await q<Ticket>(`SELECT ${TICKET_COLS} FROM flow_ticket WHERE id=$1`, [id]);
  if (!t) return null;
  if (t.status !== "pending" || !t.stripe_session || !stripeEnabled()) return t.status;
  let s;
  try {
    s = await getCheckout(t.stripe_session);
  } catch {
    return t.status;
  }
  const paid = s.payment_status === "paid" && s.amount_total === t.total && s.currency === "usd" && s.client_reference_id === t.id && t.currency === "usd";
  if (paid) {
    const nowPaid = await tx(async (c) => {
      const r = await c.query(`UPDATE flow_ticket SET status='paid', lynk_ref=$2, paid_at=now() WHERE id=$1 AND status='pending'`, [id, s.payment_intent ?? s.id]);
      if (r.rowCount) await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'paid',$2)`, [id, `Stripe ${s.payment_intent ?? s.id}`]);
      return !!r.rowCount;
    });
    if (nowPaid) await scheduleTicketEmail(id); // committed: email the receipt after the response
    return "paid";
  }
  if (s.status === "expired") {
    await tx(async (c) => {
      const r = await c.query(`UPDATE flow_ticket SET status='declined' WHERE id=$1 AND status='pending'`, [id]);
      if (r.rowCount) await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'declined','Checkout expired unpaid — spot released')`, [id]);
    });
    return "declined";
  }
  if (s.payment_status === "paid") {
    // Paid but something doesn't match: never issue a ticket automatically.
    await q(`INSERT INTO flow_event (ticket_id, kind, detail) SELECT $1,'alert',$2 WHERE NOT EXISTS (SELECT 1 FROM flow_event WHERE ticket_id=$1 AND kind='alert')`, [id, `Stripe paid ${s.amount_total} ${s.currency} but ticket is ${t.total} ${t.currency} — check manually`]);
  }
  return "pending";
}
