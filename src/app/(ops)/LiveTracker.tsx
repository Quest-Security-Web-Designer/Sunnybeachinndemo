"use client";
import { useEffect, useState } from "react";

type Live = {
  capacity: number; onBeach: number; left: number; arrived: number; booked: number; spotsLeft: number; closed: boolean;
  phase: "open" | "entry_closed" | "beach_closed"; demoTime: boolean; nowMinutes: number; minsToLastEntry: number; minsToClose: number;
  cloudbeds: { on: boolean; booked: number; units: number; hold: number } | null;
};
const hm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`);
const clock = (m: number) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${m >= 720 ? "PM" : "AM"}`;

export default function LiveTracker({ refreshKey = 0 }: { refreshKey?: number }) {
  const [d, setD] = useState<Live | null>(null);
  useEffect(() => {
    let on = true;
    const tick = () => fetch("/api/live", { cache: "no-store" }).then((r) => r.json()).then((j) => on && setD(j)).catch(() => {});
    tick();
    const t = setInterval(tick, 3000);
    return () => { on = false; clearInterval(t); };
  }, [refreshKey]);
  if (!d) return <div className="card live">Loading live count…</div>;
  const pct = Math.min(100, Math.round((d.onBeach / d.capacity) * 100));
  const banner =
    d.phase === "beach_closed"
      ? { bg: "var(--coral)", text: d.onBeach > 0 ? `BEACH CLOSED (5 PM) — ${d.onBeach} still on the beach. Please clear the beach.` : "BEACH CLOSED (5 PM) — beach is clear." }
      : d.phase === "entry_closed"
      ? { bg: "var(--amber)", text: `ENTRY CLOSED (4 PM) — no new guests. Beach closes in ${hm(d.minsToClose)}.` }
      : d.minsToLastEntry <= 60
      ? { bg: "var(--amber)", text: `Last entry 4 PM — ${hm(d.minsToLastEntry)} left.` }
      : null;
  return (
    <div className="card live" aria-live="polite">
      {banner && <div style={{ background: banner.bg, color: "#fff", fontWeight: 700, padding: ".5rem .75rem", borderRadius: 8, marginBottom: ".6rem" }}>{banner.text}</div>}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: ".5rem" }}>
        <div><span className="dot" /> <b>LIVE</b> · on the beach now{d.demoTime && <span className="muted" style={{ fontSize: ".8rem" }}> · demo clock {clock(d.nowMinutes)}</span>}</div>
        <div className="stat">{d.onBeach}<small> / {d.capacity}</small></div>
      </div>
      <div className="bar"><span style={{ width: pct + "%", background: pct >= 100 ? "var(--coral)" : pct > 80 ? "var(--amber)" : "var(--green)" }} /></div>
      <div className="muted" style={{ fontSize: ".85rem", display: "flex", gap: "1rem", flexWrap: "wrap" }}>
        <span>Arrived today: <b>{d.arrived}</b></span><span>Left: <b>{d.left}</b></span><span>Booked: <b>{d.booked}</b></span>
        <span>Spots open for booking: <b style={{ color: d.spotsLeft && !d.closed ? "var(--green)" : "var(--coral)" }}>{d.closed ? 0 : d.spotsLeft}</b></span>
        {d.cloudbeds && <span>Cloudbeds: <b>{d.cloudbeds.booked}</b> booked{d.cloudbeds.on ? <> · holding <b>{d.cloudbeds.hold}</b> for Cloudbeds</> : " (hold off)"}</span>}
      </div>
    </div>
  );
}
