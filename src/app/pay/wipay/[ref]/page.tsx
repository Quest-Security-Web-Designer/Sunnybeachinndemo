import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { env } from "@/lib/env";
import { simPaymentExpired } from "@/lib/payments/sim-common";
import { WIPAY_TEST_CARDS } from "@/lib/payments/wipay-sim";
import { bookingPath, loadSimCheckout, safeKeyEq, syncProviderPayment } from "@/components/checkout/server";
import { WipayCheckout } from "@/components/checkout/wipay-checkout";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "WiPay · Secure Checkout" } };

/** SIMULATED WiPay hosted card page (stands in for WiPay's hosted checkout). */
export default async function WipayPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ref } = await params;
  const { k } = await searchParams;
  // Simulated provider page: it doesn't exist outside DEMO_MODE.
  if (!env.demoMode) notFound();
  const c = await loadSimCheckout("wipay", ref);
  // The viewKey is required: the provider ref alone (printed on receipts) must not unlock the booking.
  if (!c || !safeKeyEq(c.booking.viewKey, typeof k === "string" ? k : null)) notFound();
  // Past the payment deadline the link is dead: the booking page explains and offers "Book again".
  if (c.sim.status === "pending" && (await simPaymentExpired(c.payment.id))) redirect(bookingPath(c.booking.ref, c.booking.viewKey));
  // Already finished at "WiPay"? Apply the provider's own verdict (idempotent) and send them back to the merchant.
  if (c.sim.status !== "pending") {
    const r = await syncProviderPayment(ref);
    redirect(bookingPath(r?.booking.ref ?? c.booking.ref, c.booking.viewKey));
  }
  const closed = c.booking.status === "cancelled" || c.booking.status === "confirmed";
  return (
    <WipayCheckout
      txRef={c.sim.ref}
      orderId={c.payment.id}
      amountJmd={c.sim.amountJmd}
      description={c.detail.description ?? "Sunny Beach Inn booking"}
      email={c.booking.email}
      demo={env.demoMode}
      testCards={WIPAY_TEST_CARDS}
      cancelUrl={bookingPath(c.booking.ref, c.booking.viewKey)}
      viewKey={c.booking.viewKey}
      closed={closed}
    />
  );
}
