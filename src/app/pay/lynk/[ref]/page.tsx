import type { Metadata } from "next";
import QRCode from "qrcode";
import { notFound, redirect } from "next/navigation";
import { env } from "@/lib/env";
import { lynkQrPayload } from "@/lib/payments/lynk-sim";
import { getSettings } from "@/lib/settings";
import { bookingPath, loadSimCheckout, safeKeyEq, syncProviderPayment } from "@/components/checkout/server";
import { LynkCheckout } from "@/components/checkout/lynk-checkout";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "Pay with Lynk" } };

/** SIMULATED Lynk request-to-pay screen. */
export default async function LynkPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ref } = await params;
  const { k } = await searchParams;
  const c = await loadSimCheckout("lynk", ref);
  // The viewKey is required: the provider ref alone (printed on receipts) must not unlock the booking.
  if (!c || !safeKeyEq(c.booking.viewKey, typeof k === "string" ? k : null)) notFound();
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
      bookingRef={c.booking.ref}
      viewKey={c.booking.viewKey}
      providers={settings.enabledProviders.filter((p): p is "wipay" | "lynk" => p === "wipay" || p === "lynk")}
      closed={c.booking.status === "cancelled" || c.booking.status === "confirmed"}
    />
  );
}
