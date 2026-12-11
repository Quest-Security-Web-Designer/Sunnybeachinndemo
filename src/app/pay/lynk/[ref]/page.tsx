import type { Metadata } from "next";
import QRCode from "qrcode";
import { notFound, redirect } from "next/navigation";
import { env } from "@/lib/env";
import { simPaymentExpired } from "@/lib/payments/sim-common";
import { lynkQrPayload } from "@/lib/payments/lynk-sim";
import { getSettings } from "@/lib/settings";
import { bookingPath, loadSimCheckout, safeKeyEq, syncProviderPayment } from "@/components/checkout/server";
import { LynkCheckout } from "@/components/checkout/lynk-checkout";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "Pay with Lynk" } };

/** The wizard's phone, if it is a Jamaican mobile (876/658) a Lynk request can go to. */
function lynkPrefillPhone(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return /^(876|658)\d{7}$/.test(d) ? d : null;
}

/** SIMULATED Lynk request-to-pay screen. */
export default async function LynkPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ref } = await params;
  const { k } = await searchParams;
  // Simulated provider page: it doesn't exist outside DEMO_MODE.
  if (!env.demoMode) notFound();
  const c = await loadSimCheckout("lynk", ref);
  // The viewKey is required: the provider ref alone (printed on receipts) must not unlock the booking.
  if (!c || !safeKeyEq(c.booking.viewKey, typeof k === "string" ? k : null)) notFound();
  // Past the payment deadline the link is dead: the booking page explains and offers "Book again".
  if (c.sim.status === "pending" && (await simPaymentExpired(c.payment.id))) redirect(bookingPath(c.booking.ref, c.booking.viewKey));
  if (c.sim.status === "approved" || c.sim.status === "refunded") {
    const r = await syncProviderPayment(ref);
    redirect(bookingPath(r?.booking.ref ?? c.booking.ref, c.booking.viewKey));
  }
  if (c.sim.status === "declined") await syncProviderPayment(ref);
  const settings = await getSettings();
  const qrSvg = await QRCode.toString(lynkQrPayload(c.sim.ref, c.sim.amountJmd), { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0B2B33", light: "#FFFFFF" } });
  return (
    <LynkCheckout
      txRef={c.sim.ref}
      amountJmd={c.sim.amountJmd}
      description={c.detail.description ?? "Sunny Beach Inn booking"}
      qrSvg={qrSvg}
      demo={env.demoMode}
      initialPhase={c.sim.status === "declined" ? "declined" : c.detail.requestedAt ? "waiting" : "start"}
      requestedPhone={c.detail.phone ?? null}
      bookingPhone={lynkPrefillPhone(c.booking.phone)}
      bookingRef={c.booking.ref}
      viewKey={c.booking.viewKey}
      providers={settings.enabledProviders.filter((p): p is "wipay" | "lynk" => p === "wipay" || p === "lynk")}
      closed={c.booking.status === "cancelled" || c.booking.status === "confirmed"}
    />
  );
}
