"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { AccountSummary, ResolveOutcome } from "@/lib/scan";
import { api, ApiError } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES } from "@/lib/passes";
import { formatJmDate, formatJmTime, jmDateString } from "@/lib/time";
import { parseScanShape } from "@/lib/tokens-shared";
import { Scanner } from "@/components/staff/Scanner";
import {
  effectiveAdmits,
  getKnown,
  getMarks,
  getQueue,
  getSimOffline,
  getStoredManifest,
  loadManifest,
  noteAccount,
  noteBand,
  offlineLookup,
  setMarks,
  setQueue,
  setSimOffline,
  storeManifest,
  type LoadedManifest,
  type LocalKnown,
  type LocalMark,
  type ManifestEntry,
  type OfflineLookup,
  type QueuedCheckIn,
  type StoredManifest,
} from "@/components/staff/gate-offline";

type Outcome = ResolveOutcome & { today: string };
type View =
  | { src: "online"; outcome: Outcome; justCheckedIn?: boolean; justAdmitted?: number; notice?: string }
  | { src: "offline"; lookup: OfflineLookup; justQueued?: boolean }
  | { src: "error"; message: string };

type Stats = { date: string; checkedIn: number; booked: number; capacity: number; at?: string };
const K_STATS = "sbi_gate_stats_v1";
type SyncResult = {
  clientEventId: string;
  accountId: string;
  result: "ok" | "already_checked_in" | "wrong_date" | "not_confirmed" | "duplicate_event" | "not_found" | "other_staff" | "bad_count" | "too_many" | "error";
  name?: string;
  ref?: string;
  admittedTotal?: number;
  headcount?: number;
  extra?: number;
  message: string;
};
type Conflict = { ref: string; name: string; extra: number; headcount?: number };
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

export function GateApp({ staffName, staffId, manifestKey, demoMode = false }: { staffName: string; staffId: string; manifestKey: string; demoMode?: boolean }) {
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
  const [known, setKnownState] = useState<LocalKnown>({ date: "", accounts: {}, bands: {} });
  /** Offline double admits reported by the last syncs: a full-width STOP banner until staff acknowledge it. */
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [syncRuns, setSyncRuns] = useState<SyncRun[]>([]);
  const [syncing, setSyncing] = useState(false);
  const syncLock = useRef(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [view, setView] = useState<View | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  // Portrait tablets: the result sits below the scanner, so bring it into view after each scan.
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"lookup" | "link">("lookup");
  const [bandLabel, setBandLabel] = useState("");
  const [linkMsg, setLinkMsg] = useState<{ ok: boolean; text: string; title?: string } | null>(null);
  // Link results (✓ BAND LINKED / errors) show in the banner slot too, so bring that into view as well.
  useEffect(() => {
    if ((!view && !linkMsg) || !resultRef.current) return;
    const el = resultRef.current;
    // Wait a frame so the new result has laid out.
    const raf = window.requestAnimationFrame(() => {
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      // When there is an admit button, the whole button must be on screen (portrait tablets: it sat at the fold).
      const btn = el.querySelector<HTMLElement>("[data-testid=admit-btn]");
      if (btn) {
        const b = btn.getBoundingClientRect();
        if (b.bottom > vh - 8 || b.top < 0) {
          // Bring the button's bottom just above the fold, but don't scroll the result's top further than needed.
          const delta = b.bottom - vh + 16;
          window.scrollTo({ top: Math.max(0, window.scrollY + (b.top < 0 ? b.top - 16 : delta)), behavior: "smooth" });
        }
        return;
      }
      if (r.top > vh * 0.6 || r.top < 0) el.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [view, linkMsg]);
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
        events: batch.map(({ clientEventId, accountId, at, count, manifestIssuedAt, manifestStamp }) => ({ clientEventId, accountId, at, staffId, count, manifestIssuedAt, manifestStamp })),
      });
      setNetDown(false);
      // Keep only events that hit a transient server error (they retry); everything else is settled.
      const retry = new Set(r.results.filter((x) => x.result === "error" || x.result === "other_staff").map((x) => x.clientEventId));
      const remaining = getQueue().filter((e) => !batch.some((b) => b.clientEventId === e.clientEventId) || retry.has(e.clientEventId));
      saveQueue(remaining);
      // Server truth for each synced guest; this tablet's marks keep only what is still waiting to sync.
      let k = getKnown();
      for (const x of r.results) if (typeof x.admittedTotal === "number") k = noteAccount(x.accountId, x.admittedTotal, null);
      setKnownState(k);
      const m = getMarks();
      for (const x of r.results) {
        if (!m[x.accountId] || retry.has(x.clientEventId)) continue;
        const left = remaining.filter((e) => e.accountId === x.accountId);
        m[x.accountId] = { ...m[x.accountId], queued: left.length > 0, count: left.reduce((n, e) => n + (e.count ?? 0), 0) };
      }
      saveMarks(m);
      const doubles = r.results.filter((x) => (x.extra ?? 0) > 0);
      if (doubles.length) {
        setConflicts((cur) => [
          ...cur,
          ...doubles.map((x) => ({ ref: x.ref ?? "?", name: x.name ?? batch.find((b) => b.clientEventId === x.clientEventId)?.name ?? "Guest", extra: x.extra ?? 0, headcount: x.headcount })),
        ]);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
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
    // "Simulate offline" is a demo-only tool: outside DEMO_MODE a stale stored flag is cleared and ignored.
    if (demoMode) setSim(getSimOffline());
    else if (getSimOffline()) setSimOffline(false);
    showQueue(getQueue());
    setMarksState(getMarks());
    setKnownState(getKnown());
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
  }, [manifestKey, demoMode]);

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

  // ---------------------------------------------------------------- what we learned online (survives a drop)
  const refreshTimer = useRef<number | null>(null);
  /** Re-fetch the signed offline list shortly after a check-in or wristband link (debounced). */
  const refreshManifestSoon = useCallback(() => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = null;
      if (!offlineRef.current) void refreshManifest();
    }, 3000);
  }, [refreshManifest]);
  useEffect(() => () => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
  }, []);
  const rememberAccount = useCallback((a: AccountSummary | undefined | null) => {
    if (!a || a.status !== "checked_in" || a.visitDate !== jmDateString()) return;
    setKnownState(noteAccount(a.accountId, a.admittedCount, a.checkedInAt));
  }, []);

  // ---------------------------------------------------------------- scanning
  const lookupOffline = useCallback(async (raw: string) => {
    const lookup = await offlineLookup(raw, manifestRef.current, getKnown());
    setKnownState(getKnown());
    setMarksState(getMarks());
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
        rememberAccount(outcome.account);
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
    [lookupOffline, syncQueue, rememberAccount],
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
        rememberAccount(r.account);
        setKnownState(await noteBand(raw, r.account.accountId));
        refreshManifestSoon();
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
    [bandLabel, currentAccount, handleLookup, rememberAccount, refreshManifestSoon],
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
  /** Queue an offline admit of `count` people. Refuses more than this tablet thinks are left on the pass. */
  const queueOffline = useCallback(
    (entry: ManifestEntry, count: number, clientEventId: string = crypto.randomUUID()) => {
      const m = getMarks();
      const { remaining } = effectiveAdmits(entry, getKnown(), m[entry.accountId]);
      if (count < 1 || count > remaining) return false; // never queue more than are left on this tablet's view
      const at = new Date().toISOString();
      const m0 = manifestRef.current;
      const list = m0?.issuedStamp ? { manifestIssuedAt: m0.manifest.issuedAt, manifestStamp: m0.issuedStamp } : {};
      saveQueue([...getQueue(), { clientEventId, staffId, accountId: entry.accountId, at, name: entry.name, ref: entry.ref, count, ...list }]);
      const prev = m[entry.accountId];
      const prevQueued = prev?.queued ? (prev.count ?? entry.headcount) : 0;
      saveMarks({ ...m, [entry.accountId]: { at, date: jmDateString(), queued: true, count: prevQueued + count } });
      return true;
    },
    [saveMarks, saveQueue, staffId],
  );

  function entryFor(acct: AccountSummary): ManifestEntry {
    return {
      k: "",
      t: acct.via === "wristband" ? "wb" : "qr",
      accountId: acct.accountId,
      ref: acct.bookingRef,
      name: acct.name,
      pass: PASS_NAMES[acct.passType],
      passType: acct.passType,
      headcount: acct.headcount,
      adults: acct.adults,
      children: acct.children,
      status: acct.status === "checked_in" ? "checked_in" : "pending",
      admitted: acct.admittedCount,
    };
  }

  async function checkInOnline(acct: AccountSummary, count: number) {
    setBusy(true);
    // The same event id goes into the offline queue if the response is lost: if the online check-in did land, the sync
    // recognises it as already recorded instead of reporting a double admit.
    const clientEventId = crypto.randomUUID();
    try {
      const r = await api<{ ok: true; account: AccountSummary; admitted: number }>("/api/gate/checkin", { accountId: acct.accountId, clientEventId, count });
      // Remember it on this tablet straight away: if the connection drops now, the offline view must not re-admit.
      rememberAccount(r.account);
      const m = getMarks();
      saveMarks({ ...m, [acct.accountId]: { at: new Date().toISOString(), date: jmDateString(), queued: !!m[acct.accountId]?.queued, count: m[acct.accountId]?.count ?? 0 } });
      refreshManifestSoon();
      setView({ src: "online", outcome: { ok: true, result: "ok", account: r.account, today: jmDateString() }, justCheckedIn: true, justAdmitted: r.admitted });
      void refreshStats();
    } catch (e) {
      if (isNetworkError(e)) {
        // Connection dropped mid-check-in: fall back to the offline queue (idempotent on sync).
        setNetDown(true);
        const entry = entryFor(acct);
        queueOffline(entry, count, clientEventId);
        setMarksState(getMarks());
        setView({ src: "offline", lookup: { kind: "found", entry }, justQueued: true });
        return;
      }
      const data = e instanceof ApiError ? (e.data as { account?: AccountSummary; message?: string }) : undefined;
      if (data?.account) {
        rememberAccount(data.account);
        setView({ src: "online", outcome: { ok: true, result: "ok", account: data.account, today: jmDateString() }, notice: data.message });
      } else setView({ src: "error", message: e instanceof Error ? e.message : "Check-in failed." });
    } finally {
      setBusy(false);
    }
  }

  function checkInOffline(entry: ManifestEntry, count: number) {
    queueOffline(entry, count);
    setView({ src: "offline", lookup: { kind: "found", entry }, justQueued: true });
  }

  async function deactivate(wristbandId: string) {
    setBusy(true);
    setConfirmDeactivate(null);
    try {
      const r = await api<{ ok: true; account: AccountSummary | null }>("/api/gate/wristbands/deactivate", { wristbandId });
      if (r.account) setView((v) => (v?.src === "online" ? { ...v, outcome: { ...v.outcome, account: r.account! } } : v));
      setLinkMsg({ ok: true, title: "BAND DEACTIVATED", text: "Wristband deactivated. It will no longer work anywhere." });
    } catch (e) {
      if (isNetworkError(e)) setNetDown(true);
      setLinkMsg({ ok: false, title: "NOT DEACTIVATED", text: isNetworkError(e) ? "Deactivating needs a connection." : e instanceof Error ? e.message : "Could not deactivate." });
    } finally {
      setBusy(false);
    }
  }

  // ---------------------------------------------------------------- render
  const today = jmDateString();
  const manifestUsable = manifest && manifest.manifest.date === today;
  const canLink =
    !offline && currentAccount && currentAccount.status === "checked_in" && currentAccount.visitDate === today && view?.src === "online";

  const counters = (
    <>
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
    </>
  );

  return (
    <main className="mx-auto max-w-[1400px] px-3 pb-10 pt-3 sm:px-5">
      {demoMode && sim && (
        <button
          type="button"
          onClick={toggleSim}
          aria-pressed={true}
          className="sticky top-0 z-40 -mx-3 mb-3 block w-[calc(100%+1.5rem)] border-y-[3px] border-ink bg-coral px-3 py-3 text-center font-display text-2xl text-white sm:-mx-5 sm:w-[calc(100%+2.5rem)]"
          data-testid="sim-offline-strip"
        >
          DEMO: SIMULATED OFFLINE – tap to reconnect
        </button>
      )}
      {conflicts.length > 0 && <DoubleAdmitStop conflicts={conflicts} onAck={() => setConflicts([])} />}
      {/* ------------------------------------------------ status bar */}
      <div className="poster-card mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 bg-white px-3 py-2">
        <span
          className={`border-[3px] border-ink px-3 py-1 font-display text-2xl ${offline ? "bg-ink text-sun" : "bg-teal text-white"}`}
          role="status"
          aria-live="polite"
        >
          {offline ? "● OFFLINE" : "● ONLINE"}
        </span>
        {demoMode && !sim && (
          <button type="button" onClick={toggleSim} aria-pressed={false} className="min-h-11 px-1 text-xs font-bold text-ink/70 underline underline-offset-2" data-testid="sim-offline-toggle">
            Demo: simulate offline
          </button>
        )}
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
            tone={mode === "link" ? "ink" : "teal"}
            label={mode === "link" ? "Scan wristband to link" : "Scan guest QR / wristband"}
          />
          {mode === "link" && currentAccount && (
            <div className="poster-card bg-teal p-4 text-white">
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
          {/* ------------------------------------------------ today's counters (wide screens: under the scanner) */}
          <div className="hidden space-y-4 min-[1000px]:block">{counters}</div>
        </div>

        {/* ------------------------------------------------ result column */}
        <div className="scroll-mt-3 space-y-4" ref={resultRef}>
          {!view && (
            <div className="poster-card sunburst-dark flex min-h-72 flex-col items-center justify-center bg-sand p-8 text-center">
              <p className="font-display text-6xl">READY TO SCAN</p>
              <p className="mt-2 max-w-md font-bold">Scan the guest&apos;s booking QR or wristband. Results show here in big letters.</p>
            </div>
          )}

          {view?.src === "error" && <Banner tone="system" title="ERROR" sub={view.message} />}

          {view?.src === "online" && (
            <OnlineResult
              key={`${view.outcome.account?.accountId ?? "x"}-${view.outcome.account?.admittedCount ?? 0}-${view.justCheckedIn ? 1 : 0}`}
              view={view}
              today={today}
              busy={busy}
              queuedMark={view.outcome.account ? marks[view.outcome.account.accountId] : undefined}
              onCheckIn={(a, n) => void checkInOnline(a, n)}
              linkBanner={
                canLink && currentAccount && (mode === "link" || linkMsg) ? <LinkBanner account={currentAccount} msg={linkMsg} linking={mode === "link"} /> : undefined
              }
            />
          )}

          {view?.src === "offline" && (
            <OfflineResult
              key={view.lookup.kind === "found" ? `${view.lookup.entry.accountId}-${marks[view.lookup.entry.accountId]?.count ?? 0}-${view.justQueued ? 1 : 0}` : view.lookup.kind}
              view={view}
              marks={marks}
              known={known}
              manifest={manifest}
              onCheckIn={checkInOffline}
            />
          )}

          {canLink && currentAccount && (
            <WristbandPanel
              account={currentAccount}
              mode={mode}
              busy={busy}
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
          {/* Narrow / portrait screens: counters go below the result so CHECK IN stays near the scanner. */}
          <div className="space-y-4 min-[1000px]:hidden">{counters}</div>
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

/**
 * Gate result tones. Three semantic tones with big icons, so a glance is enough:
 *   go    = teal ✓        (valid, checked in, wristband re-entry, band linked)
 *   check = amber !       (partly admitted, not valid until, band not linked, link problems)
 *   stop  = true red ✕    (DO NOT ADMIT: forged/invalid, cancelled, deactivated, expired, not listed, all admitted)
 * Ink/yellow is kept for system states only (errors, offline list problems, slow down, queued offline).
 * All text/background pairs are >= 4.5:1 (white on teal #007a87 ≈ 5.1, ink on amber-400 ≈ 11.5, white on red-700 ≈ 6.4, sun on ink ≈ 12.7).
 */
const BANNER_TONES = {
  go: "bg-teal text-white",
  check: "bg-amber-400 text-ink",
  stop: "bg-red-700 text-white",
  system: "bg-ink text-sun",
  queued: "bg-sun text-ink",
} as const;
type BannerTone = keyof typeof BANNER_TONES;

const BANNER_ICON: Partial<Record<BannerTone, string>> = { go: "✓", check: "!", stop: "✕" };

function Banner({ tone, title, sub, kicker, testId, icon }: { tone: BannerTone; title: string; sub?: string; kicker?: string; testId?: string; icon?: string | null }) {
  const glyph = icon === undefined ? BANNER_ICON[tone] : icon;
  return (
    <div
      className={`poster-card flex items-start gap-4 ${tone === "stop" ? "px-6 py-6 outline outline-[6px] outline-offset-[-12px] outline-white" : "px-5 py-5"} ${BANNER_TONES[tone]} ${tone === "system" || tone === "stop" ? "halftone-light" : ""} ${tone === "check" ? "relative pt-8" : ""}`}
      role="alert"
      data-testid={testId ?? `gate-banner-${tone}`}
    >
      {tone === "check" && <span aria-hidden="true" className="absolute inset-x-0 top-0 h-3 border-b-[3px] border-ink bg-[repeating-linear-gradient(135deg,#0a0a0a_0_12px,#fbbf24_12px_24px)]" />}
      {glyph && (
        <span
          aria-hidden="true"
          data-testid="gate-banner-icon"
          className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-[5px] font-display text-5xl leading-none sm:h-20 sm:w-20 sm:text-6xl ${tone === "check" ? "border-ink bg-ink text-amber-400" : "border-white bg-white/15"}`}
        >
          {glyph}
        </span>
      )}
      <div className="min-w-0">
        {kicker && <p className="mb-1 font-display text-2xl leading-none tracking-wide sm:text-3xl">{kicker}</p>}
        <p className="font-display text-5xl leading-[0.95] sm:text-6xl">{title}</p>
        {sub && <p className="mt-2 text-lg font-bold">{sub}</p>}
      </div>
    </div>
  );
}

/** Banner-slot status while linking wristbands (replaces ALREADY CHECKED IN, which is only for a fresh lookup scan). */
function LinkBanner({ account, msg, linking }: { account: AccountSummary; msg: { ok: boolean; text: string; title?: string } | null; linking: boolean }) {
  const active = account.wristbands.filter((w) => w.active).length;
  const done = active >= account.headcount;
  const kicker = `LINKING BANDS · ${active}/${account.headcount}${done ? " · ALL LINKED" : ""}`;
  if (msg && !msg.ok) return <Banner tone="check" kicker={kicker} title={msg.title ?? "BAND NOT LINKED"} sub={msg.text} testId="gate-link-banner" />;
  if (msg?.ok)
    return (
      <Banner
        tone="go"
        kicker={kicker}
        title={msg.title ?? "BAND LINKED"}
        sub={msg.title ? msg.text : done ? `All ${account.headcount} wristbands linked to ${account.name}.` : linking ? "Scan the next band." : `${account.headcount - active} still to link.`}
        testId="gate-link-banner"
      />
    );
  return <Banner tone="go" icon={null} kicker={kicker} title="SCAN THE NEXT BAND" sub={`Linking to ${account.name}. Add a label (optional), then scan the band.`} testId="gate-link-banner" />;
}

/** Full-width STOP after a sync found an offline double admit (the pass was used on two tablets). */
function DoubleAdmitStop({ conflicts, onAck }: { conflicts: Conflict[]; onAck: () => void }) {
  const extra = conflicts.reduce((n, c) => n + c.extra, 0);
  return (
    <section role="alert" aria-live="assertive" className="poster-card halftone-light mb-4 bg-chili px-5 py-4 text-white" data-testid="double-admit-stop">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-display text-5xl leading-none sm:text-6xl">STOP · DOUBLE ADMIT</p>
          <p className="mt-2 text-lg font-extrabold">
            While offline, {conflicts.length === 1 ? "this pass was" : "these passes were"} also used on another tablet or online: {extra} extra {extra === 1 ? "person" : "people"} got in. Tell the supervisor now. The office has been alerted.
          </p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {conflicts.map((c, i) => (
              <li key={`${c.ref}-${i}`} className="border-[3px] border-ink bg-white px-3 py-1 font-bold text-ink">
                <span className="font-mono">{c.ref}</span> · {c.name} · <span className="font-display text-xl text-chili">+{c.extra} extra</span>
              </li>
            ))}
          </ul>
        </div>
        <button type="button" onClick={onAck} className="poster-btn min-h-14 shrink-0 bg-white px-4 text-lg text-ink">
          Supervisor told · dismiss
        </button>
      </div>
    </section>
  );
}

/** "How many entering now?" stepper + the admit button. */
function AdmitControl({ max, label, busy, onAdmit, offline }: { max: number; label: (n: number) => string; busy?: boolean; onAdmit: (n: number) => void; offline?: boolean }) {
  const [n, setN] = useState(max);
  const v = Math.min(Math.max(1, n), max);
  return (
    <div className="mt-5 space-y-3" data-testid="admit-control">
      {max > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-[3px] border-ink bg-sand px-3 py-2">
          <span id="admit-count-label" className="text-sm font-extrabold uppercase tracking-widest">
            How many entering now?
          </span>
          <div className="flex items-center gap-2" role="group" aria-labelledby="admit-count-label">
            <button type="button" onClick={() => setN(v - 1)} disabled={v <= 1} className="poster-btn min-h-14 w-14 bg-white px-0 text-4xl text-ink" aria-label="One fewer">
              −
            </button>
            <output className="w-16 text-center font-display text-5xl leading-none" aria-live="polite" data-testid="admit-count">
              {v}
            </output>
            <button type="button" onClick={() => setN(v + 1)} disabled={v >= max} className="poster-btn min-h-14 w-14 bg-white px-0 text-4xl text-ink" aria-label="One more">
              +
            </button>
            <span className="text-sm font-bold">of {max}</span>
          </div>
        </div>
      )}
      <button type="button" disabled={busy} onClick={() => onAdmit(v)} className={`poster-btn min-h-24 w-full bg-sun text-ink ${offline ? "text-5xl" : "text-6xl"}`} data-testid="admit-btn">
        {busy ? "Checking in…" : label(v)}
      </button>
    </div>
  );
}

function headcountText(a: { passType: AccountSummary["passType"]; headcount: number; adults: number; children: number }) {
  if (a.passType === "BEACH" && a.adults + a.children > 0) {
    return `${a.headcount} ${a.headcount === 1 ? "person" : "people"} · ${a.adults} adult${a.adults === 1 ? "" : "s"} (12+) · ${a.children} child${a.children === 1 ? "" : "ren"}`;
  }
  return `${a.headcount} ${a.headcount === 1 ? "person" : "people"}`;
}

const ppl = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

type BannerSpec = { tone: BannerTone; title: string; sub?: string; kicker?: string };

/** Verdict for a pass with `admitted` of `headcount` already in. Shared by the online and offline views. */
function admitVerdict(o: { admitted: number; headcount: number; via: "qr" | "wb"; offline: boolean }): BannerSpec | null {
  const remaining = o.headcount - o.admitted;
  const off = o.offline ? " · OFFLINE" : "";
  if (o.admitted <= 0) return null;
  if (o.via === "wb") return { tone: "go", title: `WRISTBAND OK · RE-ENTRY${off}`, sub: "Band linked to a checked-in pass. Wave through." };
  if (remaining <= 0)
    return { tone: "stop", kicker: `ALREADY CHECKED IN · ALL ${o.headcount} ADMITTED${off}`, title: "DO NOT ADMIT", sub: "Everyone on this pass is already in. Re-entry by wristband only." };
  return { tone: "check", kicker: `ALREADY CHECKED IN${off}`, title: `${o.admitted} OF ${o.headcount} ALREADY IN`, sub: `Admit up to ${remaining} more ${remaining === 1 ? "person" : "people"}. People already in re-enter by wristband.` };
}

function OnlineResult({
  view,
  today,
  busy,
  queuedMark,
  onCheckIn,
  linkBanner,
}: {
  view: Extract<View, { src: "online" }>;
  today: string;
  busy: boolean;
  queuedMark?: LocalMark;
  onCheckIn: (a: AccountSummary, count: number) => void;
  /** While linking wristbands: replaces the scan verdict (no ALREADY CHECKED IN warning per band). */
  linkBanner?: ReactNode;
}) {
  const o = view.outcome;
  const a = o.account;
  let banner: BannerSpec;
  let remaining = 0;
  if (o.ok && a) {
    const queued = queuedMark?.queued ? (queuedMark.count ?? a.headcount) : 0;
    const admitted = Math.min(a.headcount, (a.status === "checked_in" ? a.admittedCount : 0) + queued);
    remaining = a.status === "expired" || a.visitDate !== today ? 0 : a.headcount - admitted;
    const t = a.checkedInAt ? formatJmTime(new Date(a.checkedInAt)) : "";
    if (view.justCheckedIn && a.status === "checked_in") {
      banner = {
        tone: "go",
        title: remaining > 0 ? `CHECKED IN ${admitted} OF ${a.headcount}` : `CHECKED IN ${t ? `AT ${t}` : ""}`,
        sub:
          remaining > 0
            ? `Welcome! ${ppl(remaining)} still to come on this QR. Link wristbands below.`
            : `All ${ppl(a.headcount)} admitted. Welcome to Sunny Beach! Link wristbands below.`,
      };
    } else if (queued > 0 && a.status !== "checked_in" && remaining <= 0) {
      banner = { tone: "queued", title: "QUEUED — WILL SYNC", sub: `Checked in offline on this tablet at ${formatJmTime(new Date(queuedMark!.at))}. Do not check in again.` };
    } else {
      banner = admitVerdict({ admitted, headcount: a.headcount, via: a.via === "wristband" ? "wb" : "qr", offline: false }) ?? {
        tone: "go",
        title: "VALID · READY TO CHECK IN",
        sub: "Confirm the name, then how many are entering now.",
      };
      if (a.via === "wristband") remaining = 0; // admits are on the booking QR
    }
    if (view.notice && !view.justCheckedIn) banner = { ...banner, sub: `${view.notice} ${banner.sub ?? ""}`.trim() };
  } else {
    switch (o.result) {
      case "not_yet_valid":
        banner = { tone: "check", title: `NOT VALID UNTIL ${a ? formatJmDate(a.visitDate, { weekday: "short", day: "numeric", month: "short" }).toUpperCase() : ""}`, sub: o.message };
        break;
      case "expired":
        banner = { tone: "stop", kicker: "EXPIRED", title: "DO NOT ADMIT", sub: o.message };
        break;
      case "cancelled":
        banner = { tone: "stop", kicker: "CANCELLED", title: "DO NOT ADMIT", sub: "This booking was cancelled or never paid." };
        break;
      case "deactivated":
        banner = { tone: "stop", kicker: "WRISTBAND DEACTIVATED", title: "DO NOT ADMIT", sub: "This band was reported lost. Do not accept it." };
        break;
      case "unlinked":
        banner = { tone: "check", title: "BAND NOT LINKED", sub: "Blank wristband. Scan the guest's booking QR first, then link it." };
        break;
      case "rate_limited":
        banner = { tone: "system", title: "SLOW DOWN", sub: o.message };
        break;
      case "bad_signature":
        banner = { tone: "stop", kicker: "INVALID CODE · FORGED OR DAMAGED", title: "DO NOT ADMIT", sub: "Ask for the booking email." };
        break;
      default:
        banner = { tone: "stop", kicker: "INVALID", title: "DO NOT ADMIT", sub: "message" in o ? o.message : "Code not recognised." };
    }
  }
  const canAdmit = o.ok && a && remaining > 0 && !view.justCheckedIn;
  const first = a?.status === "pending";

  return (
    <div className="space-y-4">
      {linkBanner ?? <Banner {...banner} />}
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
            <Fact
              label="Admitted"
              value={a.status === "checked_in" ? `${a.admittedCount} of ${a.headcount}${a.checkedInAt ? ` · since ${formatJmTime(new Date(a.checkedInAt))}` : ""}` : a.status === "pending" ? "Not checked in" : "Expired"}
            />
            <Fact
              label="Credits"
              value={a.passType === "BEACH" && a.balance === 0 ? "Entry only (no credits)" : `${formatJmd(a.balance)}${a.creditsExpired ? " · expired" : ` · until ${formatJmTime(new Date(a.creditsExpireAt))}`}`}
            />
          </dl>
          {canAdmit && <AdmitControl max={remaining} busy={busy} onAdmit={(n) => onCheckIn(a, n)} label={(n) => (first ? (n === a.headcount ? "CHECK IN" : `CHECK IN ${n}`) : `ADMIT ${n} MORE`)} />}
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
  known,
  manifest,
  onCheckIn,
}: {
  view: Extract<View, { src: "offline" }>;
  marks: Record<string, LocalMark>;
  known: LocalKnown;
  manifest: LoadedManifest | null;
  onCheckIn: (e: ManifestEntry, count: number) => void;
}) {
  const l = view.lookup;
  const tag = <p className="mb-2 inline-block border-[3px] border-ink bg-ink px-2 py-0.5 font-display text-lg text-sun">OFFLINE MODE · cached list</p>;
  if (l.kind === "invalid") return <div>{tag}<Banner tone="stop" kicker="INVALID CODE" title="DO NOT ADMIT" sub="Not a Sunny Beach Inn code." /></div>;
  if (l.kind === "no_manifest")
    return <div>{tag}<Banner tone="system" title="NO OFFLINE LIST" sub="This tablet has no cached list for today. Reconnect to the internet, or call the office." /></div>;
  if (l.kind === "stale_manifest")
    return <div>{tag}<Banner tone="system" title="OFFLINE LIST IS OLD" sub={`Cached list is for ${formatJmDate(l.manifestDate)}, not today. Reconnect to refresh it.`} /></div>;
  if (l.kind === "not_listed")
    return (
      <div>
        {tag}
        <Banner tone="stop" kicker="NOT IN TODAY'S LIST" title="DO NOT ADMIT" sub="Not a valid code for today (wrong date, cancelled, deactivated band or forged). Recheck when back online." />
        <p className="mt-3 border-[3px] border-ink bg-sun px-4 py-3 font-bold">If this band was linked in the last few minutes, check the guest&apos;s QR.</p>
      </div>
    );

  const e = l.entry;
  const mark = marks[e.accountId];
  const { admitted, remaining } = effectiveAdmits(e, known, mark);
  let banner: BannerSpec;
  if (view.justQueued && mark?.queued)
    banner = {
      tone: "queued",
      title: "QUEUED — WILL SYNC",
      sub: `Checked in offline at ${formatJmTime(new Date(mark.at))} · ${admitted} of ${e.headcount} in${remaining > 0 ? ` · ${remaining} still to come` : ""}. It syncs automatically when the internet is back.`,
    };
  else
    banner = admitVerdict({ admitted, headcount: e.headcount, via: e.t, offline: true }) ?? {
      tone: "go",
      title: "VALID TODAY · OFFLINE",
      sub: "Confirm the name, then how many are entering now. It will sync later.",
    };
  if (!view.justQueued && mark?.queued && admitted > 0) banner = { ...banner, sub: `${banner.sub ?? ""} This tablet admitted some of them offline at ${formatJmTime(new Date(mark.at))} (waiting to sync).`.trim() };
  const canAdmit = remaining > 0 && e.t === "qr" && !view.justQueued;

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
          <Fact label="Headcount" value={e.passType ? headcountText({ passType: e.passType, headcount: e.headcount, adults: e.adults ?? 0, children: e.children ?? 0 }) : ppl(e.headcount)} big />
          <Fact label="Date" value={manifest ? formatJmDate(manifest.manifest.date, { weekday: "short", day: "numeric", month: "short" }) : "Today"} />
          <Fact label="Admitted" value={admitted > 0 ? `${admitted} of ${e.headcount}` : "Not checked in"} />
          <Fact label="Credits" value="Shown when online" />
        </dl>
        {canAdmit && (
          <AdmitControl max={remaining} offline onAdmit={(n) => onCheckIn(e, n)} label={(n) => (admitted === 0 ? (n === e.headcount ? "CHECK IN (OFFLINE)" : `CHECK IN ${n} (OFFLINE)`) : `ADMIT ${n} MORE (OFFLINE)`)} />
        )}
      </div>
    </div>
  );
}

function WristbandPanel({
  account,
  mode,
  busy,
  confirmId,
  onStartLink,
  onAskDeactivate,
  onDeactivate,
}: {
  account: AccountSummary;
  mode: "lookup" | "link";
  busy: boolean;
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
        {full ? (
          <p className="border-[3px] border-ink bg-sun px-3 py-2 font-bold">All {account.headcount} wristbands linked. Deactivate a lost band to link a replacement.</p>
        ) : mode === "link" ? (
          <p className="border-[3px] border-ink bg-turquoise px-3 py-2 font-display text-2xl text-ink">Scanner is in LINK mode — scan the next band</p>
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
  bad_count: "bg-ink text-sun",
  too_many: "bg-ink text-sun",
  error: "bg-ink text-sun",
};
const SYNC_LABEL: Record<SyncResult["result"], string> = {
  ok: "Synced",
  duplicate_event: "Already synced",
  already_checked_in: "Double admit",
  wrong_date: "Wrong date",
  not_confirmed: "Not confirmed",
  not_found: "Not found",
  other_staff: "Kept",
  bad_count: "Invalid",
  too_many: "Invalid",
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
