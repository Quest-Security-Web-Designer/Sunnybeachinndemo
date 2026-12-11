"use client";
import { useActionState, useEffect, useState } from "react";
import { createOrder } from "@/lib/actions";
import { PASSES, quote, usd, price, jmdTotal, DAY_PASS, type PassKey } from "@/lib/passes";

type Day = { date: string; available: boolean; closed?: true };
const FULL_MSG = "Sorry, this date is fully booked. Please pick another day.";
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

export default function BuyForm({ today }: { today: string }) {
  const [state, action, pending] = useActionState(createOrder, {} as { error?: string; full?: boolean });
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [pass, setPass] = useState<PassKey>("day");
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [date, setDate] = useState(today);
  const [days, setDays] = useState<Day[] | null>(null);
  const [fullDate, setFullDate] = useState<string | null>(null); // the day that filled up during checkout
  const [touched, setTouched] = useState(false);
  const q = quote({ pass, adults, children });
  const people = q?.people ?? 0;

  // Which days can take this group. The server only says yes/no; patrons never see capacity numbers.
  useEffect(() => {
    if (!people) return;
    let on = true;
    const tick = () => fetch(`/api/availability?people=${people}`, { cache: "no-store" }).then((r) => r.json()).then((j) => on && setDays(j.days)).catch(() => {});
    tick();
    const t = setInterval(tick, 15000);
    return () => { on = false; clearInterval(t); };
  }, [people]);
  useEffect(() => {
    if (state?.full) { setStep(2); setFullDate(date); fetch(`/api/availability?people=${people}`, { cache: "no-store" }).then((r) => r.json()).then((j) => setDays(j.days)).catch(() => {}); }
    else if (state?.error) setStep(3);
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (p: PassKey) => {
    setPass(p);
    if (p === "family") { setAdults(4); setChildren(0); } else { setAdults(1); setChildren(0); }
    setStep(2);
  };
  // Until the guest picks a day themselves, start on the first day that's open for their group.
  useEffect(() => {
    if (!days || touched) return;
    const first = days.find((d) => d.available);
    if (first && first.date !== date) setDate(first.date);
  }, [days, touched]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (d: string) => { setTouched(true); setDate(d); };
  const picked = days?.find((d) => d.date === date);
  const noRoom = (!!picked && !picked.available) || fullDate === date;

  return (
    <form action={action}>
      <div className="wiz-steps">
        <span className={step === 1 ? "on" : ""}>1 · Pick your pass</span>
        <span className={step === 2 ? "on" : ""}>2 · How many</span>
        <span className={step === 3 ? "on" : ""}>3 · Your details</span>
      </div>
      <input type="hidden" name="pass" value={pass} />
      <input type="hidden" name="adults" value={adults} />
      <input type="hidden" name="children" value={children} />
      <input type="hidden" name="date" value={date} />

      {step === 1 && (
        <div className="grid">
          {(Object.keys(PASSES) as PassKey[]).map((k) => (
            <div key={k} className="card" style={{ display: "flex", flexDirection: "column" }}>
              <h3>{PASSES[k].name}</h3>
              <div className="price">{PASSES[k].price}</div>
              <p className="muted" style={{ margin: ".4rem 0" }}>{PASSES[k].blurb}</p>
              <div style={{ flex: 1 }}>
                <b style={{ fontSize: ".85rem" }}>What you get</b>
                {PASSES[k].includes.length ? (
                  <ul className="inc">{["Beach entry", ...PASSES[k].includes].map((i) => <li key={i}>{i}</li>)}</ul>
                ) : (
                  <ul className="inc"><li>Beach entry</li></ul>
                )}
              </div>
              <button type="button" className="btn sea block" style={{ marginTop: ".8rem" }} onClick={() => choose(k)}>Choose {PASSES[k].name}</button>
            </div>
          ))}
        </div>
      )}

      {step === 2 && (
        <div className="card" style={{ maxWidth: 560, margin: "0 auto" }}>
          <h2>{PASSES[pass].name}</h2>
          <div className="muted">{PASSES[pass].price}</div>
          <div className="f" id="date-label">Which day?</div>
          <DatePicker days={days} value={date} onPick={pick} />

          {pass === "entry" && (
            <div className="row">
              <div><label className="f" htmlFor="ad">Adults ({price(1600)})</label>
                <select id="ad" value={adults} onChange={(e) => setAdults(Number(e.target.value))}>{range(1, 10).map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
              <div><label className="f" htmlFor="ch">Children ({price(1000)})</label>
                <select id="ch" value={children} onChange={(e) => setChildren(Number(e.target.value))}>{range(0, 10).map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
            </div>
          )}
          {pass === "day" && (
            <><label className="f" htmlFor="pp">How many Beach Day Passes?</label>
              <select id="pp" value={adults} onChange={(e) => setAdults(Number(e.target.value))}>{range(1, 10).map((n) => <option key={n} value={n}>{n} {n === 1 ? "person" : "people"} — {usd(n * DAY_PASS)} (J${(n * 7500).toLocaleString("en-US")})</option>)}</select></>
          )}
          {pass === "family" && (
            <><label className="f" htmlFor="fp">How many in your group?</label>
              <select id="fp" value={adults} onChange={(e) => setAdults(Number(e.target.value))}><option value={3}>3 people</option><option value={4}>4 people</option></select>
              <p className="muted" style={{ fontSize: ".85rem" }}>Family pass covers 3 or 4 people with 2 beach chairs.</p></>
          )}

          {noRoom && <p className="err" role="alert">{picked?.closed ? "Bookings for today have closed (entry ends at 4 PM). Please pick another day." : FULL_MSG}</p>}
          {q && <div className="total">{usd(q.total)} <small className="muted" style={{ fontSize: "1rem" }}>({jmdTotal(q.lineItems)})</small></div>}
          <div className="big" style={{ marginTop: ".8rem" }}>
            <button type="button" className="btn ghost" onClick={() => setStep(1)}>Back</button>
            <button type="button" className="btn sea" disabled={!q || noRoom} onClick={() => setStep(3)}>Continue</button>
          </div>
        </div>
      )}

      {step === 3 && q && (
        <div className="card" style={{ maxWidth: 560, margin: "0 auto" }}>
          <h2>Almost beach time 🌴</h2>
          <p className="muted" style={{ marginTop: 0 }}>Just a few details so we can send your pass.</p>
          <div className="notice">
            {q.lines.map((l) => <div key={l}>{l}</div>)}
            <div>Date: <b>{date}</b></div>
            <div className="total">{usd(q.total)} <small className="muted" style={{ fontSize: "1rem" }}>({jmdTotal(q.lineItems)})</small></div>
          </div>
          <label className="f" htmlFor="name">Full name</label><input id="name" type="text" name="name" required autoComplete="name" />
          <label className="f" htmlFor="phone">Phone</label><input id="phone" type="tel" name="phone" required autoComplete="tel" placeholder="876…" />
          <label className="f" htmlFor="email">Email</label><input id="email" type="email" name="email" required autoComplete="email" />
          <div className="notice" style={{ marginTop: "1rem" }}>
            <b>How entry works:</b> after paying you&apos;ll get a QR code and a short entry code. Show the QR (or tell us the code) at the entrance. The same code is used to collect anything included in your pass.
            <br />No outside food or drinks. Entry closes at 4 PM and the beach closes at 5 PM.
            <br />Passes are charged in US dollars, are valid only for the date booked, and are non-refundable.
          </div>
          {state?.error && !state.full && <div className="err" role="alert">{state.error}</div>}
          <div className="big">
            <button type="button" className="btn ghost" onClick={() => setStep(2)}>Back</button>
            <button className="btn sea" disabled={pending}>{pending ? "Opening secure payment…" : `Pay ${usd(q.total)} securely`}</button>
          </div>
        </div>
      )}
    </form>
  );
}

const fmtDay = (d: string) => new Date(d + "T12:00:00Z");
/** Next few weeks as buttons. Fully booked (or closed) days are greyed out and can't be picked. */
function DatePicker({ days, value, onPick }: { days: Day[] | null; value: string; onPick: (d: string) => void }) {
  if (!days) return <div className="muted">Loading dates…</div>;
  const lead = fmtDay(days[0].date).getUTCDay();
  return (
    <div className="cal" role="group" aria-labelledby="date-label">
      {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => <div key={i} className="cal-h" aria-hidden>{w}</div>)}
      {Array.from({ length: lead }, (_, i) => <div key={"x" + i} />)}
      {days.map((d) => {
        const dt = fmtDay(d.date);
        const label = dt.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
        return (
          <button key={d.date} type="button" disabled={!d.available}
            className={"cal-d" + (d.date === value ? " on" : "")}
            aria-pressed={d.date === value} aria-label={label + (d.available ? "" : d.closed ? ", closed" : ", fully booked")}
            title={d.available ? label : d.closed ? "Closed" : "Fully booked"}
            onClick={() => onPick(d.date)}>
            {dt.getUTCDate() === 1 || d === days[0] ? <small>{dt.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}</small> : null}
            {dt.getUTCDate()}
          </button>
        );
      })}
    </div>
  );
}
