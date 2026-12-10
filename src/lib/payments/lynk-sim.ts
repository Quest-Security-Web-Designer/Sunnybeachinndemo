import "server-only";
import { prisma } from "../db";
import { env } from "../env";
import type { CreatePaymentInput, PaymentProvider } from "./types";
import { simRef, simRefund, simSign, simStatus, simVerify } from "./sim-common";

/**
 * SIMULATED Lynk provider (Jamaican mobile wallet; payer needs a Lynk account, which requires a TRN).
 *
 * Flow modelled on a request-to-pay / approve-in-app wallet:
 *   1. createPayment -> creates a payment request; customer is shown a Lynk screen with a QR and can
 *      enter their Lynk phone number to get a push request (here: /pay/lynk/[ref])
 *   2. customer approves (or declines) in the Lynk app — simulated with buttons on that page
 *   3. Lynk POSTs a signed webhook (x-lynk-signature) to /api/payments/lynk/webhook
 *   4. our page polls getStatus until the payment is final
 */
export const lynkSim: PaymentProvider = {
  id: "lynk",
  label: "Lynk",
  simulated: true,

  async createPayment(input: CreatePaymentInput) {
    const ref = simRef("LK");
    await prisma.simTransaction.create({
      data: { provider: "lynk", ref, paymentId: input.paymentId, amountJmd: input.amountJmd, detail: { description: input.description, returnUrl: input.returnUrl } },
    });
    return { providerRef: ref, redirectUrl: `${env.appUrl}/pay/lynk/${ref}` };
  },

  getStatus: (ref) => simStatus("lynk", ref),

  async handleWebhook(req: Request) {
    const body = await req.text();
    if (!simVerify(["lynk", body], req.headers.get("x-lynk-signature"))) return null;
    let data: { ref?: string; paymentId?: string };
    try {
      data = JSON.parse(body);
    } catch {
      return null;
    }
    if (!data.ref || !data.paymentId) return null;
    const t = await prisma.simTransaction.findUnique({ where: { ref: data.ref } });
    if (!t || t.provider !== "lynk" || t.paymentId !== data.paymentId) return null;
    return { providerRef: t.ref, paymentId: t.paymentId, status: await simStatus("lynk", t.ref) };
  },

  refund: (ref, amount) => simRefund("lynk", ref, amount),
};

/** Simulates the customer acting in the Lynk app. Returns a signed webhook request body for /api/payments/lynk/webhook. */
export async function lynkSimAct(ref: string, action: "request" | "approve" | "decline", phone?: string) {
  const t = await prisma.simTransaction.findUnique({ where: { ref } });
  if (!t || t.provider !== "lynk") return { ok: false as const, error: "Payment request not found" };
  if (t.status !== "pending") return { ok: false as const, error: "This payment request is already complete" };
  if (action === "request") {
    const digits = (phone ?? "").replace(/\D/g, "");
    if (!/^(1?876)\d{7}$/.test(digits)) return { ok: false as const, error: "Enter the Jamaican mobile number on your Lynk account (876-XXX-XXXX)." };
    await prisma.simTransaction.update({ where: { ref }, data: { detail: { ...(t.detail as object), phone: digits.slice(-10), requestedAt: new Date().toISOString() } } });
    return { ok: true as const, status: "pending" as const };
  }
  await prisma.simTransaction.update({ where: { ref }, data: { status: action === "approve" ? "approved" : "declined" } });
  const body = JSON.stringify({ ref, paymentId: t.paymentId, event: action === "approve" ? "payment.approved" : "payment.declined" });
  return { ok: true as const, status: action === "approve" ? ("approved" as const) : ("declined" as const), webhook: { body, signature: simSign(["lynk", body]) } };
}

/** What the Lynk QR on the simulated screen encodes. */
export function lynkQrPayload(ref: string, amountJmd: number) {
  return `lynk://pay?merchant=SunnyBeachInn&ref=${ref}&amount=${amountJmd}&currency=JMD&cb=${encodeURIComponent(env.appUrl)}`;
}
