"use client";
import { useState, useTransition } from "react";
import { quickExit, clearBeach } from "@/lib/actions";

/** For guests who walk out without waiting to be scanned: security just counts them. */
export default function ExitControls() {
  const [msg, setMsg] = useState<{ ok: boolean; msg: string } | null>(null);
  const [pending, start] = useTransition();
  const go = (fn: () => Promise<{ ok: boolean; msg: string }>) => start(async () => setMsg(await fn()));
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Count people leaving</h2>
      <p className="muted" style={{ marginTop: 0 }}>No time to scan? Tap how many just walked out. The headcount stays right and spots reopen.</p>
      <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} className="btn sea" disabled={pending} onClick={() => go(() => quickExit(n))}>−{n} left</button>
        ))}
      </div>
      <hr style={{ margin: "1rem 0", border: 0, borderTop: "1px solid #e5e5e5" }} />
      <p className="muted" style={{ margin: "0 0 .5rem" }}>After 5 PM, once the beach is empty:</p>
      <button className="btn" style={{ background: "var(--coral)" }} disabled={pending}
        onClick={() => confirm("Mark everyone still counted as on the beach as LEFT?") && go(() => clearBeach())}>
        Beach cleared — mark everyone left
      </button>
      {msg && <p role="status" style={{ fontWeight: 700, color: msg.ok ? "var(--green)" : "var(--coral)" }}>{msg.msg}</p>}
    </div>
  );
}
