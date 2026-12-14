"use client";
import { useActionState } from "react";
import { leaveByCode } from "@/lib/actions";

export default function LeaveForm() {
  const [s, act, pending] = useActionState(leaveByCode, {});
  if (s.ok) return <p className="p-ok" role="status" style={{ marginBottom: 0 }}>{s.msg}</p>;
  return (
    <form action={act} style={{ display: "grid", gap: 14, textAlign: "left" }}>
      <label className="p-field" htmlFor="code" style={{ margin: 0 }}>Your entry code</label>
      <input id="code" type="text" name="code" placeholder="e.g. ABC234" autoCapitalize="characters" autoComplete="off" required style={{ textTransform: "uppercase", fontSize: "1.3rem", textAlign: "center", letterSpacing: ".15em" }} />
      <label className="p-field" htmlFor="n" style={{ margin: 0 }}>How many people on this pass are leaving?</label>
      <select id="n" name="n" defaultValue="1">{Array.from({ length: 4 }, (_, i) => i + 1).map((n) => <option key={n}>{n}</option>)}</select>
      <button className="p-btn p-btn-sun p-btn-block" disabled={pending}>{pending ? "Checking out…" : "Check out"}</button>
      {s.msg && <p className="p-err" role="alert" style={{ margin: 0 }}>{s.msg}</p>}
    </form>
  );
}
