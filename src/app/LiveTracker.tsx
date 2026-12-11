"use client";
import { useEffect, useState } from "react";

type Live = { capacity: number; onBeach: number; left: number; arrived: number; booked: number; spotsLeft: number; closed: boolean };
export default function LiveTracker() {
  const [d, setD] = useState<Live | null>(null);
  useEffect(() => {
    let on = true;
    const tick = () => fetch("/api/live", { cache: "no-store" }).then((r) => r.json()).then((j) => on && setD(j)).catch(() => {});
    tick();
    const t = setInterval(tick, 3000);
    return () => { on = false; clearInterval(t); };
  }, []);
  if (!d) return <div className="card live">Loading live count…</div>;
  const pct = Math.min(100, Math.round((d.onBeach / d.capacity) * 100));
  return (
    <div className="card live" aria-live="polite">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: ".5rem" }}>
        <div><span className="dot" /> <b>LIVE</b> · on the beach now</div>
        <div className="stat">{d.onBeach}<small> / {d.capacity}</small></div>
      </div>
      <div className="bar"><span style={{ width: pct + "%", background: pct >= 100 ? "var(--coral)" : pct > 80 ? "var(--amber)" : "var(--green)" }} /></div>
      <div className="muted" style={{ fontSize: ".85rem", display: "flex", gap: "1rem", flexWrap: "wrap" }}>
        <span>Arrived today: <b>{d.arrived}</b></span><span>Left: <b>{d.left}</b></span><span>Booked: <b>{d.booked}</b></span>
        <span>Spots open for booking: <b style={{ color: d.spotsLeft ? "var(--green)" : "var(--coral)" }}>{d.spotsLeft}</b></span>
        {d.closed && <span style={{ color: "var(--coral)" }}><b>Closed for entry/booking (after 4 PM)</b></span>}
      </div>
    </div>
  );
}
