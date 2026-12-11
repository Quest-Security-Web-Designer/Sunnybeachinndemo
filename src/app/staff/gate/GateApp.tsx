"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AccountSummary, ResolveOutcome } from "@/lib/scan";
import { api, ApiError } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES } from "@/lib/passes";
import { formatJmDate, formatJmTime, jmDateString } from "@/lib/time";
import { parseScanShape } from "@/lib/tokens-shared";
import { Scanner } from "@/components/staff/Scanner";
import {
  getMarks,
  getQueue,
  getSimOffline,
  getStoredManifest,
  loadManifest,
  offlineLookup,
  setMarks,
  setQueue,
  setSimOffline,
  storeManifest,
  type LoadedManifest,
  type LocalMark,
  type ManifestEntry,
  type OfflineLookup,
  type QueuedCheckIn,
  type StoredManifest,
} from "@/components/staff/gate-offline";

type Outcome = ResolveOutcome & { today: string };
type View =
  | { src: "online"; outcome: Outcome; justCheckedIn?: boolean }
  | { src: "offline"; lookup: OfflineLookup; justQueued?: boolean }
  | { src: "error"; message: string };

type Stats = { date: string; checkedIn: number; booked: number; capacity: number; at?: string };
const K_STATS = "sbi_gate_stats_v1";
type SyncResult = {
  clientEventId: string;
  accountId: string;
  result: "ok" | "already_checked_in" | "wrong_date" | "not_confirmed" | "duplicate_event" | "not_found" | "other_staff" | "error";
  name?: string;
  message: string;
};
type SyncRun = { at: string; results: SyncResult[] };

const MANIFEST_EVERY_MS = 2 * 60 * 1000;
const PROBE_EVERY_MS = 15 * 1000;

/** fetch() threw (no response at all) = we are offline, as opposed to the server answering with an error. */
function isNetworkError(e: unknown) {
  return !(e instanceof ApiError);
}

function ago(iso: string | undefined, now: number): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

export function GateApp({ staffName, staffId, manifestKey }: { staffName: string; staffId: string; manifestKey: string }) {
  // Offline check-ins are attributed to the staff member who made them: only that person's queue is shown and synced.
  const own = useCallback((q: QueuedCheckIn[]) => q.filter((e) => e.staffId === staffId), [staffId]);
  const [navOnline, setNavOnline] = useState(true);
  const [sim, setSim] = useState(false);
  const [netDown, setNetDown] = useState(false);
  // Until local storage has been read we don't know if "Simulate offline" is on: treat as offline.
  const [booted, setBooted] = useState(false);
  const offline = !booted || sim || !navOnline || netDown;
  const offlineRef = useRef(offline);
  offlineRef.current = offline;

  const [manifest, setManifest] = useState<LoadedManifest | null>(null);
  const manifestRef = useRef<LoadedManifest | null>(null);
  manifestRef.current = manifest;
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [queue, setQueueState] = useState<QueuedCheckIn[]>([]);
  const [otherQueued, setOtherQueued] = useState(0);
  const [marks, setMarksState] = useState<Record<string, LocalMark>>({});
  const [syncRuns, setSyncRuns] = useState<SyncRun[]>([]);
  const [syncing, setSyncing] = useState(false);
  const syncLock = useRef(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [view, setView] = useState<View | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  // Portrait tablets: the result sits below the scanner, so bring it into view after each scan.
  useEffect(() => {
    if (!view || !resultRef.current) return;
    const r = resultRef.current.getBoundingClientRect();
    if (r.top > window.innerHeight * 0.6 || r.top < 0) resultRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [view]);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"lookup" | "link">("lookup");
  const [bandLabel, setBandLabel] = useState("");
  const [linkMsg, setLinkMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState<string | null>(null);

  // ---------------------------------------------------------------- persistence helpers
  const showQueue = useCallback(
    (q: QueuedCheckIn[]) => {
      const mine = own(q);
      setQueueState(mine);
      setOtherQueued(q.length - mine.length);
    },
    [own],
  );
  const saveQueue = useCallback(
    (q: QueuedCheckIn[]) => {
      setQueue(q);
      showQueue(q);
    },
    [showQueue],
  );
  const saveMarks = useCallback((m: Record<string, LocalMark>) => {
    setMarks(m);
    setMarksState(m);
  }, []);

  // ---------------------------------------------------------------- network calls
  const refreshStats = useCallback(async () => {
    try {
      const st = { ...(await api<Stats>("/api/gate/stats")), at: new Date().toISOString() };
      setStats(st);
      try {
        localStorage.setItem(K_STATS, JSON.stringify(st));
      } catch {
        /* ignore */
      }
      setNetDown(false);
    } catch (e) {
      if (isNetworkError(e)) setNetDown(true);
    }
  }, []);

  const refreshManifest = useCallback(async () => {
    if (getSimOffline()) return;
    let r: Omit<StoredManifest, "fetchedAt">;
    try {
      r = await api<Omit<StoredManifest, "fetchedAt">>("/api/gate/manifest");
      setNetDown(false);
    } catch (e) {
      if (isNetworkError(e)) setNetDown(true);
      else setManifestError(e instanceof Error ? e.message : "Could not load the offline list.");
      return;
    }
    try {
      const stored: StoredManifest = { ...r, fetchedAt: new Date().toISOString() };
      const loaded = await loadManifest(stored, manifestKey);
      storeManifest(stored);
      setManifest(loaded);
      setManifestError(null);
    } catch (e) {
      // Never store or use a manifest that fails verification; keep the last good one.
      setManifestError(e instanceof Error ? e.message : "Offline list failed verification.");
    }
  }, [manifestKey]);

  const syncQueue = useCallback(async () => {
    if (syncLock.current || offlineRef.current) return;
    const q = own(getQueue());
    if (!q.length) return;
    syncLock.current = true;
    setSyncing(true);
    try {
      const batch = q.slice(0, 500);
      const r = await api<{ results: SyncResult[] }>("/api/gate/sync", {
        events: batch.map(({ clientEventId, accountId, at }) => ({ clientEventId, accountId, at, staffId })),
      });
      setNetDown(false);
      // Keep only events that hit a transient server error (they retry); everything else is settled.
      const retry = new Set(r.results.filter((x) => x.result === "error" || x.result === "other_staff").map((x) => x.clientEventId));
      const remaining = getQueue().filter((e) => !batch.some((b) => b.clientEventId === e.clientEventId) || retry.has(e.clientEventId));
      saveQueue(remaining);
      const m = getMarks();
      for (const x of r.results) if (m[x.accountId] && !retry.has(x.clientEventId)) m[x.accountId] = { ...m[x.accountId], queued: false };
      saveMarks(m);
      const named = r.results.map((x) => ({ ...x, name: x.name ?? batch.find((b) => b.clientEventId === x.clientEventId)?.name }));
      setSyncRuns((runs) => [{ at: new Date().toISOString(), results: named }, ...runs].slice(0, 5));
      void refreshManifest();
      void refreshStats();
    } catch (e) {
      if (isNetworkError(e)) setNetDown(true);
      else setSyncRuns((runs) => [{ at: new Date().toISOString(), results: [{ clientEventId: "-", accountId: "-", result: "error" as const, message: e instanceof Error ? e.message : "Sync failed." }] }, ...runs].slice(0, 5));
    } finally {
      syncLock.current = false;
      setSyncing(false);
    }
  }, [own, staffId, refreshManifest, refreshStats, saveMarks, saveQueue]);

  // ---------------------------------------------------------------- boot + timers
  useEffect(() => {
    setNavOnline(navigator.onLine);
    setSim(getSimOffline());
    showQueue(getQueue());
    setMarksState(getMarks());
    try {
      const st = JSON.parse(localStorage.getItem(K_STATS) ?? "null") as Stats | null;
      if (st) setStats((cur) => cur ?? st);
    } catch {
      /* ignore */
    }
    offlineRef.current = getSimOffline() || !navigator.onLine;
    setBooted(true);
    const stored = getStoredManifest();
    if (stored) {
      loadManifest(stored, manifestKey)
        .then((m) => setManifest((cur) => cur ?? m))
        .catch(() => setManifestError("Cached offline list failed its signature check and was ignored."));
    }
    const on = () => setNavOnline(true);
    const off = () => setNavOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const tick = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.clearInterval(tick);
    };
  }, [manifestKey]);

  // Online: refresh manifest + counters now and every 2 minutes; flush the queue.
  useEffect(() => {
    if (offline) return;
    void refreshManifest();
    void refreshStats();
    void syncQueue();
    const t = window.setInterval(() => {
      void refreshManifest();
      void refreshStats();
      void syncQueue();
    }, MANIFEST_EVERY_MS);
    return () => window.clearInterval(t);
  }, [offline, refreshManifest, refreshStats, syncQueue]);

  // Lost the connection (not simulated): probe every 15s so we notice when it's back.
  useEffect(() => {
    if (!netDown || sim || !navOnline) return;
    const t = window.setInterval(() => void refreshStats(), PROBE_EVERY_MS);
    return () => window.clearInterval(t);
  }, [netDown, sim, navOnline, refreshStats]);

  function toggleSim() {
    const v = !sim;
    setSimOffline(v);
    setSim(v);
    if (!v) setNetDown(false);
  }

  // ---------------------------------------------------------------- scanning
  const lookupOffline = useCallback(async (raw: string) => {
    const lookup = await offlineLookup(raw, manifestRef.current);
    setView({ src: "offline", lookup });
  }, []);

  const handleLookup = useCallback(
    async (raw: string) => {
      setLinkMsg(null);
      setConfirmDeactivate(null);
      if (offlineRef.current) return lookupOffline(raw);
      if (own(getQueue()).length) await syncQueue();
      try {
        const outcome = await api<Outcome>("/api/gate/lookup", { code: raw });
        setView({ src: "online", outcome });
      } catch (e) {
        if (isNetworkError(e)) {
          setNetDown(true);
          return lookupOffline(raw);
        }
        if (e instanceof ApiError && e.data && typeof e.data === "object" && "result" in e.data) {
          setView({ src: "online", outcome: e.data as Outcome });
        } else setView({ src: "error", message: e instanceof Error ? e.message : "Lookup failed." });
      }
    },
    [lookupOffline, syncQueue],
  );

  const currentAccount: AccountSummary | null = view?.src === "online" ? (view.outcome.account ?? null) : null;

  const handleLink = useCallback(
    async (raw: string) => {
      if (!currentAccount) return;
      if (parseScanShape(raw).kind === "qr") {
        // A booking QR was scanned in link mode: treat it as a new guest lookup.
        setMode("lookup");
        return handleLookup(raw);
      }
      if (offlineRef.current) {
        setLinkMsg({ ok: false, text: "Linking wristbands needs a connection. Note the band and link it when back online." });
        return;
      }
      try {
        const r = await api<{ ok: true; account: AccountSummary }>("/api/gate/wristbands/link", {
          accountId: currentAccount.accountId,
          code: raw,
          label: bandLabel.trim() || undefined,
        });
        setView((v) => (v?.src === "online" ? { ...v, outcome: { ...v.outcome, account: r.account } } : v));
        setLinkMsg({ ok: true, text: "Wristband linked." });
        setBandLabel("");
        const active = r.account.wristbands.filter((w) => w.active).length;
        if (active >= r.account.headcount) setMode("lookup");
      } catch (e) {
        if (isNetworkError(e)) {
          setNetDown(true);
          setLinkMsg({ ok: false, text: "Connection lost. Linking wristbands needs a connection." });
          return;
        }
        const data = e instanceof ApiError ? (e.data as { error?: string; account?: AccountSummary }) : undefined;
        const acct = data?.account;
        if (acct) setView((v) => (v?.src === "online" ? { ...v, outcome: { ...v.outcome, account: acct } } : v));
        setLinkMsg({ ok: false, text: data?.error ?? (e instanceof Error ? e.message : "Could not link.") });
      }
    },
    [bandLabel, currentAccount, handleLookup],
  );

  const onScan = useCallback(
    async (raw: string) => {
      setBusy(true);
      try {
        if (mode === "link") await handleLink(raw);
        else await handleLookup(raw);
      } finally {
        setBusy(false);
      }
    },
    [handleLink, handleLookup, mode],
  );

  // ---------------------------------------------------------------- check-in
  const queueOffline = useCallback(
    (accountId: string, name: string, ref: string) => {
      const m = getMarks();
      if (m[accountId]) return false; // this tablet already checked them in: never queue twice
      const at = new Date().toISOString();
      saveQueue([...getQueue(), { clientEventId: crypto.randomUUID(), staffId, accountId, at, name, ref }]);
      saveMarks({ ...m, [accountId]: { at, date: jmDateString(), queued: true } });
      return true;
    },
    [saveMarks, saveQueue, staffId],
  );

  async function checkInOnline(acct: AccountSummary) {
    setBusy(true);
    try {
      const r = await api<{ ok: true; account: AccountSummary }>("/api/gate/checkin", { accountId: acct.accountId, clientEventId: crypto.randomUUID() });
      setView({ src: "online", outcome: { ok: true, result: "ok", account: r.account, today: jmDateString() }, justCheckedIn: true });
      void refreshStats();
    } catch (e) {
      if (isNetworkError(e)) {
        // Connection dropped mid-check-in: fall back to the offline queue (idempotent on sync).
        setNetDown(true);
        queueOffline(acct.accountId, acct.name, acct.bookingRef);
        const entry: ManifestEntry = {
          k: "",
          t: acct.via === "wristband" ? "wb" : "qr",
          accountId: acct.accountId,
          ref: acct.bookingRef,
          name: acct.name,
          pass: PASS_NAMES[acct.passType],
          headcount: acct.headcount,
          status: "pending",
        };
        setView({ src: "offline", lookup: { kind: "found", entry }, justQueued: true });
        return;
      }
      const data = e instanceof ApiError ? (e.data as { account?: AccountSummary; message?: string }) : undefined;
      if (data?.account) setView({ src: "online", outcome: { ok: true, result: "ok", account: data.account, today: jmDateString() } });
      else setView({ src: "error", message: e instanceof Error ? e.message : "Check-in failed." });
    } finally {
      setBusy(false);
    }
  }

  function checkInOffline(entry: ManifestEntry) {
    queueOffline(entry.accountId, entry.name, entry.ref);
    setView({ src: "offline", lookup: { kind: "found", entry }, justQueued: true });
  }

  async function deactivate(wristbandId: string) {
    setBusy(true);
    setConfirmDeactivate(null);
    try {
      const r = await api<{ ok: true; account: AccountSummary | null }>("/api/gate/wristbands/deactivate", { wristbandId });
      if (r.account) setView((v) => (v?.src === "online" ? { ...v, outcome: { ...v.outcome, account: r.account! } } : v));
      setLinkMsg({ ok: true, text: "Wristband deactivated. It will no longer work anywhere." });
    } catch (e) {
      if (isNetworkError(e)) setNetDown(true);
      setLinkMsg({ ok: false, text: isNetworkError(e) ? "Deactivating needs a connection." : e instanceof Error ? e.message : "Could not deactivate." });
    } finally {
      setBusy(false);
    }
  }

  // ---------------------------------------------------------------- render
  const today = jmDateString();
  const manifestUsable = manifest && manifest.manifest.date === today;
  const canLink =
    !offline && currentAccount && currentAccount.status === "checked_in" && currentAccount.visitDate === today && view?.src === "online";

  return (
    <main className="mx-auto max-w-[1400px] px-3 pb-10 pt-3 sm:px-5">
      {/* ------------------------------------------------ status bar */}
      <div className="poster-card mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 bg-white px-3 py-2">
        <span
          className={`border-[3px] border-ink px-3 py-1 font-display text-2xl ${offline ? "bg-ink text-sun" : "bg-teal text-white"}`}
          role="status"
          aria-live="polite"
        >
          {offline ? "● OFFLINE" : "● ONLINE"}
        </span>
        <button
          type="button"
          onClick={toggleSim}
          aria-pressed={sim}
          className={`poster-btn min-h-12 px-3 py-1 text-lg ${sim ? "bg-coral text-white" : "bg-sand text-ink"}`}
        >
          {sim ? "Simulating offline · tap to go online" : "Simulate offline"}
        </button>
        <div className="min-w-0 text-sm font-bold leading-tight">
          <div>
            Offline list:{" "}
            {manifest ? (
              <>
                <span className={manifestUsable ? "" : "text-coral"}>{formatJmDate(manifest.manifest.date, { day: "numeric", month: "short" })}</span> ·{" "}
                {manifest.manifest.entries.length} codes · updated {ago(manifest.fetchedAt, now)}
                {!manifestUsable && " · OLD (not today)"}
              </>
            ) : (
              <span className="text-coral">not loaded</span>
            )}
          </div>
          <div className="text-xs">
            {manifest ? (manifest.sigCheck === "verified" ? "Signature verified ✓" : "Signature check unavailable in this browser") : ""}
            {manifestError && <span className="text-coral"> · {manifestError}</span>}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <span
            className={`border-[3px] border-ink px-3 py-1 font-display text-xl ${queue.length ? "bg-sun" : "bg-sand"}`}
            aria-label={`${queue.length} check-ins waiting to sync`}
          >
            QUEUE {queue.length}
          </span>
          <button
            type="button"
            onClick={() => void syncQueue()}
            disabled={offline || !queue.length || syncing}
            className="poster-btn min-h-12 bg-turquoise px-3 py-1 text-lg text-ink"
          >
            {syncing ? "Syncing…" : "Sync now"}
          </button>
        </div>
      </div>

      <div className="grid gap-5 min-[1000px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* ------------------------------------------------ scanner column */}
        <div className="space-y-4 self-start min-[1000px]:sticky min-[1000px]:top-3">
          <Scanner
            onScan={onScan}
            paused={busy}
            tone={mode === "link" ? "coral" : "teal"}
            label={mode === "link" ? "Scan wristband to link" : "Scan guest QR / wristband"}
          />
          {mode === "link" && currentAccount && (
            <div className="poster-card bg-coral p-4 text-white">
              <p className="font-display text-2xl">Linking to {currentAccount.name}</p>
              <label htmlFor="band-label" className="mt-2 block text-sm font-extrabold uppercase tracking-wider">
                Label for next band (optional)
              </label>
              <input
                id="band-label"
                value={bandLabel}
                onChange={(e) => setBandLabel(e.target.value)}
                maxLength={40}
                placeholder="e.g. Mom, Kid 1"
                className="mt-1 min-h-12 w-full border-[3px] border-ink bg-white px-3 text-lg font-bold text-ink"
              />
              <button type="button" onClick={() => setMode("lookup")} className="poster-btn mt-3 w-full bg-white text-ink">
                Done linking
              </button>
            </div>
          )}
          {/* ------------------------------------------------ today's counters */}
          <div className="grid grid-cols-3 gap-3" aria-label="Today's counters">
            <Counter label="Checked in" value={stats ? stats.checkedIn : "–"} className="bg-teal text-white" />
            <Counter label="Booked" value={stats ? stats.booked : "–"} className="bg-sun" />
            <Counter label="Capacity" value={stats ? stats.capacity : "–"} className="bg-white" />
          </div>
          <p className="text-xs font-bold text-ink/70">
            {stats && stats.date !== today ? "Counters are from an earlier day. " : ""}
            {stats && offline ? `Counters as of ${ago(stats.at, now)} (offline). ` : ""}
            Signed in as {staffName}. Every scan is logged with your name, this tablet and the time.
          </p>
        </div>

        {/* ------------------------------------------------ result column */}
        <div className="scroll-mt-3 space-y-4" ref={resultRef}>
          {!view && (
            <div className="poster-card sunburst-dark flex min-h-72 flex-col items-center justify-center bg-sand p-8 text-center">
              <p className="font-display text-6xl">READY TO SCAN</p>
              <p className="mt-2 max-w-md font-bold">Scan the guest&apos;s booking QR or wristband. Results show here in big letters.</p>
            </div>
          )}

          {view?.src === "error" && <Banner tone="ink" title="ERROR" sub={view.message} />}

          {view?.src === "online" && (
            <OnlineResult
              view={view}
              today={today}
              busy={busy}
              queuedMark={view.outcome.account ? marks[view.outcome.account.accountId] : undefined}
              onCheckIn={(a) => void checkInOnline(a)}
            />
          )}

          {view?.src === "offline" && (
            <OfflineResult view={view} marks={marks} manifest={manifest} onCheckIn={checkInOffline} />
          )}

          {canLink && currentAccount && (
            <WristbandPanel
              account={currentAccount}
              mode={mode}
              busy={busy}
              msg={linkMsg}
              confirmId={confirmDeactivate}
              onStartLink={() => {
                setLinkMsg(null);
                setMode("link");
              }}
              onAskDeactivate={setConfirmDeactivate}
              onDeactivate={(id) => void deactivate(id)}
            />
          )}
          {!canLink && linkMsg && view?.src === "online" && (
            <p role="status" className={`border-[3px] border-ink px-4 py-3 font-bold ${linkMsg.ok ? "bg-turquoise" : "bg-coral text-white"}`}>
              {linkMsg.text}
            </p>
          )}

          {(queue.length > 0 || otherQueued > 0 || syncRuns.length > 0) && <SyncPanel queue={queue} otherQueued={otherQueued} runs={syncRuns} />}
        </div>
      </div>
    </main>
  );
}

// =====================================================================================

function Counter({ label, value, className }: { label: string; value: number | string; className: string }) {
  return (
    <div className={`poster-card px-3 py-2 ${className}`}>
      <p className="text-xs font-extrabold uppercase tracking-widest">{label}</p>
      <p className="font-display text-4xl leading-none">{value}</p>
    </div>
  );
}

const BANNER_TONES = {
  ok: "bg-teal text-white",
  warn: "bg-coral text-white",
  ink: "bg-ink text-sun",
  queued: "bg-sun text-ink",
} as const;

function Banner({ tone, title, sub }: { tone: keyof typeof BANNER_TONES; title: string; sub?: string }) {
  return (
    <div className={`poster-card px-5 py-5 ${BANNER_TONES[tone]} ${tone === "ink" ? "halftone-light" : "sunburst"}`} role="alert">
      <p className="font-display text-5xl leading-[0.95] sm:text-6xl">{title}</p>
      {sub && <p className="mt-2 text-lg font-bold">{sub}</p>}
    </div>
  );
}

function headcountText(a: { passType: AccountSummary["passType"]; headcount: number; adults: number; children: number }) {
  if (a.passType === "BEACH" && a.adults + a.children > 0) {
    return `${a.headcount} ${a.headcount === 1 ? "person" : "people"} · ${a.adults} adult${a.adults === 1 ? "" : "s"} (12+) · ${a.children} child${a.children === 1 ? "" : "ren"}`;
  }
  return `${a.headcount} ${a.headcount === 1 ? "person" : "people"}`;
}

function OnlineResult({
  view,
  today,
  busy,
  queuedMark,
  onCheckIn,
}: {
  view: Extract<View, { src: "online" }>;
  today: string;
  busy: boolean;
  queuedMark?: LocalMark;
  onCheckIn: (a: AccountSummary) => void;
}) {
  const o = view.outcome;
  const a = o.account;
  let banner: { tone: keyof typeof BANNER_TONES; title: string; sub?: string };
  if (o.ok && a) {
    if (a.status === "checked_in") {
      const t = a.checkedInAt ? formatJmTime(new Date(a.checkedInAt)) : "";
      banner = view.justCheckedIn
        ? { tone: "ok", title: `CHECKED IN ${t ? `AT ${t}` : ""}`, sub: "Welcome to Sunny Beach! Link wristbands below if needed." }
        : { tone: "warn", title: `ALREADY CHECKED IN ${t ? `AT ${t}` : ""}`, sub: "Do not check in again. Scan the wristband or check the booking name." };
    } else if (queuedMark?.queued) {
      banner = { tone: "queued", title: "QUEUED — WILL SYNC", sub: `Checked in offline on this tablet at ${formatJmTime(new Date(queuedMark.at))}.` };
    } else {
      banner = { tone: "ok", title: "VALID · READY TO CHECK IN", sub: "Confirm the name and headcount, then tap CHECK IN." };
    }
  } else {
    switch (o.result) {
      case "not_yet_valid":
        banner = { tone: "warn", title: `NOT VALID UNTIL ${a ? formatJmDate(a.visitDate, { weekday: "short", day: "numeric", month: "short" }).toUpperCase() : ""}`, sub: o.message };
        break;
      case "expired":
        banner = { tone: "ink", title: "EXPIRED", sub: o.message };
        break;
      case "cancelled":
        banner = { tone: "ink", title: "CANCELLED", sub: "This booking was cancelled or never paid. Do not admit." };
        break;
      case "deactivated":
        banner = { tone: "ink", title: "WRISTBAND DEACTIVATED", sub: "This band was reported lost. Do not accept it." };
        break;
      case "unlinked":
        banner = { tone: "warn", title: "BAND NOT LINKED", sub: "Blank wristband. Scan the guest's booking QR first, then link it." };
        break;
      case "rate_limited":
        banner = { tone: "warn", title: "SLOW DOWN", sub: o.message };
        break;
      case "bad_signature":
        banner = { tone: "ink", title: "INVALID CODE", sub: "Forged or damaged code. Do not admit. Ask for the booking email." };
        break;
      default:
        banner = { tone: "ink", title: "INVALID", sub: "message" in o ? o.message : "Code not recognised." };
    }
  }
  const canCheckIn = o.ok && a && a.status === "pending" && a.visitDate === today && !queuedMark;

  return (
    <div className="space-y-4">
      <Banner {...banner} />
      {a && (
        <div className="poster-card bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-extrabold uppercase tracking-widest text-teal">
                {a.via === "wristband" ? "Wristband" : "Booking QR"} · Ref {a.bookingRef}
              </p>
              <p className="break-words font-display text-5xl leading-none sm:text-6xl">{a.name}</p>
            </div>
            <span className="border-[3px] border-ink bg-sun px-3 py-1 font-display text-2xl">{PASS_NAMES[a.passType]}</span>
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-3 text-ink">
            <Fact label="Headcount" value={headcountText(a)} big />
            <Fact label="Date" value={formatJmDate(a.visitDate, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} />
            <Fact label="Status" value={a.status === "checked_in" ? `Checked in${a.checkedInAt ? ` ${formatJmTime(new Date(a.checkedInAt))}` : ""}` : a.status === "pending" ? "Not checked in" : "Expired"} />
            <Fact
              label="Credits"
              value={a.passType === "BEACH" && a.balance === 0 ? "Entry only (no credits)" : `${formatJmd(a.balance)}${a.creditsExpired ? " · expired" : ` · until ${formatJmTime(new Date(a.creditsExpireAt))}`}`}
            />
          </dl>
          {canCheckIn && (
            <button type="button" disabled={busy} onClick={() => onCheckIn(a)} className="poster-btn mt-5 min-h-24 w-full bg-sun text-6xl text-ink">
              {busy ? "Checking in…" : "CHECK IN"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Fact({ label, value, big = false }: { label: string; value: string; big?: boolean }) {
  return (
    <div className={`border-[3px] border-ink bg-sand px-3 py-2 ${big ? "col-span-3" : ""}`}>
      <dt className="text-xs font-extrabold uppercase tracking-widest">{label}</dt>
      <dd className={`font-bold ${big ? "font-display text-3xl" : "text-base leading-tight"}`}>{value}</dd>
    </div>
  );
}

function OfflineResult({
  view,
  marks,
  manifest,
  onCheckIn,
}: {
  view: Extract<View, { src: "offline" }>;
  marks: Record<string, LocalMark>;
  manifest: LoadedManifest | null;
  onCheckIn: (e: ManifestEntry) => void;
}) {
  const l = view.lookup;
  const tag = <p className="mb-2 inline-block border-[3px] border-ink bg-ink px-2 py-0.5 font-display text-lg text-sun">OFFLINE MODE · cached list</p>;
  if (l.kind === "invalid") return <div>{tag}<Banner tone="ink" title="INVALID CODE" sub="Not a Sunny Beach Inn code." /></div>;
  if (l.kind === "no_manifest")
    return <div>{tag}<Banner tone="ink" title="NO OFFLINE LIST" sub="This tablet has no cached list for today. Reconnect to the internet, or call the office." /></div>;
  if (l.kind === "stale_manifest")
    return <div>{tag}<Banner tone="ink" title="OFFLINE LIST IS OLD" sub={`Cached list is for ${formatJmDate(l.manifestDate)}, not today. Reconnect to refresh it.`} /></div>;
  if (l.kind === "not_listed")
    return (
      <div>
        {tag}
        <Banner tone="ink" title="NOT IN TODAY'S LIST" sub="Not a valid code for today (wrong date, cancelled, deactivated band or forged). Recheck when back online." />
      </div>
    );

  const e = l.entry;
  const mark = marks[e.accountId];
  let banner: { tone: keyof typeof BANNER_TONES; title: string; sub?: string };
  if (view.justQueued && mark) banner = { tone: "queued", title: "QUEUED — WILL SYNC", sub: `Checked in offline at ${formatJmTime(new Date(mark.at))}. It syncs automatically when the internet is back.` };
  else if (mark) banner = { tone: "warn", title: "ALREADY CHECKED IN (OFFLINE)", sub: `This tablet checked them in at ${formatJmTime(new Date(mark.at))}${mark.queued ? " (waiting to sync)" : ""}.` };
  else if (e.status === "checked_in") banner = { tone: "warn", title: "ALREADY CHECKED IN", sub: "Checked in before the connection dropped. Do not check in again." };
  else banner = { tone: "ok", title: "VALID TODAY · OFFLINE", sub: "Confirm the name and headcount, then tap CHECK IN. It will sync later." };
  const canCheckIn = e.status === "pending" && !mark;

  return (
    <div className="space-y-4">
      <div>
        {tag}
        <Banner {...banner} />
      </div>
      <div className="poster-card bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-extrabold uppercase tracking-widest text-teal">
              {e.t === "wb" ? "Wristband" : "Booking QR"} · Ref {e.ref}
            </p>
            <p className="break-words font-display text-5xl leading-none sm:text-6xl">{e.name}</p>
          </div>
          <span className="border-[3px] border-ink bg-sun px-3 py-1 font-display text-2xl">{e.pass}</span>
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-3">
          <Fact label="Headcount" value={`${e.headcount} ${e.headcount === 1 ? "person" : "people"}`} big />
          <Fact label="Date" value={manifest ? formatJmDate(manifest.manifest.date, { weekday: "short", day: "numeric", month: "short" }) : "Today"} />
          <Fact label="Credits" value="Shown when online" />
        </dl>
        {canCheckIn && (
          <button type="button" onClick={() => onCheckIn(e)} className="poster-btn mt-5 min-h-24 w-full bg-sun text-5xl text-ink">
            CHECK IN (OFFLINE)
          </button>
        )}
      </div>
    </div>
  );
}

function WristbandPanel({
  account,
  mode,
  busy,
  msg,
  confirmId,
  onStartLink,
  onAskDeactivate,
  onDeactivate,
}: {
  account: AccountSummary;
  mode: "lookup" | "link";
  busy: boolean;
  msg: { ok: boolean; text: string } | null;
  confirmId: string | null;
  onStartLink: () => void;
  onAskDeactivate: (id: string | null) => void;
  onDeactivate: (id: string) => void;
}) {
  const active = account.wristbands.filter((w) => w.active).length;
  const full = active >= account.headcount;
  return (
    <section className="poster-card bg-white" aria-label="Wristbands">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-[3px] border-ink bg-turquoise px-4 py-3">
        <h2 className="font-display text-3xl">Wristbands</h2>
        <span className="border-[3px] border-ink bg-white px-3 py-1 font-display text-xl">
          {active} / {account.headcount} linked
        </span>
      </div>
      <div className="space-y-3 p-4">
        <p className="text-sm font-bold">One band per person on the booking. Bands spend from the same balance as the QR.</p>
        {account.wristbands.length > 0 ? (
          <ul className="space-y-2">
            {account.wristbands.map((w) => (
              <li key={w.id} className={`flex flex-wrap items-center justify-between gap-2 border-[3px] border-ink px-3 py-2 ${w.active ? "bg-sand" : "bg-ink/10 line-through decoration-2"}`}>
                <span className="font-bold">
                  <span className="font-display text-2xl">{w.label ?? "Wristband"}</span> <span className="font-mono">…{w.codeTail}</span>
                  {!w.active && <span className="ml-2 border-2 border-ink bg-ink px-2 text-xs font-extrabold uppercase text-sun no-underline">Deactivated</span>}
                </span>
                {w.active &&
                  (confirmId === w.id ? (
                    <span className="flex gap-2">
                      <button type="button" disabled={busy} onClick={() => onDeactivate(w.id)} className="poster-btn min-h-12 bg-ink px-3 py-1 text-lg text-sun">
                        Yes, deactivate
                      </button>
                      <button type="button" onClick={() => onAskDeactivate(null)} className="poster-btn min-h-12 bg-white px-3 py-1 text-lg">
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button type="button" onClick={() => onAskDeactivate(w.id)} className="poster-btn min-h-12 bg-coral px-3 py-1 text-lg text-white">
                      Deactivate (lost)
                    </button>
                  ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="border-[3px] border-dashed border-ink px-3 py-3 font-bold">No wristbands linked yet.</p>
        )}
        {msg && (
          <p role="status" className={`border-[3px] border-ink px-4 py-3 font-bold ${msg.ok ? "bg-turquoise" : "bg-coral text-white"}`}>
            {msg.text}
          </p>
        )}
        {full ? (
          <p className="border-[3px] border-ink bg-sun px-3 py-2 font-bold">All {account.headcount} wristbands linked. Deactivate a lost band to link a replacement.</p>
        ) : mode === "link" ? (
          <p className="border-[3px] border-ink bg-coral px-3 py-2 font-display text-2xl text-white">Scanner is in LINK mode — scan the next band</p>
        ) : (
          <button type="button" onClick={onStartLink} className="poster-btn min-h-16 w-full bg-coral text-3xl text-white">
            Link wristbands ({account.headcount - active} left)
          </button>
        )}
      </div>
    </section>
  );
}

const SYNC_TONE: Record<SyncResult["result"], string> = {
  ok: "bg-teal text-white",
  duplicate_event: "bg-sand",
  already_checked_in: "bg-coral text-white",
  wrong_date: "bg-coral text-white",
  not_confirmed: "bg-ink text-sun",
  not_found: "bg-ink text-sun",
  other_staff: "bg-sand",
  error: "bg-ink text-sun",
};
const SYNC_LABEL: Record<SyncResult["result"], string> = {
  ok: "Synced",
  duplicate_event: "Already synced",
  already_checked_in: "Conflict",
  wrong_date: "Wrong date",
  not_confirmed: "Not confirmed",
  not_found: "Not found",
  other_staff: "Kept",
  error: "Retry",
};

function SyncPanel({ queue, otherQueued, runs }: { queue: QueuedCheckIn[]; otherQueued: number; runs: SyncRun[] }) {
  return (
    <section className="poster-card bg-white" aria-label="Offline sync">
      <div className="border-b-[3px] border-ink bg-sun px-4 py-3">
        <h2 className="font-display text-3xl">Offline check-ins</h2>
      </div>
      <div className="space-y-3 p-4">
        {otherQueued > 0 && (
          <p className="border-2 border-ink bg-sand px-3 py-2 text-sm font-bold">
            {otherQueued} offline check-in{otherQueued === 1 ? " was" : "s were"} made on this tablet by another staff member. They sync when that person signs in here.
          </p>
        )}
        {queue.length > 0 && (
          <div>
            <p className="text-xs font-extrabold uppercase tracking-widest">Waiting to sync ({queue.length})</p>
            <ul className="mt-1 space-y-1">
              {queue.map((q) => (
                <li key={q.clientEventId} className="flex justify-between border-2 border-ink bg-sand px-3 py-1 font-bold">
                  <span>{q.name}</span>
                  <span>{formatJmTime(new Date(q.at))}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {runs.map((run) => (
          <div key={run.at}>
            <p className="text-xs font-extrabold uppercase tracking-widest">Sync at {formatJmTime(new Date(run.at))}</p>
            <ul className="mt-1 space-y-1">
              {run.results.map((r, i) => (
                <li key={`${r.clientEventId}-${i}`} className={`flex flex-wrap items-center justify-between gap-2 border-2 border-ink px-3 py-1 ${SYNC_TONE[r.result]}`}>
                  <span className="font-bold">{r.name ?? "Guest"}</span>
                  <span className="text-sm font-bold">
                    <span className="mr-2 font-display text-lg uppercase">{SYNC_LABEL[r.result]}</span>
                    {r.message}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
