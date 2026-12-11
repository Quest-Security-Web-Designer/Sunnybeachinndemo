"use client";
import { useActionState } from "react";
import { leaveByCode } from "@/lib/actions";

export default function LeaveForm() {
  const [s, act, pending] = useActionState(leaveByCode, {});
  if (s.ok) return <p role="status" style={{ fontWeight: 700, color: "var(--green)" }}>{s.msg} 🌴</p>;
  return (
    <form action={act} style={{ display: "grid", gap: ".6rem" }}>
      <input name="code" aria-label="Your entry code" placeholder="Entry code e.g. ABC234" autoCapitalize="characters" required style={{ textTransform: "uppercase", fontSize: "1.3rem", textAlign: "center" }} />
      <label>How many of your group are leaving?{" "}
        <select name="n" defaultValue="1">{Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n}>{n}</option>)}</select>
      </label>
      <button className="btn" disabled={pending}>Check out</button>
      {s.msg && <p role="alert" style={{ color: "var(--coral)", fontWeight: 700 }}>{s.msg}</p>}
    </form>
  );
}
