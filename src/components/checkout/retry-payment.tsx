"use client";

import { useState } from "react";
import { api } from "@/lib/client";

type Provider = "wipay" | "lynk";

const LABEL: Record<Provider, string> = { wipay: "Pay by card (WiPay)", lynk: "Pay with Lynk" };
const NOTE: Record<Provider, string> = {
  wipay: "Visa / Mastercard",
  lynk: "Needs a Jamaican Lynk account (TRN)",
};

/**
 * "Try again" after a declined/failed payment: starts a NEW checkout from the same booking details
 * (server re-quotes the price and re-checks capacity). Requires the booking's viewKey.
 */
export function RetryPayment({
  bookingRef,
  viewKey,
  providers,
  preferred,
  variant = "poster",
}: {
  bookingRef: string;
  viewKey: string;
  providers: Provider[];
  preferred?: Provider;
  variant?: "poster" | "plain";
}) {
  const [busy, setBusy] = useState<Provider | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ordered = [...providers].sort((a, b) => (a === preferred ? -1 : b === preferred ? 1 : 0));

  async function retry(provider: Provider) {
    setBusy(provider);
    setError(null);
    try {
      const r = await api<{ redirectUrl: string }>("/api/checkout/retry", { ref: bookingRef, k: viewKey, provider });
      window.location.assign(r.redirectUrl);
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "Couldn't start a new payment.");
    }
  }

  if (providers.length === 0) return <p className="font-bold">Online payment is switched off right now. Please WhatsApp us to book.</p>;

  return (
    <div className="grid gap-3">
      {ordered.map((p, i) => (
        <button
          key={p}
          type="button"
          onClick={() => retry(p)}
          disabled={busy !== null}
          className={
            variant === "poster"
              ? `poster-btn w-full flex-col !gap-0 py-3 ${i === 0 ? "bg-coral text-white" : "bg-white text-ink"}`
              : `w-full rounded-lg px-4 py-3 text-left font-semibold ${i === 0 ? "bg-[#2EE6C5] text-[#06181D]" : "border border-slate-300 bg-white text-slate-900"} disabled:opacity-60`
          }
        >
          <span>{busy === p ? "Starting…" : i === 0 && p === preferred ? `Try again: ${LABEL[p]}` : LABEL[p]}</span>
          <span className={variant === "poster" ? "font-sans text-xs font-bold normal-case tracking-normal" : "block text-xs font-normal opacity-80"}>{NOTE[p]}</span>
        </button>
      ))}
      {error && (
        <p role="alert" className="font-bold text-coral">
          {error}
        </p>
      )}
    </div>
  );
}
