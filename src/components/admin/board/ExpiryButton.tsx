"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { api, ApiError } from "@/lib/client";

type Result = { ok: true; expiredAccounts: number; expiredCredits: number; accountsMarkedExpired: number; ranForToday: boolean };

/** super_admin: run the credit expiry job now. force=true (demo mode only) expires today's credits immediately. */
export function ExpiryButton({ force, label }: { force: boolean; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run() {
    if (force && !window.confirm("Expire ALL of today's unused credits now? Leftover credits are forfeited. This can't be undone.")) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<Result>("/api/admin/expiry", { force });
      setMsg({
        ok: true,
        text:
          r.expiredAccounts > 0
            ? `Expired ${r.expiredCredits.toLocaleString("en-JM")} credits on ${r.expiredAccounts} account${r.expiredAccounts === 1 ? "" : "s"}.`
            : r.ranForToday
              ? "Nothing left to expire — today's credits were already expired."
              : "Nothing to expire yet (before the expiry time).",
      });
      startTransition(() => router.refresh());
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Could not run the expiry." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={run} disabled={busy || pending} className={`poster-btn w-full ${force ? "bg-coral text-white" : "bg-sun text-ink"}`}>
        {busy ? "Running…" : label}
      </button>
      <p aria-live="polite" className={`min-h-5 text-sm font-bold ${msg?.ok === false ? "text-chili" : "text-ink"}`}>
        {msg?.text}
      </p>
    </div>
  );
}
