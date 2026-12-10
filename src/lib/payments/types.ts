/**
 * Payment provider abstraction. The demo ships SIMULATED WiPay and Lynk providers; real ones
 * implement the same interface and are swapped in via the registry (see registry.ts).
 */
export type ProviderStatus = "pending" | "succeeded" | "failed" | "refunded";

export type CreatePaymentInput = {
  /** Our Payment.id — sent to the provider as the order id. */
  paymentId: string;
  amountJmd: number;
  currency: "JMD";
  description: string;
  customer: { name: string; email: string; phone: string };
  /** Where the provider sends the customer (and/or the callback) when done. */
  returnUrl: string;
};

export type CreatePaymentResult = {
  providerRef: string;
  /** Hosted page to send the customer to (WiPay hosted checkout / Lynk approve screen). */
  redirectUrl: string;
};

export type WebhookResult = { providerRef: string; paymentId: string; status: ProviderStatus } | null;

export interface PaymentProvider {
  readonly id: "wipay" | "lynk";
  readonly label: string;
  readonly simulated: boolean;
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  getStatus(providerRef: string): Promise<ProviderStatus>;
  /** Verify and parse a callback/webhook. Must NOT trust unsigned data; returns null if invalid. */
  handleWebhook(req: Request): Promise<WebhookResult>;
  refund(providerRef: string, amountJmd: number): Promise<{ ok: boolean; message?: string }>;
}
