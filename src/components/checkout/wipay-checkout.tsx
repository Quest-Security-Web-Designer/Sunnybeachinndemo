"use client";

import { useState } from "react";
import { api } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { MastercardMark, VisaMark } from "./marks";

type Phase = "form" | "processing" | "approved" | "declined";

function fmtCard(v: string) {
  return v
    .replace(/\D/g, "")
    .slice(0, 19)
    .replace(/(\d{4})(?=\d)/g, "$1 ");
}
function fmtExpiry(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}
function brandOf(num: string): "visa" | "mastercard" | null {
  const d = num.replace(/\D/g, "");
  if (d.startsWith("4")) return "visa";
  if (/^(5[1-5]|2[2-7])/.test(d)) return "mastercard";
  return null;
}

/**
 * SIMULATED WiPay hosted checkout (neutral WiPay-like styling, not the inn's brand).
 * Card data goes only to the simulator endpoint; nothing but last-4/brand is kept.
 */
export function WipayCheckout(props: {
  txRef: string;
  orderId: string;
  amountJmd: number;
  description: string;
  email: string;
  demo: boolean;
  testCards: { approve: string; decline: string };
  cancelUrl: string;
  viewKey: string;
  closed: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("form");
  const [number, setNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvv, setCvv] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const brand = brandOf(number);

  const digits = number.replace(/\D/g, "");
  const formOk = digits.length >= 13 && /^\d{2}\/\d{2}$/.test(expiry) && /^\d{3,4}$/.test(cvv) && name.trim().length > 1;

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!formOk) {
      setError("Please complete all card fields.");
      return;
    }
    setError(null);
    setPhase("processing");
    const started = Date.now();
    try {
      const r = await api<{ approved: boolean; callbackUrl: string }>("/api/payments/wipay/sim-submit", { ref: props.txRef, k: props.viewKey, number, expiry, cvv, name });
      // Realistic authorisation delay.
      await new Promise((res) => setTimeout(res, Math.max(0, 1600 - (Date.now() - started))));
      setPhase(r.approved ? "approved" : "declined");
      setTimeout(() => window.location.assign(r.callbackUrl), r.approved ? 1300 : 1800);
    } catch (err) {
      setPhase("form");
      setError(err instanceof Error ? err.message : "Payment could not be processed.");
    }
  }

  function fillCard(n: string) {
    setNumber(n);
    setExpiry("12/29");
    setCvv("123");
    setName("Test Cardholder");
    setError(null);
  }

  return (
    <div className="min-h-dvh bg-[#eef1f5] font-[Arial,Helvetica,sans-serif] text-slate-800 normal-case">
      <div className="bg-amber-300 px-3 py-1.5 text-center text-xs font-bold tracking-wide text-slate-900">SIMULATED PAYMENT PAGE · DEMO ONLY · NO REAL MONEY IS CHARGED</div>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-md items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#0a5bd3] text-sm font-black text-white">W</span>
            <span className="text-lg font-bold tracking-tight text-slate-900">
              WiPay <span className="font-normal text-slate-500">· Secure Checkout</span>
            </span>
          </div>
          <span className="flex items-center gap-1 text-xs font-semibold text-emerald-700">
            <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true" fill="currentColor">
              <path d="M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5Zm-3 8V7a3 3 0 0 1 6 0v3H9Z" />
            </svg>
            Secure
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 py-5">
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Merchant</p>
          <p className="text-base font-bold text-slate-900">Sunny Beach Inn</p>
          <p className="mt-0.5 text-sm text-slate-600">{props.description}</p>
          <div className="mt-3 flex items-end justify-between border-t border-slate-100 pt-3">
            <span className="text-sm text-slate-500">Amount due</span>
            <span className="text-2xl font-bold tabular-nums text-slate-900">
              {formatJmd(props.amountJmd)} <span className="text-sm font-semibold text-slate-500">JMD</span>
            </span>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            Order {props.orderId.slice(-10).toUpperCase()} · Txn {props.txRef}
          </p>
        </section>

        {props.closed ? (
          <section className="mt-4 rounded-xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            <p className="font-bold text-slate-900">This order can no longer be paid.</p>
            <a href={props.cancelUrl} className="mt-3 inline-block rounded-lg bg-slate-900 px-4 py-2.5 font-semibold text-white">
              Return to Sunny Beach Inn
            </a>
          </section>
        ) : phase === "form" ? (
          <form onSubmit={pay} className="mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm" noValidate>
            <div className="mb-3 flex items-center justify-between">
              <h1 className="text-base font-bold text-slate-900 [font-family:inherit] [letter-spacing:normal] [text-transform:none]">Pay by card</h1>
              <span className="flex gap-1.5">
                <VisaMark className={`h-6 transition-opacity ${brand === "mastercard" ? "opacity-30" : ""}`} />
                <MastercardMark className={`h-6 transition-opacity ${brand === "visa" ? "opacity-30" : ""}`} />
              </span>
            </div>
            <label className="block text-sm font-semibold text-slate-700" htmlFor="wp-number">
              Card number
            </label>
            <input
              id="wp-number"
              inputMode="numeric"
              autoComplete="cc-number"
              placeholder="1234 5678 9012 3456"
              value={number}
              onChange={(e) => setNumber(fmtCard(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-lg tabular-nums tracking-wider focus:border-[#0a5bd3] focus:outline-none focus:ring-2 focus:ring-[#0a5bd3]/30"
            />
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-semibold text-slate-700" htmlFor="wp-exp">
                  Expiry (MM/YY)
                </label>
                <input
                  id="wp-exp"
                  inputMode="numeric"
                  autoComplete="cc-exp"
                  placeholder="MM/YY"
                  value={expiry}
                  onChange={(e) => setExpiry(fmtExpiry(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-lg tabular-nums focus:border-[#0a5bd3] focus:outline-none focus:ring-2 focus:ring-[#0a5bd3]/30"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700" htmlFor="wp-cvv">
                  CVV
                </label>
                <input
                  id="wp-cvv"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  placeholder="123"
                  value={cvv}
                  onChange={(e) => setCvv(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-lg tabular-nums focus:border-[#0a5bd3] focus:outline-none focus:ring-2 focus:ring-[#0a5bd3]/30"
                />
              </div>
            </div>
            <label className="mt-3 block text-sm font-semibold text-slate-700" htmlFor="wp-name">
              Name on card
            </label>
            <input
              id="wp-name"
              autoComplete="cc-name"
              placeholder="As printed on the card"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 60))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-lg focus:border-[#0a5bd3] focus:outline-none focus:ring-2 focus:ring-[#0a5bd3]/30"
            />
            <p className="mt-2 text-xs text-slate-500">Receipt will be sent to {props.email}</p>
            {error && (
              <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
                {error}
              </p>
            )}
            <button type="submit" className="mt-4 w-full rounded-lg bg-[#0a5bd3] px-4 py-3.5 text-lg font-bold text-white hover:bg-[#084bb0] disabled:opacity-50" disabled={!formOk}>
              Pay {formatJmd(props.amountJmd)}
            </button>
            <a href={props.cancelUrl} className="mt-3 block text-center text-sm font-semibold text-slate-500 underline">
              Cancel and return to Sunny Beach Inn
            </a>
          </form>
        ) : (
          <section className="mt-4 rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm" aria-live="assertive">
            {phase === "processing" && (
              <>
                <span className="mx-auto block h-14 w-14 animate-spin rounded-full border-4 border-slate-200 border-t-[#0a5bd3]" aria-hidden="true" />
                <p className="mt-4 text-lg font-bold text-slate-900">Processing payment…</p>
                <p className="mt-1 text-sm text-slate-500">Contacting your card issuer. Please don&apos;t close this page.</p>
              </>
            )}
            {phase === "approved" && (
              <>
                <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-600 text-white" aria-hidden="true">
                  <svg viewBox="0 0 24 24" className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth={3}>
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                </span>
                <p className="mt-4 text-xl font-bold text-slate-900">Payment approved</p>
                <p className="mt-1 text-sm text-slate-500">Returning you to Sunny Beach Inn…</p>
              </>
            )}
            {phase === "declined" && (
              <>
                <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-white" aria-hidden="true">
                  <svg viewBox="0 0 24 24" className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth={3}>
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </span>
                <p className="mt-4 text-xl font-bold text-slate-900">Payment declined</p>
                <p className="mt-1 text-sm text-slate-500">Your card was not charged. Returning you to Sunny Beach Inn to try again…</p>
              </>
            )}
          </section>
        )}

        {props.demo && phase === "form" && !props.closed && (
          <section className="mt-4 rounded-xl border-2 border-dashed border-amber-400 bg-amber-50 p-4 text-sm">
            <p className="font-bold text-slate-900">Demo test cards</p>
            <p className="mt-0.5 text-xs text-slate-600">Any future expiry, any 3-digit CVV.</p>
            <div className="mt-2 grid gap-2">
              <button type="button" onClick={() => fillCard(props.testCards.approve)} className="flex items-center justify-between rounded-lg border border-slate-300 bg-white px-3 py-2 text-left">
                <span className="font-mono tabular-nums">{props.testCards.approve}</span>
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">Approves</span>
              </button>
              <button type="button" onClick={() => fillCard(props.testCards.decline)} className="flex items-center justify-between rounded-lg border border-slate-300 bg-white px-3 py-2 text-left">
                <span className="font-mono tabular-nums">{props.testCards.decline}</span>
                <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">Declines</span>
              </button>
            </div>
          </section>
        )}

        <footer className="mt-6 text-center text-[11px] text-slate-400">
          <p>Payments processed by WiPay (simulated) · 256-bit TLS</p>
          <p className="mt-1">Sunny Beach Inn never sees your full card number.</p>
        </footer>
      </main>
    </div>
  );
}
