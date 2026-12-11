"use client";
import { useActionState, useEffect, useState } from "react";
import { createOrder, type BookingState } from "@/lib/actions";
import { PASSES, booking, usd, jmdFmt, ENTRY, DAY_PASS, FAMILY_PASS, MAX_PEOPLE, type PassKey } from "@/lib/passes";

type Day = { date: string; available: boolean; closed?: true };
const FULL_MSG = "Sorry, this date is fully booked. Please pick another day.";
const CLOSED_MSG = "Bookings for today have closed (entry ends at 4 PM). Please pick another day.";
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const ORDER: PassKey[] = ["entry", "day", "family"];
const UNIT: Record<PassKey, number> = { entry: ENTRY, day: DAY_PASS, family: FAMILY_PASS };
const PER: Record<PassKey, string> = { entry: "per person, children too", day: "per person", family: "per family of 3–4" };

const dayDate = (d: string) => new Date(d + "T12:00:00Z");
const longDate = (d: string) => dayDate(d).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

export default function BuyForm({ today }: { today: string }) {
  const [state, action, pending] = useActionState(createOrder, {} as BookingState);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [pass, setPass] = useState<PassKey>("day");
  const [people, setPeople] = useState(1);
  const [date, setDate] = useState(today);
  const [days, setDays] = useState<Day[] | null>(null);
  const [fullDate, setFullDate] = useState<string | null>(null); // a day the server said is full
  const [closedDate, setClosedDate] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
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
    if (state?.handoff) { setStep(3); window.scrollTo({ top: 0, behavior: "smooth" }); }
    else if (state?.full) { setStep(2); setFullDate(date); if (b) loadDays(b.people); }
    else if (state?.closed) { setStep(2); setClosedDate(date); if (b) loadDays(b.people); }
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  // Until the guest picks a day themselves, start on the first day that's open for their group.
  useEffect(() => {
    if (!days || touched) return;
    const first = days.find((d) => d.available);
    if (first && first.date !== date) setDate(first.date);
  }, [days, touched]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (p: PassKey) => {
    setPass(p);
    setPeople(p === "family" ? 4 : people > MAX_PEOPLE ? 1 : people);
    setStep(2);
  };
  const pick = (d: string) => { setTouched(true); setDate(d); };
  const picked = days?.find((d) => d.date === date);
  const closed = !!picked?.closed || closedDate === date;
  const noRoom = (!!picked && !picked.available) || fullDate === date || closed;
  const h = state?.handoff;
  const showHandoff = step === 3 && h && h.pass === pass && h.people === people && h.date === date;

  return (
    <div className="p-book">
      <ol className="p-steps" aria-label="Booking steps">
        <li className={step === 1 ? "on" : "done"}><b>1</b>Choose a pass</li>
        <li className={step === 2 ? "on" : step === 3 ? "done" : ""}><b>2</b>Day &amp; people</li>
        <li className={step === 3 ? "on" : ""}><b>3</b>Pay securely</li>
      </ol>

      {step === 1 && (
        <ul className="p-opts">
          {ORDER.map((k) => (
            <li key={k} className="p-opt">
              <h3>{PASSES[k].name}</h3>
              <p className="p-price">{usd(UNIT[k]).replace("US", "")}<small>USD</small></p>
              <p className="p-price-sub">{PER[k]} · {jmdFmt(booking(k, k === "family" ? 3 : 1)!.jmd)}</p>
              <p>{PASSES[k].blurb}</p>
              <ul className="p-inc">{["Beach entry", ...PASSES[k].includes].map((i) => <li key={i}>{i}</li>)}</ul>
              <button type="button" className="p-btn p-btn-line" onClick={() => choose(k)}>Choose {PASSES[k].name}</button>
            </li>
          ))}
        </ul>
      )}

      {step === 2 && (
        <form action={action} className="p-panel" style={{ maxWidth: 640 }}>
          <input type="hidden" name="pass" value={pass} />
          <input type="hidden" name="people" value={people} />
          <input type="hidden" name="date" value={date} />
          <h2 style={{ marginBottom: ".2em" }}>{PASSES[pass].name}</h2>
          <p className="muted" style={{ margin: 0 }}>{PASSES[pass].price}</p>

          {pass === "family" ? (
            <>
              <label className="p-field" htmlFor="pp">How many in your family group?</label>
              <select id="pp" value={people} onChange={(e) => setPeople(Number(e.target.value))}>
                <option value={3}>3 people</option><option value={4}>4 people</option>
              </select>
              <p className="muted small" style={{ margin: "8px 0 0" }}>One family pass covers 3 or 4 people, with 2 loungers.</p>
            </>
          ) : (
            <>
              <label className="p-field" htmlFor="pp">How many people{pass === "entry" ? " (children included)" : ""}?</label>
              <select id="pp" value={people} onChange={(e) => setPeople(Number(e.target.value))}>
                {range(1, MAX_PEOPLE).map((n) => {
                  const x = booking(pass, n)!;
                  return <option key={n} value={n}>{n} {n === 1 ? "person" : "people"} — {usd(x.total)} ({jmdFmt(x.jmd)})</option>;
                })}
              </select>
              {pass === "entry" && <p className="muted small" style={{ margin: "8px 0 0" }}>Children pay the same as adults, so count everyone.</p>}
            </>
          )}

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
            <h2 id="almost">Almost done</h2>
            <p className="lead" style={{ marginBottom: 20 }}>Your day is available. Finish your booking on the hotel&apos;s secure booking page.</p>
            <dl className="p-sum">
              <dt>Pass</dt><dd>{PASSES[h.pass].name}</dd>
              <dt>People</dt><dd>{h.people}</dd>
              <dt>Date</dt><dd>{longDate(h.date)}</dd>
              <dt>Total</dt><dd>{usd(h.total)} <span className="muted" style={{ fontWeight: 500 }}>({jmdFmt(h.jmd)})</span></dd>
            </dl>

            <h3 style={{ marginTop: 28, fontSize: "1.5rem" }}>What to pick on the booking page</h3>
            <ol className="p-how">
              <li>Tap <b>Continue to secure payment</b>. The booking page opens with {longDate(h.date)} already selected.</li>
              <li>Under <b>Day Pass</b>, choose <span className="p-pick">{h.pkg}</span> and set the quantity to <span className="p-pick">{h.qty}</span>.
                {h.pass === "family" && <> One Family Escape covers your whole group of {h.people}.</>}
                {h.pass !== "family" && h.qty > 1 && <> That&apos;s one for each person.</>}</li>
              <li>Enter your name, email and phone, and pay.</li>
            </ol>
            <p className="muted small" style={{ marginTop: 16 }}>The booking page shows a check-out date of the next day. That&apos;s normal: your pass is for {longDate(h.date)} only.</p>

            <a className="p-btn p-btn-sun p-btn-block p-btn-big" href={h.url} style={{ marginTop: 20 }}>Continue to secure payment</a>
            <div className="p-note">
              <p>Payment is taken securely by Sunny Beach Inn&apos;s booking system (Cloudbeds). {h.pass !== "family" && h.qty > 1
                ? <>After payment you&apos;ll get one QR pass per person by email ({h.qty} emails, each with its own code). Everyone shows their own pass at the entrance.</>
                : <>Your QR pass is emailed to you after payment.</>}</p>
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
