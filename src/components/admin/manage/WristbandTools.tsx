"use client";

import { useState } from "react";
import { ErrorBox, OkBox, useAdminAction } from "./client";

export function GenerateWristbands() {
  const [n, setN] = useState("20");
  const [ok, setOk] = useState<string | null>(null);
  const { run, busy, error } = useAdminAction<{ count: number }>();
  const count = Number(n);
  const valid = Number.isInteger(count) && count >= 1 && count <= 200;
  return (
    <form
      className="poster-card flex flex-col gap-2 bg-white p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setOk(null);
        const r = await run("/api/admin/wristbands/generate", { count });
        if (r) setOk(`Added ${r.count} new codes to the pool.`);
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-xs font-extrabold uppercase tracking-wider">Generate new codes (max 200)</span>
        <input inputMode="numeric" pattern="[0-9]*" value={n} onChange={(e) => setN(e.target.value.replace(/[^\d]/g, "").slice(0, 3))} className="border-[3px] border-ink px-3 py-2 text-lg font-bold" />
      </label>
      <button type="submit" disabled={!valid || busy} className="poster-btn bg-coral py-2 text-lg text-white">
        {busy ? "Generating…" : `Generate ${valid ? count : ""}`}
      </button>
      <ErrorBox error={error} />
      {ok && <OkBox>{ok}</OkBox>}
    </form>
  );
}

export function PrintButton() {
  return (
    <button type="button" className="poster-btn bg-coral text-white" onClick={() => window.print()}>
      Print this sheet
    </button>
  );
}
