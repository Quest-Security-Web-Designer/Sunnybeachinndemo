"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { api, ApiError } from "@/lib/client";

export type AlertRow = { id: string; at: string; time: string; ref: string; name: string; headcount: number; extra: number; tablets: string[] };

/** Red strip on the board: offline double admits found when gate tablets synced. Stays until an admin acknowledges it. */
export function DoubleAdmitAlerts({ alerts, canAck }: { alerts: AlertRow[]; canAck: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  if (!alerts.length) return null;

  async function ack(id: string) {
    setBusy(id);
    setErr(null);
    try {
      await api("/api/admin/alerts/ack", { id });
      startTransition(() => router.refresh());
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not acknowledge. Check the connection.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section role="alert" className="poster-card halftone-light bg-chili text-white" data-testid="double-admit-alerts">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-[3px] border-ink px-5 py-3">
        <h2 className="font-display text-4xl leading-none">Offline double admit{alerts.length === 1 ? "" : "s"}</h2>
        <Link href="/admin/activity?action=offline_double_admit" className="text-sm font-extrabold uppercase underline">
          Activity log →
        </Link>
      </div>
      <ul className="divide-y-[3px] divide-ink/40">
        {alerts.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <p className="min-w-0 text-lg font-bold">
              <span className="font-display text-3xl">
                Offline double admit: <span className="font-mono">{a.ref}</span> · {a.extra} extra {a.extra === 1 ? "person" : "people"}
              </span>
              <span className="block text-sm font-bold opacity-90">
                {a.name} · {a.headcount}-person pass · {a.time} · tablets {a.tablets.join(" + ")}
              </span>
            </p>
            {canAck && (
              <button type="button" disabled={busy === a.id || pending} onClick={() => void ack(a.id)} className="poster-btn min-h-12 bg-white px-4 text-ink">
                {busy === a.id ? "Saving…" : "Acknowledge"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {err && <p className="px-5 pb-3 font-bold">{err}</p>}
    </section>
  );
}
