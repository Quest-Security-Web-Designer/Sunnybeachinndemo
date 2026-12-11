import type { LineItem } from "./passes";

/** Minimal Stripe REST client (no SDK). Real payments only when STRIPE_SECRET_KEY is set. */
const BASE = process.env.STRIPE_API_BASE || "https://api.stripe.com";
export const stripeEnabled = () => !!process.env.STRIPE_SECRET_KEY;

function form(obj: Record<string, string | number>) {
  return Object.entries(obj).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
}

async function call<T>(method: "GET" | "POST", path: string, body?: Record<string, string | number>, idem?: string): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` };
  if (body) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (idem) headers["Idempotency-Key"] = idem;
  const r = await fetch(BASE + path, { method, headers, body: body ? form(body) : undefined, cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (j as { error?: { message?: string } }).error?.message ?? `HTTP ${r.status}`;
    throw new Error(`Stripe: ${msg}`);
  }
  return j as T;
}

export type Session = {
  id: string;
  url: string | null;
  status: "open" | "complete" | "expired";
  payment_status: "paid" | "unpaid" | "no_payment_required";
  amount_total: number | null;
  currency: string | null;
  client_reference_id: string | null;
  payment_intent: string | null;
};

export async function createCheckout(opts: {
  ticketId: string;
  ref: string;
  email: string;
  lineItems: LineItem[];
  baseUrl: string;
  description: string;
}): Promise<Session> {
  const body: Record<string, string | number> = {
    mode: "payment",
    client_reference_id: opts.ticketId,
    customer_email: opts.email,
    "metadata[ticket]": opts.ticketId,
    "metadata[ref]": opts.ref,
    "payment_intent_data[description]": opts.description,
    "payment_intent_data[metadata][ticket]": opts.ticketId,
    "payment_intent_data[metadata][ref]": opts.ref,
    success_url: `${opts.baseUrl}/ticket/${opts.ticketId}`,
    cancel_url: `${opts.baseUrl}/pay/${opts.ticketId}?cancelled=1`,
    // Stripe's minimum is 30 minutes; the capacity hold covers 35.
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
  };
  opts.lineItems.forEach((l, i) => {
    body[`line_items[${i}][quantity]`] = l.qty;
    body[`line_items[${i}][price_data][currency]`] = "usd";
    body[`line_items[${i}][price_data][unit_amount]`] = l.unit;
    body[`line_items[${i}][price_data][product_data][name]`] = l.name;
  });
  return call<Session>("POST", "/v1/checkout/sessions", body, `checkout-${opts.ticketId}`);
}

export async function getCheckout(id: string): Promise<Session> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(id)) throw new Error("bad session id");
  return call<Session>("GET", `/v1/checkout/sessions/${id}`);
}
