"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { createOrder, type BookingState } from "@/lib/actions";
import { PASSES, booking, usd, jmdFmt, ENTRY, DAY_PASS, FAMILY_PASS, type PassKey } from "@/lib/passes";

type Day = { date: string; available: boolean; closed?: true };
const FULL_MSG = "Sorry, this date is fully booked. Please pick another day.";
const CLOSED_MSG = "Bookings for today have closed (entry ends at 4 PM). Please pick another day.";
const ORDER: PassKey[] = ["entry", "day", "family"];
const UNIT: Record<PassKey, number> = { entry: ENTRY, day: DAY_PASS, family: FAMILY_PASS };
const PER: Record<PassKey, string> = { entry: "per person, children too", day: "per person", family: "per family of 3–4" };
const NO_REFUNDS = "All beach passes are non-refundable.";
// One checkout = one pass: one person, or one whole family (counted as 4).
const PEOPLE: Record<PassKey, number> = { entry: 1, day: 1, family: 4 };

const dayDate = (d: string) => new Date(d + "T12:00:00Z");
const longDate = (d: string) => dayDate(d).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

export default function BuyForm({ today }: { today: string }) {
  const [state, action, pending] = useActionState(createOrder, {} as BookingState);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [pass, setPass] = useState<PassKey>("day");
  const [date, setDate] = useState(today);
  const [days, setDays] = useState<Day[] | null>(null);
  const [fullDate, setFullDate] = useState<string | null>(null); // a day the server said is full
  const [closedDate, setClosedDate] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const people = PEOPLE[pass];
  const b = booking(pass, people);

  const loadDays = (n: number) => fetch(`/api/availability?people=${n}&pass=${pass}`, { cache: "no-store" }).then((r) => r.json()).then((j) => setDays(j.days)).catch(() => {});
  // Which days can take this group. The server only says yes/no; guests never see capacity numbers.
  useEffect(() => {
    if (!b) return;
    let on = true;
    const tick = () => fetch(`/api/availability?people=${b.people}&pass=${pass}`, { cache: "no-store" }).then((r) => r.json()).then((j) => on && setDays(j.days)).catch(() => {});
    tick();
    const t = setInterval(tick, 20000);
    return () => { on = false; clearInterval(t); };
  }, [b?.people, pass]); // eslint-disable-line react-hooks/exhaustive-deps

  // Server answer: hand-off panel, or back to the date step with the right message.
  useEffect(() => {
    if (state?.handoff) setStep(3);
    else if (state?.full) { setStep(2); setFullDate(date); if (b) loadDays(b.people); }
    else if (state?.closed) { setStep(2); setClosedDate(date); if (b) loadDays(b.people); }
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  // Until the guest picks a day themselves, start on the first day that's open for their group.
  useEffect(() => {
    if (!days || touched) return;
    const first = days.find((d) => d.available);
    if (first && first.date !== date) setDate(first.date);
  }, [days, touched]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the step changes, bring the form's heading into view and move focus to it (phones and screen readers).
  useEffect(() => {
    if (step === 1) return;
    top.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    top.current?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }, [step]);

  const choose = (p: PassKey) => {
    setPass(p);
    setStep(2);
  };
  const pick = (d: string) => { setTouched(true); setDate(d); };
  const picked = days?.find((d) => d.date === date);
  const closed = !!picked?.closed || closedDate === date;
  const noRoom = (!!picked && !picked.available) || fullDate === date || closed;
  const h = state?.handoff;
  const showHandoff = step === 3 && h && h.pass === pass && h.people === people && h.date === date;

  return (
    <div className="p-book" ref={top}>
      <ol className="p-steps" aria-label="Booking steps">
        <li className={step === 1 ? "on" : "done"}><b>1</b><span className="p-st-l">Choose a pass</span><span className="p-st-s" aria-hidden>Pass</span></li>
        <li className={step === 2 ? "on" : step === 3 ? "done" : ""}><b>2</b><span className="p-st-l">Choose a day</span><span className="p-st-s" aria-hidden>Day</span></li>
        <li className={step === 3 ? "on" : ""}><b>3</b><span className="p-st-l">Pay securely</span><span className="p-st-s" aria-hidden>Pay</span></li>
      </ol>

      {step === 1 && (
        <>
          <ul className="p-opts">
            {ORDER.map((k) => (
              <li key={k} className="p-opt">
                <h3>{PASSES[k].name}</h3>
                <p className="p-price">{usd(UNIT[k])}</p>
                <p className="p-price-sub">{PER[k]} · {jmdFmt(booking(k, k === "family" ? 3 : 1)!.jmd)}</p>
                <p>{PASSES[k].blurb}</p>
                <ul className="p-inc">{["Beach entry", ...PASSES[k].includes].map((i) => <li key={i}>{i}</li>)}</ul>
                <button type="button" className="p-btn p-btn-line" onClick={() => choose(k)}>Choose {PASSES[k].name}</button>
              </li>
            ))}
          </ul>
          <p className="muted small" style={{ margin: "24px 0 0" }}>{NO_REFUNDS}</p>
        </>
      )}

      {step === 2 && (
        <form action={action} className="p-panel" style={{ maxWidth: 640 }}>
          <input type="hidden" name="pass" value={pass} />
          <input type="hidden" name="people" value={people} />
          <input type="hidden" name="date" value={date} />
          <h2 tabIndex={-1} style={{ marginBottom: ".2em" }}>{PASSES[pass].name}</h2>
          <p className="muted" style={{ margin: 0 }}>{PASSES[pass].price}</p>

          <p className="muted small" style={{ margin: "8px 0 0" }}>{pass === "family"
            ? "One family pass covers your whole group of 3 or 4, with 2 loungers."
            : "This pass is for one person. Booking for more people? Each person books their own pass: just come back and book the next one after paying."}</p>

          <div className="p-field" id="date-label">Which day?</div>
          <DatePicker days={days} value={date} onPick={pick} />
          {picked?.available && !noRoom && <p className="p-chosen">{longDate(date)}</p>}

          {noRoom && <p className="p-err" role="alert">{closed ? CLOSED_MSG : FULL_MSG}</p>}
          {state?.error && !state.full && !state.closed && <p className="p-err" role="alert">{state.error}</p>}

          {b && <div className="p-total"><span>Total</span><span><b>{usd(b.total)}</b><small>({jmdFmt(b.jmd)})</small></span></div>}
          <div className="p-actions">
            <button type="button" className="p-btn p-btn-line" onClick={() => setStep(1)}>Back</button>
            <button className="p-btn p-btn-sun" disabled={!b || noRoom || pending || !days}>{pending ? "Checking…" : "Continue"}</button>
          </div>
        </form>
      )}

      {step === 3 && showHandoff && h && (
        <div style={{ maxWidth: 640 }}>
          <div className="p-panel" aria-labelledby="almost">
            <h2 id="almost" tabIndex={-1}>Almost done</h2>
            <p className="lead" style={{ marginBottom: 20 }}>Your day is available. Finish your booking on the hotel&apos;s secure booking page.</p>
            <dl className="p-sum">
              <dt>Pass</dt><dd>{PASSES[h.pass].name}</dd>
              <dt>For</dt><dd>{h.pass === "family" ? "One family (3–4 people)" : "One person"}</dd>
              <dt>Date</dt><dd>{longDate(h.date)}</dd>
              <dt>Total</dt><dd>{usd(h.total)} <span className="muted" style={{ fontWeight: 500 }}>({jmdFmt(h.jmd)})</span></dd>
              <dt>Refunds</dt><dd>Non-refundable</dd>
            </dl>

            <h3 style={{ marginTop: 28, fontSize: "1.5rem" }}>On the booking page</h3>
            <ol className="p-how">
              <li>Tap <b>Continue to secure payment</b>. The booking page opens on <span className="p-pick">{longDate(h.date)}</span> {h.preselected ? "showing just your pass." : <>with the <b>Day Pass</b> at the top.</>}</li>
              <li>Tap <b>Add</b> next to <span className="p-pick">{h.pkg}</span> (the booking page&apos;s name for the {PASSES[h.pass].name}).{!h.preselected && h.pkg !== PASSES.entry.cbPackage && <> If you don&apos;t see it, tap <b>View offers</b> first.</>}</li>
              <li>Enter your name, email and phone, and pay.</li>
            </ol>
            <p className="muted small" style={{ marginTop: 16 }}>The booking page shows a check-out date of the next day. That&apos;s normal: your pass is for {longDate(h.date)} only.</p>
            {h.pass === "family" && <p className="muted small" style={{ marginTop: 8 }}>The booking page also shows 1 guest. That&apos;s normal too: one Family Escape covers your whole group of 3 or 4. Please don&apos;t change the number of guests.</p>}

            <a className="p-btn p-btn-sun p-btn-block p-btn-big" href={h.url} style={{ marginTop: 20 }}>Continue to secure payment</a>
            <div className="p-note">
              <p>Payment is taken securely by Sunny Beach Inn&apos;s booking system (Cloudbeds). Your QR pass is emailed to you after payment.</p>
              {h.pass !== "family" && <p>Booking for more people? After paying, come back to this page and book the next pass. Each person gets their own QR.</p>}
            </div>
            <div className="p-actions" style={{ marginTop: 18 }}>
              <button type="button" className="p-link" onClick={() => setStep(2)}>Change something</button>
            </div>
          </div>
        </div>
      )}
      {step === 3 && !showHandoff && (
        <div className="p-panel" style={{ maxWidth: 640 }}>
          <p>Your choice changed. Please check the day again.</p>
          <button type="button" className="p-btn p-btn-sun" onClick={() => setStep(2)}>Back</button>
        </div>
      )}
    </div>
  );
}

/** Next six weeks as buttons. Fully booked (or closed) days are greyed out and can't be picked. */
function DatePicker({ days, value, onPick }: { days: Day[] | null; value: string; onPick: (d: string) => void }) {
  if (!days) return <p className="muted">Loading dates…</p>;
  const lead = dayDate(days[0].date).getUTCDay();
  return (
    <div className="p-cal" role="group" aria-labelledby="date-label">
      {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => <div key={i} className="p-cal-h" aria-hidden>{w}</div>)}
      {Array.from({ length: lead }, (_, i) => <div key={"x" + i} />)}
      {days.map((d, i) => {
        const dt = dayDate(d.date);
        const label = longDate(d.date);
        return (
          <button key={d.date} type="button" disabled={!d.available}
            className={"p-cal-d" + (d.date === value ? " on" : "")}
            aria-pressed={d.date === value} aria-label={label + (d.available ? "" : d.closed ? ", closed" : ", fully booked")}
            title={d.available ? label : d.closed ? "Closed" : "Fully booked"}
            data-date={d.date}
            onClick={() => onPick(d.date)}>
            {dt.getUTCDate() === 1 || i === 0 ? <small>{dt.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}</small> : null}
            {dt.getUTCDate()}
          </button>
        );
      })}
    </div>
  );
}
