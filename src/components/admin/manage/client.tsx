"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "@/lib/client";

export function errText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return "No connection to the server. Check the Wi-Fi and try again.";
}

/** Run a POST against an admin API, then refresh the server-rendered page. */
export function useAdminAction<T = unknown>() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(path: string, body: unknown, opts: { refresh?: boolean } = {}): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      const r = await api<T>(path, body);
      if (opts.refresh !== false) router.refresh();
      return r;
    } catch (e) {
      setError(errText(e));
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error, setError };
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="border-[3px] border-ink bg-coral px-3 py-2 font-bold text-white">
      {error}
    </p>
  );
}

export function OkBox({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="border-[3px] border-ink bg-turquoise px-3 py-2 font-bold text-ink">
      {children}
    </p>
  );
}

/**
 * A button that opens a confirm dialog (optionally asking for a reason) and POSTs to `path`.
 * The dialog uses the native <dialog> element so focus is trapped and Esc closes it.
 */
export function ConfirmAction({
  path,
  body = {},
  label,
  title,
  message,
  confirmLabel = "Yes, do it",
  reason = false,
  reasonLabel = "Reason (required)",
  className = "poster-btn bg-coral text-white",
  onDone,
}: {
  path: string;
  body?: Record<string, unknown>;
  label: ReactNode;
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  reason?: boolean;
  reasonLabel?: string;
  className?: string;
  onDone?: (r: unknown) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [why, setWhy] = useState("");
  const { run, busy, error, setError } = useAdminAction();
  return (
    <>
      <button type="button" className={className} onClick={() => { setError(null); ref.current?.showModal(); }}>
        {label}
      </button>
      <dialog ref={ref} aria-labelledby={`${id}-t`} className="m-auto w-[min(92vw,30rem)] text-left font-normal normal-case text-ink border-[3px] border-ink bg-sand p-0 shadow-[8px_8px_0_#0a0a0a] backdrop:bg-ink/60">
        <form
          method="dialog"
          className="flex flex-col gap-3 p-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (reason && why.trim().length < 3) {
              setError("Please give a reason (at least 3 characters).");
              return;
            }
            const r = await run(path, reason ? { ...body, reason: why.trim() } : body);
            if (r) {
              ref.current?.close();
              setWhy("");
              onDone?.(r);
            }
          }}
        >
          <h2 id={`${id}-t`} className="font-display text-3xl">
            {title}
          </h2>
          {message && <div className="text-sm font-semibold">{message}</div>}
          {reason && (
            <label className="flex flex-col gap-1">
              <span className="text-xs font-extrabold uppercase tracking-wider">{reasonLabel}</span>
              <textarea value={why} onChange={(e) => setWhy(e.target.value)} rows={3} maxLength={300} required className="border-[3px] border-ink bg-white p-2 font-semibold" />
            </label>
          )}
          <ErrorBox error={error} />
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" className="poster-btn bg-white text-ink" onClick={() => ref.current?.close()}>
              Back
            </button>
            <button type="submit" disabled={busy} className="poster-btn bg-coral text-white">
              {busy ? "Working…" : confirmLabel}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
