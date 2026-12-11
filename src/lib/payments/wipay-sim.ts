import "server-only";
import { prisma } from "../db";
import { env } from "../env";
import type { CreatePaymentInput, PaymentProvider } from "./types";
import { PAYMENT_LINK_EXPIRED, simPaymentExpired, simRef, simRefund, simSign, simStatus, simVerify } from "./sim-common";

/**
 * SIMULATED WiPay (card) provider.
 *
 * Mirrors WiPay's hosted-checkout flow so the real API can replace it:
 *   1. createPayment  -> real WiPay: POST https://jm.wipayfinancial.com/plugins/payments/request
 *                        (account_number, country_code=JM, currency=JMD, environment, fee_structure,
 *                         method=credit_card, order_id, origin, response_url, total) -> returns a hosted URL
 *   2. customer pays on the hosted card page (here: /pay/wipay/[ref])
 *   3. WiPay redirects the browser to response_url with ?status=success|failed&transaction_id=&order_id=&total=&hash=
 *      (real hash = md5(transaction_id + total + API_KEY)); here we use an HMAC over the same fields.
 *   4. handleWebhook verifies the hash AND re-checks the provider's own record before we trust it.
 */
export const wipaySim: PaymentProvider = {
  id: "wipay",
  label: "Card (WiPay)",
  simulated: true,

  async createPayment(input: CreatePaymentInput) {
    const ref = simRef("WP");
    await prisma.simTransaction.create({
      data: { provider: "wipay", ref, paymentId: input.paymentId, amountJmd: input.amountJmd, detail: { description: input.description, returnUrl: input.returnUrl, email: input.customer.email } },
    });
    return { providerRef: ref, redirectUrl: `${env.appUrl}/pay/wipay/${ref}` };
  },

  getStatus: (ref) => simStatus("wipay", ref),

  async handleWebhook(req: Request) {
    if (!env.demoMode) return null; // the simulator is off outside DEMO_MODE
    const url = new URL(req.url);
    const q = url.searchParams;
    const transactionId = q.get("transaction_id") ?? "";
    const orderId = q.get("order_id") ?? "";
    const total = q.get("total") ?? "";
    const status = q.get("status") ?? "";
    if (!simVerify(["wipay", transactionId, orderId, total, status], q.get("hash"))) return null;
    const t = await prisma.simTransaction.findUnique({ where: { ref: transactionId } });
    if (!t || t.provider !== "wipay" || t.paymentId !== orderId || String(t.amountJmd) !== total) return null;
    // Never trust the redirect alone: the provider's own record decides.
    const real = await simStatus("wipay", transactionId);
    return { providerRef: transactionId, paymentId: orderId, status: real };
  },

  refund: (ref, amount) => simRefund("wipay", ref, amount),
};

/** Test cards for the simulated hosted page. */
export const WIPAY_TEST_CARDS = {
  approve: "4111 1111 1111 1111",
  decline: "4000 0000 0000 0002",
};

/** Called by the simulated hosted card page. Decides approve/decline and returns the WiPay-style callback URL. */
export async function wipaySimSubmit(ref: string, card: { number: string; expiry: string; cvv: string; name: string }) {
  if (!env.demoMode) return { ok: false as const, error: "Transaction not found" };
  const t = await prisma.simTransaction.findUnique({ where: { ref } });
  if (!t || t.provider !== "wipay") return { ok: false as const, error: "Transaction not found" };
  if (t.status !== "pending") return { ok: false as const, error: "This transaction is already complete" };
  if (await simPaymentExpired(t.paymentId)) return { ok: false as const, error: PAYMENT_LINK_EXPIRED };
  const digits = card.number.replace(/\D/g, "");
  const validShape = /^\d{13,19}$/.test(digits) && /^\d{2}\s*\/\s*\d{2}$/.test(card.expiry) && /^\d{3,4}$/.test(card.cvv) && card.name.trim().length > 1;
  const approved = validShape && luhn(digits) && !digits.endsWith("0002");
  const status = approved ? "approved" : "declined";
  // Guarded on status so two concurrent submits (approve + decline) can't both win: exactly one flips the record.
  const won = await prisma.simTransaction.updateMany({
    where: { ref, status: "pending" },
    data: { status, detail: { ...(t.detail as object), last4: digits.slice(-4), brand: digits.startsWith("5") ? "Mastercard" : "Visa", reason: approved ? null : validShape ? "Card declined by issuer" : "Invalid card details" } },
  });
  if (won.count === 0) return { ok: false as const, error: "This transaction is already complete" };
  const cbStatus = approved ? "success" : "failed";
  const params = new URLSearchParams({
    status: cbStatus,
    transaction_id: ref,
    order_id: t.paymentId,
    total: String(t.amountJmd),
    currency: "JMD",
    hash: simSign(["wipay", ref, t.paymentId, String(t.amountJmd), cbStatus]),
  });
  return { ok: true as const, approved, callbackUrl: `${env.appUrl}/api/payments/wipay/callback?${params}` };
}

function luhn(d: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = Number(d[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}
