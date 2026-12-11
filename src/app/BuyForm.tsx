"use client";
import { useActionState, useState } from "react";
import { createOrder } from "@/lib/actions";
import { PASSES, quote, jmd, type PassKey } from "@/lib/passes";

export default function BuyForm({ today }: { today: string }) {
  const [state, action, pending] = useActionState(createOrder, {} as { error?: string });
  const [pass, setPass] = useState<PassKey>("day");
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [extraChairs, setExtra] = useState(0);
  const q = quote({ pass, adults, children, extraChairs });
  const pick = (p: PassKey) => {
    setPass(p);
    if (p === "family") { setAdults(2); setChildren(1); } else { setAdults(1); setChildren(0); }
  };
  const num = (v: string) => Math.max(0, Math.min(20, Number(v) || 0));

  return (
    <form action={action}>
      <h2>1 · Choose your pass</h2>
      <div className="grid">
        {(Object.keys(PASSES) as PassKey[]).map((k) => (
          <label key={k} className="card pass">
            <input type="radio" name="pass" value={k} checked={pass === k} onChange={() => pick(k)} />
            <h3>{PASSES[k].name}</h3>
            <div className="price">{PASSES[k].price}</div>
            <p className="muted" style={{ margin: ".4rem 0" }}>{PASSES[k].blurb}</p>
            {PASSES[k].includes.length ? (
              <ul className="inc">{PASSES[k].includes.map((i) => <li key={i}>{i}</li>)}</ul>
            ) : (
              <div className="none">Entry only — QR has no inclusions</div>
            )}
          </label>
        ))}
      </div>

      <div className="card">
        <h2>2 · Who's coming?</h2>
        <div className="row">
          <div>
            <label className="f" htmlFor="date">Date</label>
            <input id="date" type="date" name="date" min={today} defaultValue={today} required />
          </div>
          <div>
            <label className="f" htmlFor="adults">{pass === "day" ? "People" : "Adults"}</label>
            <input id="adults" type="number" name="adults" min={pass === "day" ? 1 : 1} max={pass === "family" ? 4 : 20} value={adults} onChange={(e) => setAdults(num(e.target.value))} />
          </div>
          {pass !== "day" && (
            <div>
              <label className="f" htmlFor="children">Children</label>
              <input id="children" type="number" name="children" min={0} max={pass === "family" ? 3 : 20} value={children} onChange={(e) => setChildren(num(e.target.value))} />
            </div>
          )}
          {pass === "day" && <input type="hidden" name="children" value={0} />}
          <div>
            <label className="f" htmlFor="extra">Extra chairs (J$600 each)</label>
            <input id="extra" type="number" name="extraChairs" min={0} max={10} value={extraChairs} onChange={(e) => setExtra(num(e.target.value))} />
          </div>
        </div>
        {pass === "family" && <p className="muted">Family pass is for 3 or 4 people and comes with 2 chairs.</p>}
        {pass === "entry" && <p className="muted">Adult J$2,500 · Child J$1,500. At least one adult per booking.</p>}

        <div className="row">
          <div><label className="f" htmlFor="name">Full name</label><input id="name" type="text" name="name" required autoComplete="name" /></div>
          <div><label className="f" htmlFor="phone">Phone</label><input id="phone" type="tel" name="phone" required autoComplete="tel" placeholder="876…" /></div>
          <div><label className="f" htmlFor="email">Email</label><input id="email" type="email" name="email" required autoComplete="email" /></div>
        </div>
      </div>

      <div className="card">
        <h2>3 · Total</h2>
        {q ? (
          <>
            {q.lines.map((l) => <div key={l}>{l}</div>)}
            <div className="total" style={{ margin: ".5rem 0" }}>{jmd(q.total)}</div>
          </>
        ) : (
          <div className="err">{pass === "family" ? "The family pass is for 3 or 4 people (at least 1 adult)." : "Add at least one adult."}</div>
        )}
        {state?.error && <div className="err" role="alert">{state.error}</div>}
        <button className="btn sea block" disabled={!q || pending}>{pending ? "Starting Lynk…" : `Pay ${q ? jmd(q.total) : ""} with Lynk`}</button>
        <p className="muted" style={{ fontSize: ".85rem" }}>Food, drinks and anything not listed on your pass are paid for on the day.</p>
      </div>
    </form>
  );
}
