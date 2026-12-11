"use client";

import { useState, type ReactNode } from "react";
import { formatJmd } from "@/lib/money";
import { FAMILY_MAX_PEOPLE } from "@/lib/passes";
import { formatHhmm } from "@/lib/time";
import { ErrorBox, OkBox, useAdminAction } from "./client";

type S = {
  familyPassPriceJmd: number;
  familyPassCredits: number;
  dayPassPriceJmd: number;
  dayPassCredits: number;
  beachAdultPriceJmd: number;
  beachChildPriceJmd: number;
  dailyCapacity: number;
  creditExpiryTime: string;
  usdToJmdRate: number;
  enabledProviders: string[];
  holdMinutes: number;
  bookingWindowDays: number;
};
type NumKey = Exclude<keyof S, "creditExpiryTime" | "enabledProviders">;

const input = "w-full border-[3px] border-ink bg-white px-3 py-2.5 text-xl font-bold focus:outline-none focus:ring-4 focus:ring-coral/50";
const lbl = "text-xs font-extrabold uppercase tracking-wider";

/** Jamaica is UTC-5 all year (no DST). */
function cronFor(hhmm: string): string | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  return `${Number(m[2])} ${(Number(m[1]) + 5) % 24} * * *`;
}

function Card({ title, children, tone = "bg-white" }: { title: string; children: ReactNode; tone?: string }) {
  return (
    <fieldset className={`poster-card ${tone} p-4`}>
      <legend className="-ml-1 border-[3px] border-ink bg-ink px-3 py-1 font-display text-2xl text-sun">{title}</legend>
      <div className="mt-2 grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function SettingsForm({ initial, providers }: { initial: S; providers: { id: string; label: string; simulated: boolean }[] }) {
  const [s, setS] = useState<S>(initial);
  const [raw, setRaw] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(initial).filter(([, v]) => typeof v === "number").map(([k, v]) => [k, String(v)])));
  const [ok, setOk] = useState<string | null>(null);
  const { run, busy, error, setError } = useAdminAction<{ changed: boolean; fields?: string[] }>();

  const num = (k: NumKey, label: string, hint?: string, suffix?: string) => (
    <label className="flex flex-col gap-1">
      <span className={lbl}>{label}</span>
      <div className="flex items-center gap-2">
        <input
          inputMode="numeric"
          pattern="[0-9]*"
          required
          value={raw[k] ?? ""}
          onChange={(e) => {
            const v = e.target.value.replace(/[^\d]/g, "").slice(0, 8);
            setRaw({ ...raw, [k]: v });
            setS({ ...s, [k]: v === "" ? NaN : Number(v) });
          }}
          className={input}
        />
        {suffix && <span className="whitespace-nowrap text-sm font-extrabold">{suffix}</span>}
      </div>
      {hint && <span className="text-xs font-semibold text-ink/70">{hint}</span>}
    </label>
  );

  const cron = cronFor(s.creditExpiryTime);
  const cronChanged = cron !== "0 22 * * *";

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setOk(null);
        if (s.enabledProviders.length === 0) return setError("Keep at least one online payment provider enabled.");
        const r = await run("/api/admin/settings", s);
        if (r) setOk(r.changed ? `Saved: ${r.fields?.length ?? 0} setting(s) changed. New prices apply to new bookings only.` : "No changes to save.");
      }}
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Family Pass" tone="bg-sun">
          {num("familyPassPriceJmd", "Price", undefined, "JMD")}
          {num("familyPassCredits", "Credits loaded", "1 credit = J$1, on ONE shared account / QR", "credits")}
          <p className="border-[3px] border-ink bg-white px-3 py-2 text-sm font-extrabold sm:col-span-2">
            Hard cap: {FAMILY_MAX_PEOPLE} people per Family Pass. This is fixed (also enforced in the database) and not editable.
          </p>
        </Card>
        <Card title="Single Day Pass" tone="bg-turquoise">
          {num("dayPassPriceJmd", "Price (1 person)", undefined, "JMD")}
          {num("dayPassCredits", "Credits loaded", undefined, "credits")}
        </Card>
        <Card title="Beach Entry (entry only, no credits)">
          {num("beachAdultPriceJmd", "Per person aged 12+", undefined, "JMD")}
          {num("beachChildPriceJmd", "Per child under 12", undefined, "JMD")}
        </Card>
        <Card title="Capacity & booking">
          {num("dailyCapacity", "Daily capacity", "People per day across all bookings (a Family Pass of 4 uses 4)", "people")}
          {num("bookingWindowDays", "Booking window", "How far ahead patrons can book online", "days")}
          {num("holdMinutes", "Checkout hold", "Spots are held while the patron pays", "min")}
        </Card>
        <Card title="Credit expiry" tone="bg-coral text-white">
          <label className="flex flex-col gap-1">
            <span className={lbl}>Credits expire at (Jamaica time)</span>
            <input type="time" required value={s.creditExpiryTime} onChange={(e) => setS({ ...s, creditExpiryTime: e.target.value })} className={`${input} text-ink`} />
            <span className="text-xs font-bold">= {/^\d{2}:\d{2}$/.test(s.creditExpiryTime) ? formatHhmm(s.creditExpiryTime) : "—"} on the visit day. Leftover credits are forfeited.</span>
          </label>
          <div className="border-[3px] border-ink bg-white p-3 text-sm font-semibold text-ink">
            <p className="font-extrabold">Credits expire automatically at 5:00 PM every day.</p>
            {cronChanged && cron && (
              <p className="mt-1 font-extrabold text-chili">
                You&apos;ve picked a different time. Ask your developer to update the automatic run time so it matches.
              </p>
            )}
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer font-extrabold uppercase tracking-wider text-ink/70">Technical</summary>
              <p className="mt-1">
                The expiry job is scheduled in <code className="font-mono">vercel.json</code> at 22:00 UTC (<code className="font-mono">0 22 * * *</code>).
                {cronChanged && cron && (
                  <>
                    {" "}
                    For this time it should be <code className="font-mono">{cron}</code>, then redeploy.
                  </>
                )}
              </p>
            </details>
          </div>
        </Card>
        <Card title="Exchange rate">
          {num("usdToJmdRate", "USD → JMD rate", undefined, "JMD per US$1")}
          <div className="flex flex-col gap-2 text-sm font-semibold">
            <span className="self-start border-[3px] border-ink bg-sun px-2 py-1 font-display text-xl">Exchange rate – confirm it&apos;s right</span>
            <p>Used by &quot;Reprice from USD&quot; on the menu editor (rounded to the nearest J$10). Changing it does not reprice menus automatically.</p>
            {Number.isFinite(s.usdToJmdRate) && <p>Example: US$14 → {formatJmd(Math.round((14 * s.usdToJmdRate) / 10) * 10)}</p>}
          </div>
        </Card>
      </div>

      <Card title="Online payment providers">
        <div className="flex flex-col gap-3 sm:col-span-2">
          {providers.map((p) => {
            const on = s.enabledProviders.includes(p.id);
            return (
              <label key={p.id} className={`flex items-center gap-3 border-[3px] border-ink px-4 py-3 ${on ? "bg-turquoise" : "bg-sand"}`}>
                <input
                  type="checkbox"
                  className="size-7 accent-ink"
                  checked={on}
                  onChange={(e) => setS({ ...s, enabledProviders: e.target.checked ? [...s.enabledProviders, p.id] : s.enabledProviders.filter((x) => x !== p.id) })}
                />
                <span className="font-display text-2xl">{p.label}</span>
                {p.simulated && <span className="border-2 border-ink bg-white px-2 text-xs font-extrabold uppercase">Simulated in this demo</span>}
              </label>
            );
          })}
          <p className="text-sm font-bold">At least one provider must stay enabled. In-person methods (card terminal, Lynk QR, cash, credits) are always available at the outlets.</p>
        </div>
      </Card>

      <div className="poster-card sticky bottom-3 z-10 flex flex-wrap items-center gap-4 bg-ink p-3">
        <button type="submit" disabled={busy} className="poster-btn bg-sun text-ink">
          {busy ? "Saving…" : "Save settings"}
        </button>
        <button
          type="button"
          className="poster-btn bg-white text-ink"
          onClick={() => {
            setS(initial);
            setRaw(Object.fromEntries(Object.entries(initial).filter(([, v]) => typeof v === "number").map(([k, v]) => [k, String(v)])));
            setOk(null);
            setError(null);
          }}
        >
          Undo changes
        </button>
        <div className="min-w-0 flex-1">
          <ErrorBox error={error} />
          {ok && <OkBox>{ok}</OkBox>}
        </div>
      </div>
    </form>
  );
}
