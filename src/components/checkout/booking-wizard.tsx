"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { addDaysStr, formatLongDate, monthGrid, monthLabel, monthStart, shiftMonth } from "./dates";
import { LynkMark, CardMarks } from "./marks";

type PassType = "FAMILY" | "DAY" | "BEACH";
type Provider = "wipay" | "lynk";
type Day = { date: string; remaining: number; full: boolean };

export type WizardConfig = {
  today: string;
  lastBookable: string;
  bookingWindowDays: number;
  expiry: string;
  holdMinutes: number;
  /** True once today's credit expiry time has passed: credit passes can't be bought for today. */
  todayCreditsExpired: boolean;
  familyMax: number;
  beachMax: number;
  passes: { type: PassType; name: string; includes: string[]; price: number; childPrice: number; credits: number }[];
  providers: Provider[];
  initialAvailability: Day[];
};

const SLUG: Record<PassType, string> = { FAMILY: "family", DAY: "day", BEACH: "beach-entry" };

const PASS_STYLE: Record<PassType, { on: string; chip: string; blurb: string }> = {
  FAMILY: { on: "bg-coral text-white", chip: "bg-coral text-white", blurb: "Up to 4 people · one shared QR" },
  DAY: { on: "bg-ink text-sun", chip: "bg-ink text-sun", blurb: "1 person · the full day" },
  BEACH: { on: "bg-teal text-white", chip: "bg-turquoise text-ink", blurb: "Entry only · no credits" },
};

const STEPS = ["Pass", "Date", "People", "Details", "Pay"] as const;

export function BookingWizard({ config, initialPass }: { config: WizardConfig; initialPass: PassType | null }) {
  const [step, setStep] = useState(initialPass ? 2 : 1);
  const [pass, setPass] = useState<PassType | null>(initialPass);
  const [date, setDate] = useState<string | null>(null);
  const [family, setFamily] = useState(2);
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [provider, setProvider] = useState<Provider | null>(config.providers.length === 1 ? config.providers[0] : null);
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [avail, setAvail] = useState<Map<string, Day>>(() => new Map(config.initialAvailability.map((d) => [d.date, d])));
  const [month, setMonth] = useState(monthStart(config.today));
  const [loadingMonth, setLoadingMonth] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);

  const p = config.passes.find((x) => x.type === pass) ?? null;
  const party = pass === "FAMILY" ? family : pass === "BEACH" ? adults + children : 1;
  const dayInfo = date ? avail.get(date) : undefined;
  const remainingOnDate = dayInfo?.remaining ?? Infinity;
  // A date picked earlier may no longer fit the party size (pass switched).
  useEffect(() => {
    if (date && dayInfo && (dayInfo.full || dayInfo.remaining < party)) setDate(null);
    else if (date === config.today && config.todayCreditsExpired && (p?.credits ?? 0) > 0) setDate(null);
  }, [date, dayInfo, party, p, config.today, config.todayCreditsExpired]);
  const total = !p ? 0 : pass === "BEACH" ? adults * p.price + children * p.childPrice : p.price;

  // Fetch availability for months not yet loaded.
  useEffect(() => {
    const first = month < config.today ? config.today : month;
    const lastOfMonth = addDaysStr(shiftMonth(month, 1), -1);
    if (first > config.lastBookable) return;
    let missing = false;
    for (let d = first; d <= lastOfMonth && d <= config.lastBookable; d = addDaysStr(d, 1)) {
      if (!avail.has(d)) {
        missing = true;
        break;
      }
    }
    if (!missing) return;
    let cancelled = false;
    setLoadingMonth(true);
    api<{ days: Day[] }>(`/api/availability?from=${first}&days=31`)
      .then((r) => {
        if (cancelled) return;
        setAvail((m) => {
          const n = new Map(m);
          r.days.forEach((d) => n.set(d.date, d));
          return n;
        });
      })
      .catch(() => !cancelled && setError("Couldn't load availability. Check your connection and try again."))
      .finally(() => !cancelled && setLoadingMonth(false));
    return () => {
      cancelled = true;
    };
  }, [month, avail, config.today, config.lastBookable]);

  async function refreshDate(d: string) {
    try {
      const r = await api<{ days: Day[] }>(`/api/availability?from=${monthStart(d) < config.today ? config.today : monthStart(d)}&days=31`);
      setAvail((m) => {
        const n = new Map(m);
        r.days.forEach((x) => n.set(x.date, x));
        return n;
      });
    } catch {
      /* ignore */
    }
  }

  function go(n: number) {
    setError(null);
    setStep(n);
    requestAnimationFrame(() => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function pickPass(t: PassType) {
    setPass(t);
    if (typeof window !== "undefined") {
      const u = new URL(window.location.href);
      u.searchParams.set("pass", SLUG[t]);
      window.history.replaceState(null, "", u.toString());
    }
    go(2);
  }

  const detailsError = useMemo(() => {
    if (name.trim().length < 2) return "Enter your full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return "Enter a valid email address. Your QR code is sent there.";
    if (phone.replace(/\D/g, "").length < 7) return "Enter a phone number (WhatsApp is best).";
    return null;
  }, [name, email, phone]);

  async function submit() {
    if (!pass || !date || !provider) return;
    setSubmitting(true);
    setError(null);
    try {
      const r = await api<{ redirectUrl: string }>("/api/checkout", {
        pass: SLUG[pass],
        visitDate: date,
        headcount: pass === "BEACH" ? undefined : party,
        adults: pass === "BEACH" ? adults : undefined,
        children: pass === "BEACH" ? children : undefined,
        name,
        email,
        phone,
        provider,
      });
      window.location.assign(r.redirectUrl);
    } catch (e) {
      setSubmitting(false);
      if (e instanceof ApiError && (e.data as { code?: string })?.code === "sold_out") {
        await refreshDate(date);
        setDate(null);
        setStep(2);
        setError(e.message);
        topRef.current?.scrollIntoView({ behavior: "smooth" });
        return;
      }
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    }
  }

  return (
    <div ref={topRef} className="mx-auto max-w-3xl scroll-mt-28 px-4 pb-16 pt-6 sm:pt-10">
      <header className="mb-5">
        <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-ink/70">Sunny Beach Inn · Cutlass Bay</p>
        <h1 className="font-display text-6xl leading-[0.85] sm:text-7xl">
          Book your <span className="text-coral [-webkit-text-stroke:2px_#0a0a0a]">beach day</span>
        </h1>
      </header>

      <Progress step={step} onJump={(n) => n < step && go(n)} />

      {error && (
        <div role="alert" className="mt-4 border-[3px] border-ink bg-coral px-4 py-3 font-bold text-white shadow-[4px_4px_0_#0a0a0a]">
          {error}
        </div>
      )}

      <section className="poster-card mt-5 bg-white" aria-live="polite">
        {step === 1 && (
          <StepShell n={1} title="Pick your pass">
            <div className="grid gap-4">
              {config.passes.map((x) => {
                const st = PASS_STYLE[x.type];
                const selected = pass === x.type;
                return (
                  <button
                    key={x.type}
                    type="button"
                    onClick={() => pickPass(x.type)}
                    aria-pressed={selected}
                    className={`group relative flex w-full items-stretch border-[3px] border-ink text-left transition-transform active:translate-x-[3px] active:translate-y-[3px] ${selected ? "shadow-[2px_2px_0_#0a0a0a] ring-4 ring-sun" : "shadow-[5px_5px_0_#0a0a0a]"}`}
                  >
                    <span className={`flex w-24 shrink-0 flex-col items-center justify-center border-r-[3px] border-ink p-2 text-center sm:w-32 ${st.chip}`}>
                      <span className="font-display text-2xl leading-none sm:text-3xl">{formatJmd(x.price)}</span>
                      <span className="mt-1 text-[10px] font-extrabold uppercase tracking-wider">{x.type === "FAMILY" ? "per pass" : x.type === "DAY" ? "per person" : "age 12+"}</span>
                      {x.type === "BEACH" && <span className="mt-1 text-[10px] font-extrabold uppercase">{formatJmd(x.childPrice)} under 12</span>}
                    </span>
                    <span className="flex flex-1 flex-col justify-center gap-1 bg-white p-3 sm:p-4">
                      <span className="font-display text-3xl leading-none sm:text-4xl">{x.name}</span>
                      <span className="text-sm font-extrabold uppercase tracking-wide text-teal">{st.blurb}</span>
                      <span className="text-sm font-bold">{x.credits > 0 ? `${x.credits.toLocaleString("en-JM")} credits to spend on food & drinks` : "No credits. Pay at outlets by card, Lynk or cash."}</span>
                    </span>
                    {selected && <span className="absolute -right-2 -top-3 rotate-6 border-[3px] border-ink bg-sun px-2 font-display text-lg">Picked</span>}
                  </button>
                );
              })}
            </div>
            <p className="mt-4 text-sm font-bold">
              Beach Entry is entry only. The <strong>Single Day Pass</strong> includes credits.
            </p>
          </StepShell>
        )}

        {step === 2 && p && (
          <StepShell n={2} title="Pick your date" sub={`${p.name} · ${party} ${party === 1 ? "person" : "people"}`}>
            <Calendar
              month={month}
              setMonth={setMonth}
              today={config.today}
              lastBookable={config.lastBookable}
              avail={avail}
              party={party}
              todayClosed={config.todayCreditsExpired && p.credits > 0}
              selected={date}
              loading={loadingMonth}
              onPick={(d) => {
                setDate(d);
                setError(null);
              }}
            />
            {date && (
              <p className="mt-4 border-[3px] border-ink bg-sand px-3 py-2 font-bold">
                Selected: <span className="font-display text-2xl">{formatLongDate(date)}</span>
                {dayInfo && dayInfo.remaining <= 20 && <span className="ml-2 text-coral">· only {dayInfo.remaining} left</span>}
              </p>
            )}
            <Nav back={() => go(1)} next={() => go(3)} nextDisabled={!date} nextLabel="Next: people" />
          </StepShell>
        )}

        {step === 3 && p && date && (
          <StepShell n={3} title="Who's coming?" sub={`${p.name} · ${formatLongDate(date)}`}>
            {pass === "FAMILY" && (
              <>
                <Stepper
                  label="People on this Family Pass"
                  hint={`1 to ${config.familyMax} people. Everyone shares one QR and one credit balance.`}
                  value={family}
                  min={1}
                  max={Math.min(config.familyMax, remainingOnDate)}
                  onChange={setFamily}
                />
                {family >= config.familyMax && (
                  <p className="mt-3 border-[3px] border-ink bg-sun px-3 py-2 text-sm font-bold">
                    A Family Pass is capped at {config.familyMax} people. Bigger group? Book an extra pass for the others.
                  </p>
                )}
              </>
            )}
            {pass === "DAY" && (
              <div className="border-[3px] border-ink bg-sand p-4">
                <p className="font-display text-4xl">1 person</p>
                <p className="mt-1 text-sm font-bold">A Single Day Pass is for one person. Coming with others? Each person needs their own pass, or look at the Family Pass.</p>
              </div>
            )}
            {pass === "BEACH" && (
              <div className="grid gap-4">
                <Stepper
                  label="Aged 12+"
                  hint={`${formatJmd(p.price)} each`}
                  value={adults}
                  min={1}
                  max={Math.min(config.beachMax, remainingOnDate) - children}
                  onChange={setAdults}
                />
                <Stepper
                  label="Children under 12"
                  hint={`${formatJmd(p.childPrice)} each`}
                  value={children}
                  min={0}
                  max={Math.min(config.beachMax, remainingOnDate) - adults}
                  onChange={setChildren}
                />
                <p className="text-sm font-bold">At least one person aged 12+ is required. Max {config.beachMax} per booking (WhatsApp us for larger groups).</p>
              </div>
            )}
            {Number.isFinite(remainingOnDate) && remainingOnDate <= 20 && (
              <p className="mt-3 text-sm font-extrabold uppercase text-coral">Only {remainingOnDate} spots left on this date</p>
            )}
            <div className="mt-5 flex items-center justify-between border-t-[3px] border-dashed border-ink pt-4">
              <span className="text-sm font-extrabold uppercase tracking-wider">Total</span>
              <span className="font-display text-4xl">{formatJmd(total)}</span>
            </div>
            <Nav back={() => go(2)} next={() => go(4)} nextDisabled={party < 1 || party > remainingOnDate} nextLabel="Next: your details" />
          </StepShell>
        )}

        {step === 4 && (
          <StepShell n={4} title="Your details" sub="Your QR code and receipt are emailed here.">
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!detailsError) go(5);
              }}
            >
              <Field id="bk-name" label="Full name" value={name} onChange={setName} autoComplete="name" placeholder="e.g. Kemar Reid" />
              <Field id="bk-email" label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" placeholder="you@example.com" inputMode="email" />
              <Field id="bk-phone" label="Phone / WhatsApp" type="tel" value={phone} onChange={setPhone} autoComplete="tel" placeholder="876-555-0123" inputMode="tel" />
              {detailsError && (name || email || phone) && <p className="text-sm font-bold text-coral">{detailsError}</p>}
              <Nav back={() => go(3)} submit nextDisabled={!!detailsError} nextLabel="Next: review & pay" />
            </form>
          </StepShell>
        )}

        {step === 5 && p && date && (
          <StepShell n={5} title="Review & pay">
            <div className="border-[3px] border-ink">
              <div className={`flex items-end justify-between gap-3 border-b-[3px] border-ink px-4 py-3 ${PASS_STYLE[p.type].on}`}>
                <div>
                  <p className="font-display text-4xl leading-none">{p.name}</p>
                  <p className="mt-1 text-sm font-extrabold uppercase tracking-wide">{formatLongDate(date)}</p>
                </div>
                <p className="font-display text-4xl leading-none">{formatJmd(total)}</p>
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 px-4 py-3 text-sm">
                <dt className="font-bold text-ink/70">People</dt>
                <dd className="text-right font-extrabold">
                  {pass === "BEACH" ? `${adults} aged 12+${children ? ` · ${children} under 12` : ""}` : `${party} ${party === 1 ? "person" : "people"}`}
                </dd>
                <dt className="font-bold text-ink/70">Credits loaded</dt>
                <dd className="text-right font-extrabold">{p.credits > 0 ? `${p.credits.toLocaleString("en-JM")} credits` : "None (entry only)"}</dd>
                <dt className="font-bold text-ink/70">Name</dt>
                <dd className="truncate text-right font-extrabold">{name}</dd>
                <dt className="font-bold text-ink/70">Email</dt>
                <dd className="truncate text-right font-extrabold">{email}</dd>
                <dt className="font-bold text-ink/70">Phone</dt>
                <dd className="text-right font-extrabold">{phone}</dd>
              </dl>
              <div className="border-t-[3px] border-ink bg-sand px-4 py-3">
                <p className="font-display text-xl">What&apos;s included</p>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {p.includes.map((i) => (
                    <li key={i} className="flex gap-2">
                      <span className="mt-1.5 h-2.5 w-2.5 shrink-0 border-2 border-ink bg-coral" aria-hidden="true" />
                      <span>{i}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {p.credits > 0 && (
              <div className="mt-4 flex flex-col items-start sm:flex-row sm:items-center gap-3 border-[3px] border-ink bg-ink p-3 text-sand">
                <span className="shrink-0 whitespace-nowrap font-display text-4xl leading-none text-sun">{config.expiry}</span>
                <p className="text-sm font-bold">
                  Credits are for {formatLongDate(date)} only and <span className="text-sun">expire at {config.expiry}</span> (Jamaica time). Leftover credits are
                  forfeited, not refunded. 1 credit = J$1.
                </p>
              </div>
            )}

            <fieldset className="mt-6">
              <legend className="font-display text-3xl">How would you like to pay?</legend>
              {config.providers.length === 0 && <p className="mt-2 font-bold text-coral">Online payment is switched off right now. WhatsApp us to book.</p>}
              <div className="mt-3 grid gap-3">
                {config.providers.includes("lynk") && (
                  <PayOption id="lynk" checked={provider === "lynk"} onSelect={() => setProvider("lynk")} title="Pay with Lynk" note="For locals. Needs a Jamaican Lynk account (TRN). Approve in your Lynk app." mark={<LynkMark />} />
                )}
                {config.providers.includes("wipay") && (
                  <PayOption id="wipay" checked={provider === "wipay"} onSelect={() => setProvider("wipay")} title="Pay by card (WiPay)" note="Visa or Mastercard. Great for visitors. Secure WiPay checkout." mark={<CardMarks />} />
                )}
              </div>
            </fieldset>

            {p.credits > 0 && (
              <label className="mt-5 flex cursor-pointer items-start gap-3 border-[3px] border-ink bg-sand p-3 text-sm font-bold">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-6 w-6 shrink-0 accent-coral" />
                <span>I understand credits expire at {config.expiry} on my booked day and leftover credits are not refunded.</span>
              </label>
            )}

            <p className="mt-4 text-xs font-bold text-ink/70">We hold your spots for {config.holdMinutes} minutes while you pay. Demo site: payments are simulated, no real money moves.</p>

            <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
              <button type="button" onClick={() => go(4)} className="poster-btn bg-white" disabled={submitting}>
                Back
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={submitting || !provider || (p.credits > 0 && !agree)}
                className="poster-btn bg-coral text-2xl text-white"
              >
                {submitting ? "Holding your spot…" : `Pay ${formatJmd(total)}${provider === "lynk" ? " with Lynk" : provider === "wipay" ? " by card" : ""}`}
              </button>
            </div>
          </StepShell>
        )}
      </section>
    </div>
  );
}

function Progress({ step, onJump }: { step: number; onJump: (n: number) => void }) {
  return (
    <ol className="grid grid-cols-5 gap-1.5" aria-label="Booking steps">
      {STEPS.map((s, i) => {
        const n = i + 1;
        const state = n < step ? "done" : n === step ? "now" : "todo";
        return (
          <li key={s}>
            <button
              type="button"
              onClick={() => onJump(n)}
              disabled={n >= step}
              aria-current={state === "now" ? "step" : undefined}
              className={`flex w-full flex-col items-center border-[3px] border-ink py-1.5 disabled:cursor-default ${state === "now" ? "bg-ink text-sun" : state === "done" ? "bg-coral text-white" : "bg-white/70 text-ink/60"}`}
            >
              <span className="font-display text-xl leading-none">{state === "done" ? "✓" : n}</span>
              <span className="text-[10px] font-extrabold uppercase tracking-wider">{s}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function StepShell({ n, title, sub, children }: { n: number; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="p-4 sm:p-6">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center border-[3px] border-ink bg-sun font-display text-2xl">{n}</span>
        <div>
          <h2 className="font-display text-4xl leading-none sm:text-5xl">{title}</h2>
          {sub && <p className="mt-1 text-sm font-bold text-teal">{sub}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}

function Nav({ back, next, nextDisabled, nextLabel, submit }: { back: () => void; next?: () => void; nextDisabled?: boolean; nextLabel: string; submit?: boolean }) {
  return (
    <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
      <button type="button" onClick={back} className="poster-btn bg-white">
        Back
      </button>
      <button type={submit ? "submit" : "button"} onClick={submit ? undefined : next} disabled={nextDisabled} className="poster-btn bg-coral text-white">
        {nextLabel} →
      </button>
    </div>
  );
}

function Stepper({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const hi = Math.max(min, max);
  useEffect(() => {
    if (value > hi) onChange(hi);
  }, [value, hi, onChange]);
  const id = label.replace(/\W+/g, "-").toLowerCase();
  return (
    <div className="flex items-center justify-between gap-3 border-[3px] border-ink bg-sand p-3">
      <div>
        <p id={id} className="font-display text-2xl leading-none">
          {label}
        </p>
        {hint && <p className="mt-1 text-xs font-bold">{hint}</p>}
      </div>
      <div className="flex items-center" role="group" aria-labelledby={id}>
        <button type="button" aria-label={`Fewer: ${label}`} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} className="h-14 w-14 border-[3px] border-ink bg-white font-display text-3xl disabled:opacity-30">
          −
        </button>
        <output aria-live="polite" className="flex h-14 w-14 items-center justify-center border-y-[3px] border-ink bg-white font-display text-4xl">
          {value}
        </output>
        <button type="button" aria-label={`More: ${label}`} onClick={() => onChange(Math.min(hi, value + 1))} disabled={value >= hi} className="h-14 w-14 border-[3px] border-ink bg-sun font-display text-3xl disabled:opacity-30">
          +
        </button>
      </div>
    </div>
  );
}

function Field(props: { id: string; label: string; value: string; onChange: (v: string) => void; type?: string; autoComplete?: string; placeholder?: string; inputMode?: "email" | "tel" | "text" }) {
  return (
    <div>
      <label htmlFor={props.id} className="mb-1 block text-sm font-extrabold uppercase tracking-wider">
        {props.label}
      </label>
      <input
        id={props.id}
        type={props.type ?? "text"}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete={props.autoComplete}
        placeholder={props.placeholder}
        inputMode={props.inputMode}
        required
        maxLength={props.type === "email" ? 120 : 80}
        className="w-full border-[3px] border-ink bg-white px-3 py-3 text-lg font-bold placeholder:font-normal placeholder:text-ink/40 focus:bg-sun/20 focus:outline-none"
      />
    </div>
  );
}

function PayOption({ id, checked, onSelect, title, note, mark }: { id: string; checked: boolean; onSelect: () => void; title: string; note: string; mark: React.ReactNode }) {
  return (
    <label htmlFor={`pay-${id}`} className={`flex cursor-pointer items-center gap-3 border-[3px] border-ink p-3 ${checked ? "bg-sun shadow-[2px_2px_0_#0a0a0a]" : "bg-white shadow-[5px_5px_0_#0a0a0a]"}`}>
      <input id={`pay-${id}`} type="radio" name="provider" value={id} checked={checked} onChange={onSelect} className="h-6 w-6 shrink-0 accent-ink" />
      <span className="flex-1">
        <span className="block font-display text-2xl leading-none">{title}</span>
        <span className="mt-1 block text-sm font-bold">{note}</span>
      </span>
      <span className="shrink-0">{mark}</span>
    </label>
  );
}

function Calendar(props: {
  month: string;
  setMonth: (m: string) => void;
  today: string;
  lastBookable: string;
  avail: Map<string, Day>;
  party: number;
  todayClosed: boolean;
  selected: string | null;
  loading: boolean;
  onPick: (d: string) => void;
}) {
  const { month, today, lastBookable, avail, party, selected } = props;
  const cells = monthGrid(month);
  const canPrev = month > monthStart(today);
  const canNext = shiftMonth(month, 1) <= lastBookable;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" onClick={() => props.setMonth(shiftMonth(month, -1))} disabled={!canPrev} className="poster-btn bg-white px-3 py-1.5" aria-label="Previous month">
          ←
        </button>
        <p className="font-display text-3xl" aria-live="polite">
          {monthLabel(month)}
        </p>
        <button type="button" onClick={() => props.setMonth(shiftMonth(month, 1))} disabled={!canNext} className="poster-btn bg-white px-3 py-1.5" aria-label="Next month">
          →
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-extrabold uppercase tracking-wider" aria-hidden="true">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <span key={d} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <div className={`grid grid-cols-7 gap-1 ${props.loading ? "opacity-60" : ""}`}>
        {cells.map((d, i) => {
          if (!d) return <span key={`x${i}`} />;
          const info = avail.get(d);
          const outOfWindow = d < today || d > lastBookable || (d === today && props.todayClosed);
          const full = !!info?.full || (info ? info.remaining <= 0 : false);
          const tooFew = !!info && !full && info.remaining < party;
          const unknown = !outOfWindow && !info;
          const disabled = outOfWindow || full || tooFew || unknown;
          const isSel = d === selected;
          const dayNum = Number(d.slice(8));
          let tag = "";
          if (!outOfWindow && full) tag = "Full";
          else if (!outOfWindow && tooFew) tag = `${info!.remaining} left`;
          else if (!outOfWindow && info && info.remaining <= 20) tag = `${info.remaining} left`;
          else if (d === today) tag = "Today";
          if (d === today && props.todayClosed) tag = "Closed";
          const label = `${formatLongDate(d)}${full && !outOfWindow ? ", fully booked" : tooFew ? `, only ${info!.remaining} left` : outOfWindow ? ", not available" : info ? `, ${info.remaining} spots left` : ""}`;
          return (
            <button
              key={d}
              type="button"
              data-date={d}
              disabled={disabled}
              onClick={() => props.onPick(d)}
              aria-pressed={isSel}
              aria-label={label}
              title={tooFew ? `Only ${info!.remaining} left` : full ? "Fully booked" : undefined}
              className={[
                "relative flex aspect-square min-h-11 flex-col items-center justify-center border-2 leading-none",
                isSel
                  ? "border-ink bg-coral text-white shadow-[3px_3px_0_#0a0a0a]"
                  : outOfWindow
                    ? "border-transparent text-ink/25"
                    : full || tooFew
                      ? "cursor-not-allowed border-ink/30 bg-[repeating-linear-gradient(135deg,#d6d0c4_0_4px,#ece6da_4px_8px)] text-ink/45"
                      : unknown
                        ? "border-ink/20 text-ink/40"
                        : "border-ink bg-white hover:bg-sun",
              ].join(" ")}
            >
              <span className={`font-display text-xl sm:text-2xl ${full && !outOfWindow ? "line-through" : ""}`}>{dayNum}</span>
              {tag && <span className={`mt-0.5 text-[9px] font-extrabold uppercase sm:text-[10px] ${isSel ? "text-white" : full || tooFew ? "text-ink/70" : "text-coral"}`}>{tag}</span>}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-3 text-xs font-bold">
        <span className="flex items-center gap-1.5">
          <span className="h-4 w-4 border-2 border-ink bg-white" /> Available
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-4 w-4 border-2 border-ink/30 bg-[repeating-linear-gradient(135deg,#d6d0c4_0_3px,#ece6da_3px_6px)]" /> Fully booked / not enough spots
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-4 w-4 border-2 border-ink bg-coral" /> Your pick
        </span>
      </div>
    </div>
  );
}
