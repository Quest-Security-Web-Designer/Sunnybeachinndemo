"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { RetryPayment } from "./retry-payment";

type Phase = "start" | "waiting" | "processing" | "approved" | "declined";

function fmtPhone(v: string) {
  const d = v.replace(/\D/g, "").replace(/^1/, "").slice(0, 10);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
}

const TEAL = "#2EE6C5";

/** SIMULATED Lynk wallet request-to-pay screen (Lynk-like dark/teal look, not the inn's brand). */
export function LynkCheckout(props: {
  txRef: string;
  amountJmd: number;
  description: string;
  qrSvg: string;
  demo: boolean;
  initialPhase: "start" | "waiting" | "declined";
  requestedPhone: string | null;
  /** Prefill for the request form: the phone given in the booking wizard (only if it's an 876/658 number). */
  bookingPhone?: string | null;
  bookingRef: string;
  viewKey: string;
  providers: ("wipay" | "lynk")[];
  closed: boolean;
}) {
  const [phase, setPhase] = useState<Phase>(props.initialPhase);
  const [phone, setPhone] = useState(props.requestedPhone ? fmtPhone(props.requestedPhone) : props.bookingPhone ? fmtPhone(props.bookingPhone) : "");
  const [sentTo, setSentTo] = useState<string | null>(props.requestedPhone ? fmtPhone(props.requestedPhone) : null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const done = useRef(false);

  function finish(redirectUrl: string | null, declined: boolean) {
    if (done.current) return;
    if (redirectUrl) {
      done.current = true;
      setPhase("approved");
      setTimeout(() => window.location.assign(redirectUrl), 1400);
    } else if (declined) {
      done.current = true;
      setPhase("declined");
    }
  }

  // Poll the provider status (approval happens in the patron's Lynk app, outside this page).
  useEffect(() => {
    if (props.closed || phase === "approved" || phase === "declined") return;
    const t = setInterval(async () => {
      try {
        const r = await api<{ bookingStatus: string; providerStatus: string; redirectUrl: string | null }>(`/api/payments/status?ref=${props.txRef}&k=${encodeURIComponent(props.viewKey)}`);
        finish(r.redirectUrl, r.providerStatus === "failed" || r.bookingStatus === "payment_failed");
      } catch {
        /* keep polling */
      }
    }, 2500);
    return () => clearInterval(t);
  }, [phase, props.txRef, props.viewKey, props.closed]);

  async function sendRequest(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api("/api/payments/lynk/sim-action", { ref: props.txRef, k: props.viewKey, action: "request", phone });
      setSentTo(phone);
      setPhase("waiting");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the request.");
    } finally {
      setBusy(false);
    }
  }

  async function simulate(action: "approve" | "decline", cancel = false) {
    setError(null);
    setCancelled(cancel);
    setPhase("processing");
    try {
      const [r] = await Promise.all([
        api<{ status: string; bookingStatus: string; redirectUrl: string | null }>("/api/payments/lynk/sim-action", { ref: props.txRef, k: props.viewKey, action }),
        new Promise((res) => setTimeout(res, 1200)),
      ]);
      finish(r.redirectUrl, r.status === "declined" || r.bookingStatus === "payment_failed");
    } catch (err) {
      setPhase(sentTo ? "waiting" : "start");
      setError(err instanceof Error ? err.message : "Something went wrong.");
    }
  }

  return (
    <div className="min-h-dvh bg-[#06181D] font-[Arial,Helvetica,sans-serif] text-white normal-case">
      <div className="bg-amber-300 px-3 py-1.5 text-center text-xs font-bold tracking-wide text-slate-900">SIMULATED LYNK SCREEN · DEMO ONLY · NO REAL MONEY MOVES</div>
      <main className="mx-auto max-w-md px-4 pb-10 pt-5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2">
            <svg viewBox="0 0 40 24" className="h-7" aria-hidden="true">
              <circle cx="12" cy="12" r="9" fill="none" stroke={TEAL} strokeWidth="3.5" />
              <circle cx="24" cy="12" r="9" fill="none" stroke={TEAL} strokeWidth="3.5" opacity=".55" />
            </svg>
            <span className="text-2xl font-extrabold tracking-tight">lynk</span>
          </span>
          <span className="rounded-full border border-white/15 px-3 py-1 text-xs font-semibold text-white/70">Pay with Lynk</span>
        </div>

        <section className="mt-5 rounded-3xl bg-[#0E3A44] p-5 shadow-xl ring-1 ring-white/10">
          <p className="text-xs font-semibold uppercase tracking-widest text-white/60">Pay merchant</p>
          <p className="mt-1 text-xl font-bold">Sunny Beach Inn</p>
          <p className="text-sm text-white/70">{props.description}</p>
          <p className="mt-4 text-4xl font-extrabold tabular-nums" style={{ color: TEAL }}>
            {formatJmd(props.amountJmd)}
            <span className="ml-1 text-base font-bold text-white/60">JMD</span>
          </p>
          <p className="mt-1 text-[11px] text-white/40">Ref {props.txRef}</p>
        </section>

        {props.closed ? (
          <section className="mt-5 rounded-3xl bg-white/5 p-5 text-center ring-1 ring-white/10">
            <p className="font-bold">This payment request is closed.</p>
            <a className="mt-3 inline-block rounded-full px-5 py-2.5 font-bold text-[#06181D]" style={{ background: TEAL }} href={`/booking/${props.bookingRef}?k=${props.viewKey}`}>
              Back to Sunny Beach Inn
            </a>
          </section>
        ) : phase === "start" ? (
          // Phones: the guest is usually ON the phone that has Lynk, so the request form comes first and the QR
          // (only useful from another device) is tucked away. Larger screens: QR first, as before.
          <div className="flex flex-col">
            <section className="order-3 mt-5 hidden rounded-3xl bg-white p-5 text-center text-[#0B2B33] sm:order-1 sm:block">
              <p className="text-lg font-extrabold">Scan with the Lynk app</p>
              <div className="mx-auto mt-3 w-52 [&>svg]:h-auto [&>svg]:w-full" role="img" aria-label="Lynk payment QR code" dangerouslySetInnerHTML={{ __html: props.qrSvg }} />
              <p className="mt-2 text-xs text-slate-500">Open Lynk › Scan › approve {formatJmd(props.amountJmd)}</p>
            </section>
            <div className="order-2 my-4 hidden items-center gap-3 text-xs font-bold uppercase tracking-widest text-white/40 sm:flex">
              <span className="h-px flex-1 bg-white/15" />
              or
              <span className="h-px flex-1 bg-white/15" />
            </div>
            <form onSubmit={sendRequest} className="order-1 mt-5 rounded-3xl bg-white/5 p-5 ring-1 ring-white/10 sm:order-3 sm:mt-0" data-testid="lynk-request-form">
              <label htmlFor="lynk-phone" className="block text-sm font-bold">
                Send a request to my Lynk
              </label>
              {props.bookingPhone && !props.requestedPhone && <p className="mt-1 text-xs text-white/60">We&apos;ve filled in the number from your booking. Change it if your Lynk uses another.</p>}
              <div className="mt-2 flex items-center rounded-2xl bg-white/10 ring-1 ring-white/20 focus-within:ring-2" style={{ ["--tw-ring-color" as string]: TEAL }}>
                <span className="pl-4 text-white/60">+1</span>
                <input
                  id="lynk-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel-national"
                  placeholder="876-XXX-XXXX"
                  value={phone}
                  onChange={(e) => setPhone(fmtPhone(e.target.value))}
                  className="w-full bg-transparent px-3 py-3.5 text-lg tabular-nums text-white placeholder:text-white/30 focus:outline-none"
                />
              </div>
              <button type="submit" disabled={busy || phone.replace(/\D/g, "").length !== 10} className="mt-3 w-full rounded-full px-4 py-3.5 text-lg font-extrabold text-[#06181D] disabled:opacity-40" style={{ background: TEAL }}>
                {busy ? "Sending…" : "Send payment request"}
              </button>
            </form>
            <details className="order-4 mt-4 rounded-3xl bg-white/5 ring-1 ring-white/10 sm:hidden" data-testid="lynk-qr-details">
              <summary className="cursor-pointer px-5 py-4 text-sm font-bold text-white/80">Paying from another device? Show the QR code</summary>
              <div className="mx-4 mb-4 rounded-2xl bg-white p-4 text-center text-[#0B2B33]">
                <div className="mx-auto w-48 [&>svg]:h-auto [&>svg]:w-full" role="img" aria-label="Lynk payment QR code" dangerouslySetInnerHTML={{ __html: props.qrSvg }} />
                <p className="mt-2 text-xs text-slate-500">Open Lynk on the other phone › Scan › approve {formatJmd(props.amountJmd)}</p>
              </div>
            </details>
          </div>
        ) : phase === "waiting" || phase === "processing" ? (
          <section className="mt-5 rounded-3xl bg-white/5 p-6 text-center ring-1 ring-white/10" aria-live="polite">
            <span className="relative mx-auto block h-20 w-20" aria-hidden="true">
              <span className="absolute inset-0 animate-ping rounded-full opacity-30" style={{ background: TEAL }} />
              <span className="absolute inset-3 flex items-center justify-center rounded-full bg-[#0B2B33] ring-2" style={{ ["--tw-ring-color" as string]: TEAL }}>
                <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke={TEAL} strokeWidth={2.5}>
                  <rect x="6" y="2" width="12" height="20" rx="2.5" />
                  <path d="M11 18h2" />
                </svg>
              </span>
            </span>
            <p className="mt-5 text-lg font-extrabold">{phase === "processing" ? "Processing…" : "Waiting for approval in your Lynk app…"}</p>
            <p className="mt-1 text-sm text-white/60">
              {sentTo ? `Request sent to +1 ${sentTo}. ` : ""}Open Lynk and approve {formatJmd(props.amountJmd)} to Sunny Beach Inn.
            </p>
            {phase === "waiting" && (
              <button type="button" onClick={() => setPhase("start")} className="mt-4 text-sm font-semibold text-white/60 underline">
                Use the QR code or a different number
              </button>
            )}
          </section>
        ) : phase === "approved" ? (
          <section className="mt-5 rounded-3xl bg-white/5 p-6 text-center ring-1 ring-white/10" aria-live="assertive">
            <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full text-[#06181D]" style={{ background: TEAL }} aria-hidden="true">
              <svg viewBox="0 0 24 24" className="h-11 w-11" fill="none" stroke="currentColor" strokeWidth={3}>
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
            <p className="mt-4 text-2xl font-extrabold">Payment approved</p>
            <p className="mt-1 text-sm text-white/60">{formatJmd(props.amountJmd)} paid to Sunny Beach Inn. Taking you to your booking…</p>
          </section>
        ) : (
          <section className="mt-5 rounded-3xl bg-white/5 p-6 ring-1 ring-white/10" aria-live="assertive">
            <div className="text-center">
              <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-red-500 text-white" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="h-10 w-10" fill="none" stroke="currentColor" strokeWidth={3}>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </span>
              <p className="mt-4 text-2xl font-extrabold">{cancelled ? "Request cancelled" : "Payment declined"}</p>
              <p className="mt-1 text-sm text-white/60">Nothing was taken from your Lynk wallet. Your spot is no longer held, so choose how to pay below.</p>
            </div>
            <div className="mt-5">
              <RetryPayment bookingRef={props.bookingRef} viewKey={props.viewKey} providers={props.providers} preferred="lynk" variant="plain" />
            </div>
          </section>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded-2xl bg-red-500/15 px-4 py-3 text-sm font-semibold text-red-200 ring-1 ring-red-400/40">
            {error}
          </p>
        )}

        {props.demo && !props.closed && (phase === "start" || phase === "waiting") && (
          <section className="mt-6 rounded-2xl border-2 border-dashed border-amber-300/70 bg-amber-300/10 p-4">
            <p className="text-sm font-bold text-amber-200">Demo simulator</p>
            <p className="mt-0.5 text-xs text-amber-100/70">Stands in for the patron acting in their Lynk app.</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => simulate("approve")} className="rounded-xl bg-emerald-500 px-3 py-3 text-sm font-extrabold text-[#06181D]">
                Simulate: approve in Lynk app
              </button>
              <button type="button" onClick={() => simulate("decline")} className="rounded-xl bg-red-500 px-3 py-3 text-sm font-extrabold text-white">
                Simulate: decline
              </button>
            </div>
          </section>
        )}

        <p className="mt-6 text-center text-xs text-white/50">
          Lynk needs a Jamaican Lynk account (TRN required).
        </p>
        {!props.closed && (phase === "start" || phase === "waiting") && (
          <button type="button" onClick={() => simulate("decline", true)} className="mx-auto mt-3 block text-sm font-semibold text-white/70 underline">
            Cancel this request and pay another way
          </button>
        )}
      </main>
    </div>
  );
}
