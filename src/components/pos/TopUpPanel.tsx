"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { Scanner } from "@/components/staff/Scanner";
import { AccountCard, BlockPanel, errMsg } from "./bits";
import type { PosTheme } from "./theme";
import type { PosAccount, PosLookupResponse, PosTopUpResponse } from "./types";

type Method = "card" | "lynk" | "cash";
export type TopUpPrefill = { code: string; account: PosAccount; amount: number; fromOrder: boolean };

const QUICK = [1000, 2000, 5000, 10000];

export function TopUpPanel({
  theme,
  outletId,
  topUpMax,
  prefill,
  onDone,
  onBackToOrder,
}: {
  theme: PosTheme;
  outletId: string;
  topUpMax: number;
  prefill: TopUpPrefill | null;
  onDone: () => void;
  /** Return to the order and re-scan this code for a credits charge. */
  onBackToOrder: (code: string | null) => void;
}) {
  const club = theme.venue === "CLUB_INN";
  const [code, setCode] = useState<string | null>(prefill?.code ?? null);
  const [account, setAccount] = useState<PosAccount | null>(prefill?.account ?? null);
  const [blocked, setBlocked] = useState<{ result: string; message: string; name?: string } | null>(null);
  const [amount, setAmount] = useState<string>(prefill?.amount ? String(prefill.amount) : "");
  const [method, setMethod] = useState<Method | null>(null);
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Extract<PosTopUpResponse, { ok: true }> | null>(null);
  const fromOrder = prefill?.fromOrder ?? false;
  const doneBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (done) doneBtn.current?.focus();
  }, [done]);

  const n = Number(amount || "0");
  const valid = Number.isInteger(n) && n >= 1 && n <= topUpMax;

  const reset = useCallback(() => {
    setCode(null);
    setAccount(null);
    setBlocked(null);
    setAmount("");
    setMethod(null);
    setRef("");
    setError(null);
    setDone(null);
  }, []);

  async function lookup(c: string) {
    setBusy(true);
    setError(null);
    setBlocked(null);
    try {
      const r = await api<PosLookupResponse>("/api/pos/lookup", { outletId, code: c });
      if (!r.ok) {
        setBlocked({ result: r.result, message: r.message, name: r.account?.name });
        setAccount(null);
        setCode(null);
      } else if (r.account!.creditsExpired) {
        setBlocked({ result: "credits_expired", message: "Top-ups close when credits expire for the day.", name: r.account!.name });
        setAccount(null);
        setCode(null);
      } else {
        setAccount(r.account!);
        setCode(c);
      }
    } catch (e) {
      setBlocked({ result: "error", message: errMsg(e) });
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!code || !method || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<PosTopUpResponse>("/api/pos/topup", { outletId, code, amountJmd: n, method, ref: method === "cash" ? undefined : ref.trim() || undefined });
      if (r.ok) {
        setDone(r);
        setAccount(r.account);
        onDone();
      } else {
        setError(r.message);
        if (r.account) setAccount(r.account);
      }
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  function key(k: string) {
    setAmount((a) => {
      if (k === "C") return "";
      if (k === "⌫") return a.slice(0, -1);
      const next = (a === "0" ? "" : a) + k;
      return next.length > 6 ? a : next.replace(/^0+/, "");
    });
  }

  const card = club ? "border-[3px] border-cyan bg-[#141414] shadow-[5px_5px_0_#ff1f8e]" : "border-[3px] border-ink bg-cream text-night shadow-[5px_5px_0_#0a0a0a]";

  if (done)
    return (
      <div className="mx-auto grid w-full max-w-3xl content-start gap-5 p-5" data-testid="topup-done">
        <div className={`${card} p-6`}>
          <p className={`font-display text-6xl leading-none ${club ? "neon-cyan" : "text-olive"}`}>CREDITS ADDED</p>
          <p className="mt-3 text-xl font-extrabold">
            +{formatJmd(done.amountJmd)} by {done.method === "card" ? "card (NCB terminal)" : done.method === "lynk" ? "Lynk" : "cash"}
            {done.ref ? ` · Ref ${done.ref}` : ""}
          </p>
          <p className="mt-4 text-sm font-extrabold uppercase tracking-[0.2em] opacity-70">{done.account.name} · new balance</p>
          <p className={`font-display text-7xl leading-none ${club ? "text-acid" : "text-chili"}`} data-testid="topup-new-balance">
            {formatJmd(done.balanceAfter)}
          </p>
        </div>
        <div className="flex flex-wrap gap-4">
          {fromOrder && (
            <button type="button" onClick={() => onBackToOrder(code)} className={`poster-btn min-h-20 flex-1 text-3xl ${theme.charge}`} data-testid="topup-back-to-order">
              Back to order · charge credits
            </button>
          )}
          <button ref={doneBtn} type="button" onClick={reset} className={`poster-btn min-h-20 flex-1 text-3xl ${fromOrder ? theme.ghost : theme.charge}`} data-testid="topup-next">
            Next top-up
          </button>
        </div>
      </div>
    );

  return (
    <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-4 lg:grid-cols-[1fr_1.15fr] lg:p-5" data-testid="topup-panel">
      <div className="grid content-start gap-4">
        <div className="flex items-end justify-between gap-3">
          <h2 className={`font-display text-5xl leading-none ${club ? "neon-magenta" : "text-saffron"}`}>TOP UP CREDITS</h2>
          {fromOrder && (
            <button type="button" onClick={() => onBackToOrder(null)} className={`poster-btn min-h-12 px-3 text-base ${theme.ghost}`}>
              ← Back to order
            </button>
          )}
        </div>
        {!account ? (
          <>
            <Scanner label="Scan guest QR / wristband" tone={theme.scannerTone} onScan={(c) => void lookup(c)} paused={busy} />
            {blocked && <BlockPanel result={blocked.result} message={blocked.message} name={blocked.name} />}
          </>
        ) : (
          <>
            <AccountCard account={account} theme={theme} label="Current balance" />
            {account.balance === 0 && account.passType === "BEACH" && (
              <p className={`text-base font-bold ${theme.muted}`}>Beach Entry has no credits included. Topping up lets this guest pay with credits today.</p>
            )}
            <button type="button" onClick={reset} disabled={busy} className={`poster-btn min-h-12 text-lg ${theme.ghost}`}>
              Different guest? Scan again
            </button>
          </>
        )}
      </div>

      <form
        className={`grid content-start gap-3 p-4 ${card} ${account ? "" : "pointer-events-none opacity-50"}`}
        aria-disabled={!account}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-end justify-between gap-3">
          <label htmlFor="topup-amount" className="text-sm font-extrabold uppercase tracking-[0.2em]">
            Amount (JMD = credits)
          </label>
          <span className="text-xs font-bold opacity-70">Max {formatJmd(topUpMax)}</span>
        </div>
        <input
          id="topup-amount"
          inputMode="numeric"
          value={amount ? formatJmd(Number(amount)) : ""}
          placeholder="J$0"
          onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 6))}
          className={`min-h-16 w-full border-[3px] border-ink px-4 text-right font-display text-5xl outline-none ${club ? "bg-black text-acid" : "bg-white text-night"}`}
          data-testid="topup-amount"
          disabled={!account}
        />
        <div className="grid grid-cols-4 gap-3">
          {QUICK.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setAmount(String(q))}
              className={`poster-btn min-h-12 px-2 py-1 text-2xl ${n === q ? theme.tertiary : theme.ghost}`}
              aria-pressed={n === q}
            >
              {q.toLocaleString("en-JM")}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-6 gap-2" aria-label="Keypad">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "⌫", "C"].map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => key(k)}
              className={`min-h-11 border-[3px] border-ink font-display text-2xl ${club ? "bg-[#222] text-white" : "bg-white text-night"}`}
              aria-label={k === "⌫" ? "Delete digit" : k === "C" ? "Clear amount" : k}
            >
              {k}
            </button>
          ))}
        </div>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-extrabold uppercase tracking-[0.2em]">Paid by</legend>
          <div className="grid grid-cols-2 gap-3">
            {(["card", "lynk"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMethod(m)}
                aria-pressed={method === m}
                data-testid={`topup-method-${m}`}
                className={`poster-btn min-h-14 py-1 text-3xl ${method === m ? (m === "card" ? theme.primary : theme.secondary) + " ring-4 ring-white ring-offset-2 ring-offset-ink" : theme.ghost}`}
              >
                {m === "card" ? "Card" : "Lynk"}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setMethod("cash")}
            aria-pressed={method === "cash"}
            data-testid="topup-method-cash"
            className={`min-h-10 justify-self-end border-2 border-dashed px-3 text-sm font-bold ${method === "cash" ? "border-solid border-ink bg-sun text-ink" : club ? "border-white/40 text-white/80" : "border-night/40 text-night/80"}`}
          >
            Cash · allowed, card or Lynk preferred
          </button>
        </fieldset>

        {method && method !== "cash" && (
          <label className="grid gap-1">
            <span className="text-sm font-extrabold uppercase tracking-wider">{method === "card" ? "Terminal approval code (optional)" : "Lynk reference (optional)"}</span>
            <input value={ref} onChange={(e) => setRef(e.target.value.slice(0, 64))} autoComplete="off" className="min-h-11 border-[3px] border-ink bg-white px-3 font-mono text-lg font-bold text-ink outline-none" data-testid="topup-ref" />
          </label>
        )}

        {error && (
          <p role="alert" className="border-[3px] border-ink bg-coral px-4 py-3 font-bold text-white">
            {error}
          </p>
        )}

        <button type="submit" disabled={!account || !method || !valid || busy} className={`poster-btn min-h-16 text-3xl ${theme.charge}`} data-testid="topup-confirm">
          {busy ? "Adding…" : valid ? `Add ${formatJmd(n)} credits` : "Enter an amount"}
        </button>
      </form>
    </div>
  );
}
