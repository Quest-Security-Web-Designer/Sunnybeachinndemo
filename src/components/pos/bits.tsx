"use client";

import type { ReactNode } from "react";
import { ApiError, api } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { formatJmTime } from "@/lib/time";
import type { PosTheme } from "./theme";
import type { PosAccount, PosSummary } from "./types";

export function errMsg(e: unknown): string {
  if (e instanceof ApiError) {
    const d = e.data as { message?: string; error?: string } | undefined;
    return d?.message ?? d?.error ?? e.message;
  }
  return "No connection to the server. Check the Wi-Fi and try again.";
}

/**
 * No answer from the server (fetch threw) or a gateway error: we can't know whether the request was applied.
 * Money requests must then be re-sent with the SAME clientRequestId, never simply "tried again".
 */
export function isDroppedConnection(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true;
  return e.status === 502 || e.status === 503 || e.status === 504;
}

/** A fresh idempotency key for one sale / top-up. */
export function newRequestId(): string {
  return crypto.randomUUID();
}

const RETRY_DELAYS_MS = [700, 1500, 3000, 5000];

/**
 * POST a money request that carries a clientRequestId. If the connection drops, re-send the identical body
 * (same id) a few times; the server returns the original receipt if the first attempt went through.
 * `onDropped` fires before each automatic re-send. Throws the last error if the server never answers.
 */
export async function postIdempotent<T>(path: string, body: { clientRequestId: string } & Record<string, unknown>, onDropped: (attempt: number) => void): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await api<T>(path, body);
    } catch (e) {
      if (!isDroppedConnection(e)) throw e;
      last = e;
      if (attempt === RETRY_DELAYS_MS.length) break;
      onDropped(attempt + 1);
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
  throw last;
}

/** Shown while a money request is being re-checked after a dropped connection. */
export function ConnectionCheck({ what, failed, onCheckAgain, busy }: { what: "sale" | "top-up"; failed: boolean; onCheckAgain: () => void; busy: boolean }) {
  return (
    <div role="alert" aria-live="assertive" className="mb-4 border-[3px] border-ink bg-sun text-ink shadow-[6px_6px_0_#0a0a0a]" data-testid="connection-check">
      <div className="px-5 py-4">
        <p className="font-display text-3xl leading-none sm:text-4xl">{failed ? "STILL NO CONNECTION" : "CONNECTION DROPPED"}</p>
        <p className="mt-2 text-base font-bold">
          {failed
            ? `We couldn't confirm whether the ${what} went through. Do not take another payment or charge again. When the Wi-Fi is back, tap Check again: it can't charge twice.`
            : `Checking whether the ${what} went through…`}
        </p>
      </div>
      {failed && (
        <div className="border-t-[3px] border-ink bg-ink/10 px-5 py-3">
          <button type="button" onClick={onCheckAgain} disabled={busy} className="poster-btn min-h-14 bg-ink px-5 text-xl text-sun" data-testid="check-again">
            {busy ? "Checking…" : "Check again"}
          </button>
        </div>
      )}
    </div>
  );
}

export function Badge18({ theme, className = "" }: { theme: PosTheme; className?: string }) {
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 font-display text-sm leading-none tracking-wider ${theme.badge18} ${className}`} title="Alcohol · 18+ only" aria-label="18 plus, alcohol">
      18+
    </span>
  );
}

/** Big, blunt result panels for scans and payments. */
export const BLOCK_TITLES: Record<string, string> = {
  not_checked_in: "NOT CHECKED IN",
  credits_expired: "CREDITS EXPIRED FOR TODAY",
  insufficient_funds: "NOT ENOUGH CREDITS",
  bad_signature: "INVALID CODE",
  bad_format: "INVALID CODE",
  not_found: "CODE NOT RECOGNISED",
  unlinked: "WRISTBAND NOT LINKED",
  deactivated: "WRISTBAND DEACTIVATED",
  not_yet_valid: "NOT VALID TODAY",
  expired: "PASS EXPIRED",
  cancelled: "BOOKING CANCELLED",
  rate_limited: "SLOW DOWN",
  menu_changed: "MENU CHANGED",
  invalid: "CHECK THE DETAILS",
  error: "SOMETHING WENT WRONG",
};

export const BLOCK_HINTS: Record<string, string> = {
  not_checked_in: "Send the guest to the gate to check in first.",
  credits_expired: "Take card, Lynk or cash instead.",
  unlinked: "Send the guest to the gate to link this wristband.",
  deactivated: "Ask the guest for their booking QR, or send them to the gate.",
  bad_signature: "This is not a valid Sunny Beach Inn code. Do not serve on credits.",
  bad_format: "This is not a Sunny Beach Inn QR or wristband.",
};

/**
 * Same semantic tones as the gate: STOP (red ✕) = the code itself is no good, do not serve on it;
 * CHECK (amber !) = fixable (low balance, not checked in yet, band not linked, credits over, not valid today);
 * anything else is a system state (ink/yellow). Text contrast >= 4.5:1 on each.
 */
const BLOCK_STOP = new Set(["bad_signature", "bad_format", "not_found", "deactivated", "expired", "cancelled"]);
const BLOCK_CHECK = new Set(["insufficient_funds", "not_checked_in", "unlinked", "credits_expired", "not_yet_valid"]);

export function blockTone(result: string): "stop" | "check" | "system" {
  return BLOCK_STOP.has(result) ? "stop" : BLOCK_CHECK.has(result) ? "check" : "system";
}

const BLOCK_TONE_CLASS = { stop: "bg-red-700 text-white", check: "bg-amber-400 text-ink", system: "bg-ink text-sun" } as const;
const BLOCK_ICON = { stop: "✕", check: "!", system: null } as const;

export function BlockPanel({ result, message, name, children }: { result: string; message?: string; name?: string | null; children?: ReactNode }) {
  const title = BLOCK_TITLES[result] ?? "CAN'T CONTINUE";
  const hint = BLOCK_HINTS[result];
  const tone = blockTone(result);
  const icon = BLOCK_ICON[tone];
  return (
    <div role="alert" data-testid={`pos-block-${tone}`} className={`border-[3px] border-ink shadow-[6px_6px_0_#0a0a0a] ${BLOCK_TONE_CLASS[tone]}`}>
      <div className={`flex items-start gap-4 px-5 py-4 ${tone === "check" ? "" : "halftone-light"}`}>
        {icon && (
          <span
            aria-hidden="true"
            className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-[4px] font-display text-4xl leading-none ${tone === "check" ? "border-ink bg-ink text-amber-400" : "border-white bg-white/15"}`}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          {tone === "stop" && <p className="font-display text-xl leading-none tracking-wide">DO NOT ACCEPT THIS CODE</p>}
          <p className="font-display text-4xl leading-none sm:text-5xl">{title}</p>
          {name && <p className="mt-2 text-lg font-extrabold uppercase tracking-wide">{name}</p>}
          {message && <p className="mt-2 text-base font-bold">{message}</p>}
          {hint && <p className="mt-1 text-base font-extrabold">{hint}</p>}
        </div>
      </div>
      {children && <div className={`flex flex-wrap gap-3 border-t-[3px] border-ink px-5 py-4 ${tone === "check" ? "bg-ink/10" : tone === "system" ? "bg-white/10" : "bg-ink/20"}`}>{children}</div>}
    </div>
  );
}

export function AccountCard({ account, theme, label = "Balance" }: { account: PosAccount; theme: PosTheme; label?: string }) {
  const club = theme.venue === "CLUB_INN";
  return (
    <div className={`border-[3px] ${club ? "border-cyan bg-[#141414] text-white" : "border-ink bg-white text-night"} shadow-[5px_5px_0_#0a0a0a]`}>
      <div className={`flex flex-wrap items-center gap-2 px-4 pt-3 text-xs font-extrabold uppercase tracking-[0.2em] ${club ? "text-cyan" : "text-chili"}`}>
        <span>{account.passName}</span>
        <span aria-hidden>·</span>
        <span>{account.via === "wristband" ? `Wristband${account.bandLabel ? ` · ${account.bandLabel}` : ""}` : "Booking QR"}</span>
        <span aria-hidden>·</span>
        <span>{account.bookingRef}</span>
      </div>
      <p className="px-4 pt-1 font-display text-4xl leading-none sm:text-5xl" data-testid="pos-account-name">
        {account.name}
      </p>
      <div className="mt-3 flex items-end justify-between gap-3 border-t-[3px] border-dashed border-current/30 px-4 py-3">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.2em] opacity-70">{label}</p>
          <p className="font-display text-5xl leading-none" data-testid="pos-account-balance">
            {formatJmd(account.balance)}
          </p>
        </div>
        <p className="text-right text-sm font-bold opacity-80">
          {account.creditsExpired ? (
            <span className="font-extrabold text-coral">Credits expired</span>
          ) : (
            <>Credits expire {formatJmTime(new Date(account.creditsExpireAt))}</>
          )}
        </p>
      </div>
    </div>
  );
}

const METHOD_LABEL: Record<string, string> = { credits: "Credits", card: "Card", lynk: "Lynk", cash: "Cash" };

export function SummaryStrip({ summary, theme, error }: { summary: PosSummary | null; theme: PosTheme; error?: boolean }) {
  const club = theme.venue === "CLUB_INN";
  const acc = club ? "text-acid" : "text-saffron";
  return (
    <div className={`no-print flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2 text-sm font-bold ${theme.strip}`} aria-label="Today's takings at this outlet" data-testid="pos-summary">
      <span className={`font-display text-lg tracking-wide ${acc}`}>TODAY</span>
      {!summary ? (
        <span className="opacity-70">{error ? "Couldn't load today's totals." : "Loading totals…"}</span>
      ) : (
        <>
          <span>
            Sales <b className={acc}>{summary.sales.count}</b> · <b className={acc}>{formatJmd(summary.sales.totalJmd)}</b>
          </span>
          {(["credits", "card", "lynk", "cash"] as const).map((m) => (
            <span key={m} className="opacity-90">
              {METHOD_LABEL[m]} {formatJmd(summary.sales.byMethod[m]?.totalJmd ?? 0)}
            </span>
          ))}
          <span>
            Top-ups <b className={acc}>{summary.topUps.count}</b> · <b className={acc}>{formatJmd(summary.topUps.totalJmd)}</b>
          </span>
          <span className="ml-auto opacity-90">
            Your sales {summary.mine.count} · {formatJmd(summary.mine.totalJmd)} · your top-ups {summary.mine.topUpCount ?? 0} · {formatJmd(summary.mine.topUpJmd ?? 0)}
          </span>
        </>
      )}
    </div>
  );
}

export { METHOD_LABEL };
