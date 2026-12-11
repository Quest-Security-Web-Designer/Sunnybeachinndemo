"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { formatJmTime } from "@/lib/time";
import { Scanner } from "@/components/staff/Scanner";
import { AccountCard, BlockPanel, ConnectionCheck, METHOD_LABEL, errMsg, isDroppedConnection, newRequestId, postIdempotent } from "./bits";
import type { PosTheme } from "./theme";
import type { PosAccount, PosLookupResponse, PosSaleResponse } from "./types";

type Line = { id: string; name: string; qty: number; priceJmd: number };
type OfflineMethod = "card" | "lynk" | "cash";

type Step =
  | { s: "choose" }
  | { s: "confirm"; method: OfflineMethod }
  | { s: "scan" }
  | { s: "review"; code: string; account: PosAccount }
  | { s: "blocked"; result: string; message: string; account?: PosAccount; code?: string }
  | { s: "receipt"; sale: Extract<PosSaleResponse, { ok: true }> };

const REF_LABEL: Record<OfflineMethod, string> = {
  card: "Terminal auth / approval code (optional)",
  lynk: "Lynk reference (optional)",
  cash: "Note (optional)",
};

export function ChargeSheet({
  theme,
  outletId,
  lines,
  total,
  lynkQrSvg,
  resumeCode,
  onClose,
  onSold,
  onNewOrder,
  onMenuChanged,
  onTopUp,
}: {
  theme: PosTheme;
  outletId: string;
  lines: Line[];
  total: number;
  lynkQrSvg: string;
  /** Re-open straight into a credits lookup for this code (after a top-up). */
  resumeCode?: string | null;
  onClose: () => void;
  onSold: () => void;
  onNewOrder: () => void;
  onMenuChanged: (message: string) => void;
  onTopUp: (code: string, account: PosAccount, shortfall: number) => void;
}) {
  const [step, setStep] = useState<Step>(resumeCode ? { s: "scan" } : { s: "choose" });
  const [busy, setBusy] = useState(false);
  const [ref, setRef] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** Connection dropped mid-sale: "checking" while re-sending automatically, "failed" once we've given up for now. */
  const [conn, setConn] = useState<null | "checking" | "failed">(null);
  // One idempotency key per charge sheet: every attempt of this sale (including automatic re-sends after a
  // dropped connection) carries it, so the server records the sale at most once. Reset only after a receipt.
  const requestId = useRef(newRequestId());
  const lastBody = useRef<Record<string, unknown> | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const club = theme.venue === "CLUB_INN";

  useEffect(() => {
    dialogRef.current?.focus();
  }, [step.s]);

  // Escape closes (except mid-request or on the receipt, which needs an explicit "New order").
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy && !conn && step.s !== "receipt") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, conn, step.s, onClose]);

  const lookup = useCallback(
    async (code: string) => {
      setBusy(true);
      setError(null);
      try {
        const r = await api<PosLookupResponse>("/api/pos/lookup", { outletId, code });
        if (!r.ok) setStep({ s: "blocked", result: r.result, message: r.message, account: r.account, code });
        else if (r.account!.creditsExpired) setStep({ s: "blocked", result: "credits_expired", message: "", account: r.account, code });
        else setStep({ s: "review", code, account: r.account! });
      } catch (e) {
        setStep({ s: "blocked", result: "error", message: errMsg(e), code });
      } finally {
        setBusy(false);
      }
    },
    [outletId],
  );

  const resumed = useRef(false);
  useEffect(() => {
    if (resumeCode && !resumed.current) {
      resumed.current = true;
      void lookup(resumeCode);
    }
  }, [resumeCode, lookup]);

  async function sell(method: "credits" | OfflineMethod, code?: string) {
    send({
      outletId,
      items: lines.map((l) => ({ menuItemId: l.id, qty: l.qty })),
      method,
      code: method === "credits" ? code : undefined,
      ref: method === "credits" ? undefined : ref.trim() || undefined,
      expectedTotalJmd: total,
      clientRequestId: requestId.current,
    });
  }

  /** Send (or re-send, unchanged) a sale. The same clientRequestId means it can never be recorded twice. */
  async function send(body: Record<string, unknown> & { clientRequestId: string }) {
    lastBody.current = body;
    setBusy(true);
    setError(null);
    const code = typeof body.code === "string" ? body.code : undefined;
    try {
      const r = await postIdempotent<PosSaleResponse>("/api/pos/sale", body, () => setConn("checking"));
      setConn(null);
      if (r.ok) {
        requestId.current = newRequestId();
        lastBody.current = null;
        setStep({ s: "receipt", sale: r });
        onSold();
        return;
      }
      if (r.result === "menu_changed") {
        onMenuChanged(r.message);
        return;
      }
      setStep({ s: "blocked", result: r.result, message: r.message, account: r.account, code });
    } catch (e) {
      if (isDroppedConnection(e)) {
        // Never tell staff to "try again": the sale may have gone through. Keep the same id and let them re-check.
        setConn("failed");
        return;
      }
      setConn(null);
      const msg = errMsg(e);
      // An item may have been switched off between the precheck and the sale: reload the menu.
      if (/menu/i.test(msg)) onMenuChanged(msg);
      else setError(msg);
    } finally {
      setBusy(false);
    }
  }

  const headTitle =
    step.s === "choose"
      ? "HOW ARE THEY PAYING?"
      : step.s === "confirm"
        ? `${METHOD_LABEL[step.method].toUpperCase()} PAYMENT`
        : step.s === "receipt"
          ? "PAID · THANK YOU"
          : "PAY WITH CREDITS";

  return (
    <div className={`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 ${theme.overlay}`}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="charge-title"
        className={`flex max-h-full w-full max-w-5xl flex-col outline-none ${theme.sheet}`}
        data-testid="charge-sheet"
      >
        {/* Phones: total + back on row 1, title on row 2 (compact). sm+: one row. */}
        <div className={`grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-1.5 sm:flex sm:justify-between sm:px-5 sm:py-3 ${theme.sheetHead}`}>
          <div className="min-w-0">
            <p className={`text-[11px] font-extrabold uppercase leading-tight tracking-[0.25em] sm:text-xs ${club ? "text-cyan" : "text-saffron"}`}>Order total</p>
            <p className={`font-display text-4xl leading-none sm:text-5xl ${club ? "text-acid" : "text-saffron"}`} data-testid="charge-total">
              {formatJmd(step.s === "receipt" ? step.sale.totalJmd : total)}
            </p>
          </div>
          <h2
            id="charge-title"
            className={`order-last col-span-2 truncate font-display text-2xl leading-none sm:order-none sm:leading-tight sm:min-w-0 sm:text-right sm:text-4xl ${club ? "neon-cyan" : "text-cream"}`}
          >
            {headTitle}
          </h2>
          {step.s !== "receipt" && (
            <button type="button" onClick={onClose} disabled={busy || !!conn} className="poster-btn min-h-12 shrink-0 bg-white px-4 text-ink" aria-label="Close and go back to the order">
              ✕ Back
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {conn && step.s !== "receipt" && (
            <ConnectionCheck what="sale" failed={conn === "failed"} busy={busy} onCheckAgain={() => lastBody.current && void send(lastBody.current as Record<string, unknown> & { clientRequestId: string })} />
          )}
          {error && (
            <p role="alert" className="mb-4 border-[3px] border-ink bg-coral px-4 py-3 font-bold text-white">
              {error}
            </p>
          )}

          {step.s === "choose" && (
            <div className="grid gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <MethodButton
                  testId="method-card"
                  className={theme.primary}
                  title="CARD"
                  sub="NCB card terminal · Visa / Mastercard"
                  icon="▭"
                  onClick={() => {
                    setRef("");
                    setStep({ s: "confirm", method: "card" });
                  }}
                />
                <MethodButton
                  testId="method-lynk"
                  className={theme.secondary}
                  title="LYNK"
                  sub="Guest scans this outlet's Lynk QR"
                  icon="◈"
                  onClick={() => {
                    setRef("");
                    setStep({ s: "confirm", method: "lynk" });
                  }}
                />
              </div>
              <MethodButton
                testId="method-credits"
                className={theme.tertiary}
                title="CREDITS"
                sub="Scan the guest's booking QR or wristband"
                icon="◎"
                compact
                onClick={() => setStep({ s: "scan" })}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="method-cash"
                  onClick={() => {
                    setRef("");
                    setStep({ s: "confirm", method: "cash" });
                  }}
                  className={`min-h-12 border-2 border-dashed px-4 py-2 text-left text-sm font-bold ${club ? "border-white/40 text-white/80" : "border-night/40 text-night/80"}`}
                >
                  <span className="font-display text-lg tracking-wide">Cash</span> <span className="opacity-80">· allowed, but card or Lynk preferred</span>
                </button>
              </div>
            </div>
          )}

          {step.s === "confirm" && (
            <div className="grid gap-5 md:grid-cols-[1fr_1fr]">
              <div className="grid content-start gap-4">
                <Instructions method={step.method} total={total} club={club} lynkQrSvg={lynkQrSvg} />
              </div>
              <form
                className="grid content-start gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void sell(step.method);
                }}
              >
                <OrderMini lines={lines} club={club} />
                <label className="grid gap-1">
                  <span className="text-sm font-extrabold uppercase tracking-wider">{REF_LABEL[step.method]}</span>
                  <input
                    value={ref}
                    onChange={(e) => setRef(e.target.value.slice(0, 64))}
                    autoComplete="off"
                    data-testid="pay-ref"
                    className="min-h-14 border-[3px] border-ink bg-white px-3 font-mono text-lg font-bold text-ink outline-none"
                    placeholder={step.method === "card" ? "e.g. 004521" : step.method === "lynk" ? "e.g. LYNK-7Q2…" : ""}
                  />
                </label>
                <button type="submit" disabled={busy || !!conn} data-testid="confirm-pay" className={`poster-btn min-h-20 text-3xl ${theme.charge}`}>
                  {busy ? "Recording…" : step.method === "cash" ? `Cash received · ${formatJmd(total)}` : `${METHOD_LABEL[step.method]} approved · record sale`}
                </button>
                <button type="button" disabled={busy || !!conn} onClick={() => setStep({ s: "choose" })} className={`poster-btn min-h-12 text-lg ${theme.ghost}`}>
                  ← Other payment method
                </button>
              </form>
            </div>
          )}

          {step.s === "scan" && (
            <div className="grid gap-5 md:grid-cols-[1.2fr_1fr]">
              <Scanner label="Scan guest QR / wristband" tone={theme.scannerTone} onScan={(c) => void lookup(c)} paused={busy} autoStart="remember" rememberKey="pos-credits" />
              <div className="grid content-start gap-4">
                <OrderMini lines={lines} club={club} />
                <p className={`text-base font-bold ${theme.muted}`}>Scan the booking QR (phone or printout) or the guest&apos;s wristband. You&apos;ll see their name and balance before anything is charged.</p>
                <button type="button" onClick={() => setStep({ s: "choose" })} className={`poster-btn min-h-12 text-lg ${theme.ghost}`}>
                  ← Other payment method
                </button>
              </div>
            </div>
          )}

          {step.s === "review" && (
            <Review
              theme={theme}
              account={step.account}
              total={total}
              busy={busy || !!conn}
              onConfirm={() => void sell("credits", step.code)}
              onRescan={() => setStep({ s: "scan" })}
              onOther={() => setStep({ s: "choose" })}
              onTopUp={(shortfall) => onTopUp(step.code, step.account, shortfall)}
            />
          )}

          {step.s === "blocked" && (
            <div className="grid gap-5 md:grid-cols-[1.2fr_1fr]">
              <div className="grid content-start gap-4">
                <BlockPanel result={step.result} message={step.result === "credits_expired" ? "Credits are only good until the expiry time on the day of the visit." : step.message} name={step.account?.name}>
                  {step.result === "insufficient_funds" && step.account && step.code && (
                    <button type="button" className="poster-btn min-h-14 bg-sun text-ink" onClick={() => onTopUp(step.code!, step.account!, Math.max(0, total - step.account!.balance))}>
                      Top up this guest
                    </button>
                  )}
                  <button type="button" className="poster-btn min-h-14 bg-white text-ink" onClick={() => setStep({ s: "choose" })} data-testid="blocked-switch">
                    Card, Lynk or cash
                  </button>
                  <button type="button" className="poster-btn min-h-14 bg-ink text-white" onClick={() => setStep({ s: "scan" })}>
                    Scan again
                  </button>
                </BlockPanel>
              </div>
              {step.account && step.result !== "not_checked_in" && <AccountCard account={step.account} theme={theme} />}
            </div>
          )}

          {step.s === "receipt" && <Receipt sale={step.sale} theme={theme} onNewOrder={onNewOrder} />}
        </div>
      </div>
    </div>
  );
}

function MethodButton({ title, sub, icon, className, onClick, compact, testId }: { title: string; sub: string; icon: string; className: string; onClick: () => void; compact?: boolean; testId: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId} className={`poster-btn sunburst-dark flex w-full !justify-between text-left ${compact ? "min-h-24 px-6" : "min-h-40 px-6"} ${className}`}>
      <span className="grid gap-1">
        <span className={`font-display leading-none ${compact ? "text-5xl" : "text-7xl"}`}>{title}</span>
        <span className="font-sans text-base font-extrabold normal-case tracking-normal">{sub}</span>
      </span>
      <span aria-hidden className={`font-display ${compact ? "text-5xl" : "text-7xl"} opacity-80`}>
        {icon}
      </span>
    </button>
  );
}

function OrderMini({ lines, club }: { lines: Line[]; club: boolean }) {
  return (
    <ul className={`border-[3px] px-4 py-2 text-base font-bold ${club ? "border-white/30 bg-black/40" : "border-ink bg-white"}`} aria-label="Order">
      {lines.map((l) => (
        <li key={l.id} className="flex justify-between gap-3 py-1">
          <span>
            {l.qty} × {l.name}
          </span>
          <span className="tabular-nums">{formatJmd(l.qty * l.priceJmd)}</span>
        </li>
      ))}
    </ul>
  );
}

function Instructions({ method, total, club, lynkQrSvg }: { method: OfflineMethod; total: number; club: boolean; lynkQrSvg: string }) {
  const box = `border-[3px] p-5 ${club ? "border-cyan bg-black/40" : "border-ink bg-white"}`;
  if (method === "card")
    return (
      <div className={box}>
        <p className="font-display text-4xl">1 · Key {formatJmd(total)} on the NCB terminal</p>
        <p className="mt-3 font-display text-4xl">2 · Guest taps, inserts or swipes</p>
        <p className="mt-3 font-display text-4xl">3 · Wait for APPROVED</p>
        <p className="mt-4 text-base font-bold opacity-80">Only record the sale once the terminal shows approved. Declined? Try another card or Lynk.</p>
      </div>
    );
  if (method === "lynk")
    return (
      <div className={`${box} flex gap-5`}>
        <div className="w-44 shrink-0">
          <div className="border-[3px] border-ink bg-white p-1" role="img" aria-label="This outlet's Lynk QR code (demo)" dangerouslySetInnerHTML={{ __html: lynkQrSvg }} />
          <p className="mt-1 text-center text-[11px] font-extrabold uppercase tracking-wider opacity-70">Demo outlet Lynk QR</p>
        </div>
        <div>
          <p className="font-display text-3xl">Guest scans the outlet Lynk QR</p>
          <p className="mt-2 font-display text-3xl">and pays {formatJmd(total)}</p>
          <p className="mt-3 text-base font-bold opacity-80">Check the guest&apos;s phone shows the payment as successful to Sunny Beach Inn before you record it.</p>
        </div>
      </div>
    );
  return (
    <div className={box}>
      <p className="font-display text-4xl">Take {formatJmd(total)} cash</p>
      <p className="mt-3 text-base font-bold opacity-80">Cash is allowed, but card or Lynk is preferred. Count the change back to the guest.</p>
    </div>
  );
}

function Review({
  theme,
  account,
  total,
  busy,
  onConfirm,
  onRescan,
  onOther,
  onTopUp,
}: {
  theme: PosTheme;
  account: PosAccount;
  total: number;
  busy: boolean;
  onConfirm: () => void;
  onRescan: () => void;
  onOther: () => void;
  onTopUp: (shortfall: number) => void;
}) {
  const after = account.balance - total;
  const short = after < 0;
  const club = theme.venue === "CLUB_INN";
  return (
    <div className="grid gap-5 md:grid-cols-[1.1fr_1fr]">
      <div className="grid content-start gap-4">
        <AccountCard account={account} theme={theme} />
        <button type="button" onClick={onRescan} className={`poster-btn min-h-12 text-lg ${theme.ghost}`}>
          Wrong guest? Scan again
        </button>
      </div>
      <div className="grid content-start gap-4">
        <dl className={`grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 border-[3px] px-5 py-4 text-xl font-extrabold ${club ? "border-white/30 bg-black/40" : "border-ink bg-white"}`}>
          <dt>Balance</dt>
          <dd className="text-right tabular-nums">{formatJmd(account.balance)}</dd>
          <dt>This order</dt>
          <dd className="text-right tabular-nums">− {formatJmd(total)}</dd>
          <div className="col-span-2 border-t-[3px] border-current" aria-hidden />
          <dt className="font-display text-3xl">Balance after</dt>
          <dd className={`text-right font-display text-3xl tabular-nums ${short ? "text-coral" : ""}`} data-testid="balance-after">
            {short ? `− ${formatJmd(-after)}` : formatJmd(after)}
          </dd>
        </dl>
        {short ? (
          <BlockPanel result="insufficient_funds" message={`Short by ${formatJmd(-after)} for this order. Top up the difference or take another payment method.`}>
            <button type="button" className="poster-btn min-h-14 bg-sun text-ink" onClick={() => onTopUp(-after)} data-testid="short-topup">
              Top up {formatJmd(-after)}+
            </button>
            <button type="button" className="poster-btn min-h-14 bg-white text-ink" onClick={onOther}>
              Card, Lynk or cash
            </button>
          </BlockPanel>
        ) : (
          <button type="button" disabled={busy} onClick={onConfirm} data-testid="confirm-charge" className={`poster-btn min-h-24 text-4xl ${theme.charge}`}>
            {busy ? "Charging…" : `Confirm charge ${formatJmd(total)}`}
          </button>
        )}
      </div>
    </div>
  );
}

function Receipt({ sale, theme, onNewOrder }: { sale: Extract<PosSaleResponse, { ok: true }>; theme: PosTheme; onNewOrder: () => void }) {
  const club = theme.venue === "CLUB_INN";
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => btn.current?.focus(), []);
  return (
    <div className="grid gap-5 md:grid-cols-[1fr_1fr]" data-testid="receipt">
      <div className={`relative border-[3px] px-5 py-4 ${club ? "border-cyan bg-black/40" : "border-ink bg-white"}`}>
        <p className="text-xs font-extrabold uppercase tracking-[0.25em] opacity-70">
          Order #{sale.orderId.slice(-6).toUpperCase()} · {formatJmTime(new Date(sale.at))}
        </p>
        <ul className="mt-3 text-lg font-bold">
          {sale.lines.map((l) => (
            <li key={l.name} className="flex justify-between gap-3 py-0.5">
              <span>
                {l.qty} × {l.name}
              </span>
              <span className="tabular-nums">{formatJmd(l.qty * l.unitPriceJmd)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex justify-between border-t-[3px] border-current pt-2 font-display text-3xl">
          <span>Total</span>
          <span>{formatJmd(sale.totalJmd)}</span>
        </p>
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-base font-extrabold uppercase tracking-wider">
            Paid by {METHOD_LABEL[sale.method]}
            {sale.method === "card" && " (NCB terminal)"}
            {sale.ref ? ` · Ref ${sale.ref}` : ""}
          </p>
          <span className={`-rotate-6 border-[4px] px-3 py-1 font-display text-4xl ${club ? "border-acid text-acid" : "border-olive text-olive"}`} aria-hidden>
            PAID
          </span>
        </div>
      </div>
      <div className="grid content-start gap-4">
        {sale.method === "credits" && sale.account && (
          <div className={`border-[3px] px-5 py-4 ${club ? "border-magenta bg-black/40" : "border-ink bg-olive text-cream"}`}>
            <p className="text-sm font-extrabold uppercase tracking-[0.2em]">{sale.account.name} · new balance</p>
            <p className={`font-display text-6xl leading-none ${club ? "text-acid" : ""}`} data-testid="new-balance">
              {formatJmd(sale.balanceAfter ?? sale.account.balance)}
            </p>
          </div>
        )}
        <button ref={btn} type="button" onClick={onNewOrder} data-testid="new-order" className={`poster-btn min-h-24 text-4xl ${theme.charge}`}>
          New order →
        </button>
      </div>
    </div>
  );
}
