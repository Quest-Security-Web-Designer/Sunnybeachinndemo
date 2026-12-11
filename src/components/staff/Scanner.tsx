"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

type Html5QrcodeLike = {
  start: (
    camera: { facingMode: string } | string,
    config: { fps: number; qrbox?: { width: number; height: number } | ((w: number, h: number) => { width: number; height: number }); aspectRatio?: number },
    onSuccess: (text: string) => void,
    onError?: (msg: string) => void,
  ) => Promise<unknown>;
  stop: () => Promise<void>;
  clear: () => void;
  isScanning?: boolean;
};

export type ScannerProps = {
  /** Called with the raw scanned/typed text (already trimmed, de-duplicated). */
  onScan: (raw: string) => void;
  /** Ignore all input while true (e.g. while a request is in flight). */
  paused?: boolean;
  /** Headline above the scanner, e.g. "Scan guest QR" or "Scan wristband to link". */
  label?: string;
  /** Visual accent for the frame. */
  tone?: "teal" | "coral" | "ink" | "saffron" | "magenta";
  /** Ignore the same code read again within this window (ms). */
  dedupeMs?: number;
  /** Listen for USB/Bluetooth "keyboard wedge" scanners anywhere on the page (default true). */
  keyboardWedge?: boolean;
  /**
   * Start the camera on mount. `true` always; `"remember"` only if the camera was left on the last
   * time a scanner with the same `rememberKey` was used on this device (stored in localStorage).
   */
  autoStart?: boolean | "remember";
  /** Per-device memory slot for the camera on/off choice (e.g. "pos-credits"). Used with autoStart="remember". */
  rememberKey?: string;
  className?: string;
};

const CAM_PREF_PREFIX = "sbi.scanner.camera.";

function readCamPref(key: string | undefined): boolean {
  if (!key || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(CAM_PREF_PREFIX + key) === "on";
  } catch {
    return false;
  }
}

function writeCamPref(key: string | undefined, on: boolean) {
  if (!key || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CAM_PREF_PREFIX + key, on ? "on" : "off");
  } catch {
    /* private mode / quota: not remembered */
  }
}

const TONES: Record<NonNullable<ScannerProps["tone"]>, string> = {
  teal: "bg-teal text-white",
  coral: "bg-coral text-white",
  ink: "bg-ink text-sun",
  saffron: "bg-saffron text-night",
  magenta: "bg-magenta text-white",
};

/**
 * Reusable code input for staff tablets:
 *  1. Camera QR/barcode scanning (html5-qrcode, rear camera preferred, start/stop toggle).
 *  2. An always-visible "Type or paste code" box.
 *  3. USB/Bluetooth scanners that type the code quickly and press Enter.
 * The same code read again within `dedupeMs` is ignored (cameras fire many times per second).
 */
export function Scanner({ onScan, paused = false, label = "Scan code", tone = "teal", dedupeMs = 2500, keyboardWedge = true, autoStart = false, rememberKey, className = "" }: ScannerProps) {
  const rid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const regionId = `scanner-${rid}`;
  const scannerRef = useRef<Html5QrcodeLike | null>(null);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const onScanRef = useRef(onScan);
  const pausedRef = useRef(paused);
  const [camOn, setCamOn] = useState(false);
  const [starting, setStarting] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [flash, setFlash] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusInput = useCallback(() => {
    // Camera off: put the cursor in the code box so a typed/pasted code or a handheld scanner goes straight in.
    window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 0);
  }, []);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  const emit = useCallback(
    (raw: string, force = false) => {
      const code = raw.trim();
      if (!code || pausedRef.current) return false;
      const now = Date.now();
      if (!force && last.current.code === code && now - last.current.at < dedupeMs) return false;
      last.current = { code, at: now };
      setFlash(true);
      window.setTimeout(() => setFlash(false), 250);
      if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(40);
      onScanRef.current(code);
      return true;
    },
    [dedupeMs],
  );

  const stopCamera = useCallback(async () => {
    const s = scannerRef.current;
    scannerRef.current = null;
    if (s) {
      try {
        await s.stop();
      } catch {
        /* already stopped */
      }
      try {
        s.clear();
      } catch {
        /* ignore */
      }
    }
    setCamOn(false);
  }, []);

  const startCamera = useCallback(async () => {
    setCamError(null);
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setCamError("The camera needs a secure (https) connection. Use the code box below or a handheld scanner.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError("This browser can't use the camera. Use the code box below or a handheld scanner.");
      return;
    }
    setStarting(true);
    try {
      const mod = await import("html5-qrcode");
      const s = new mod.Html5Qrcode(regionId, { verbose: false }) as unknown as Html5QrcodeLike;
      scannerRef.current = s;
      const config = {
        fps: 10,
        qrbox: (w: number, h: number) => {
          const size = Math.max(160, Math.floor(Math.min(w, h) * 0.75));
          return { width: size, height: size };
        },
      };
      const onOk = (text: string) => emit(text);
      try {
        await s.start({ facingMode: "environment" }, config, onOk, () => {});
      } catch (e) {
        // Some tablets reject facingMode constraints: fall back to the first camera.
        if (isPermissionError(e)) throw e;
        const cams = await mod.Html5Qrcode.getCameras();
        if (!cams.length) throw new Error("NotFoundError: no camera");
        const rear = cams.find((c) => /back|rear|environment/i.test(c.label)) ?? cams[cams.length - 1];
        await s.start(rear.id, config, onOk, () => {});
      }
      setCamOn(true);
    } catch (e) {
      scannerRef.current = null;
      setCamOn(false);
      setCamError(cameraErrorMessage(e));
      focusInput();
    } finally {
      setStarting(false);
    }
  }, [emit, regionId, focusInput]);

  // On mount: start the camera if asked to (or if this device last left it on), otherwise focus the code box.
  useEffect(() => {
    const shouldStart = autoStart === true || (autoStart === "remember" && readCamPref(rememberKey));
    if (shouldStart) void startCamera();
    else if (autoStart !== false) focusInput(); // opted-in scanners (POS credits) only: the gate keeps focus where staff left it
    // Mount-only: the remembered choice is read once per scan step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleCamera() {
    if (camOn) {
      writeCamPref(rememberKey, false);
      void stopCamera().then(focusInput);
    } else {
      void startCamera().then(() => {
        if (scannerRef.current) writeCamPref(rememberKey, true);
      });
    }
  }

  // Always release the camera on unmount.
  useEffect(() => {
    return () => {
      const s = scannerRef.current;
      scannerRef.current = null;
      if (s) s.stop().then(() => s.clear()).catch(() => {});
    };
  }, []);

  // Keyboard-wedge scanners: fast keystrokes ending in Enter, typed while no text field has focus.
  useEffect(() => {
    if (!keyboardWedge) return;
    let buf = "";
    let lastKey = 0;
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = Date.now();
      if (now - lastKey > 80) buf = ""; // humans type slower than scanners
      lastKey = now;
      if (e.key === "Enter") {
        if (buf.length >= 8) {
          e.preventDefault();
          emit(buf, true);
        }
        buf = "";
        return;
      }
      if (e.key.length === 1) buf += e.key;
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [emit, keyboardWedge]);

  function submitManual(e: React.FormEvent) {
    e.preventDefault();
    if (emit(manual, true)) setManual("");
  }

  return (
    <section className={`poster-card bg-white ${className}`} aria-label={label}>
      <div className={`flex items-center justify-between gap-3 border-b-[3px] border-ink px-4 py-3 ${TONES[tone]}`}>
        <h2 className="font-display text-2xl sm:text-3xl">{label}</h2>
        <button
          type="button"
          onClick={toggleCamera}
          disabled={starting}
          className={`poster-btn min-h-12 px-4 py-2 text-lg ${camOn ? "bg-ink text-sun" : "bg-sun text-ink"}`}
          aria-pressed={camOn}
        >
          {starting ? "Starting…" : camOn ? "Stop camera" : "Start camera"}
        </button>
      </div>

      <div className={`relative bg-ink transition-[outline] ${flash ? "outline-4 -outline-offset-4 outline-sun" : ""}`}>
        <div id={regionId} className="w-full [&_video]:!w-full [&_video]:object-cover" style={{ minHeight: camOn ? 220 : 0 }} />
        {!camOn && (
          <div className="halftone-light flex min-h-20 flex-col items-center justify-center gap-1 px-4 py-3 text-center text-white">
            <span className="font-display text-2xl leading-none text-sun">{starting ? "Opening camera…" : "Camera off"}</span>
            <span className="text-xs font-bold">Tap “Start camera”, type the code below, or use a handheld scanner.</span>
          </div>
        )}
        {paused && (
          <div className="absolute inset-0 flex items-center justify-center bg-ink/70 font-display text-3xl text-sun" aria-live="polite">
            Working…
          </div>
        )}
      </div>

      {camError && (
        <p role="alert" className="border-t-[3px] border-ink bg-coral px-4 py-3 text-sm font-bold text-white">
          {camError}
        </p>
      )}

      <form onSubmit={submitManual} className="flex gap-2 border-t-[3px] border-ink p-3">
        <label htmlFor={`${regionId}-manual`} className="sr-only">
          Type or paste code
        </label>
        <input
          id={`${regionId}-manual`}
          ref={inputRef}
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder="Type or paste code"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="min-h-14 min-w-0 flex-1 border-[3px] border-ink bg-sand px-3 font-mono text-base font-bold outline-none focus:bg-white"
        />
        <button type="submit" disabled={!manual.trim() || paused} className="poster-btn min-h-14 bg-sun px-5 text-ink">
          Go
        </button>
      </form>
    </section>
  );
}

function isPermissionError(e: unknown): boolean {
  const s = String((e as { name?: string })?.name ?? "") + " " + String(e);
  return /NotAllowed|Permission|denied/i.test(s);
}

function cameraErrorMessage(e: unknown): string {
  const s = String((e as { name?: string })?.name ?? "") + " " + String(e);
  if (/NotAllowed|Permission|denied/i.test(s)) return "Camera permission was blocked. Allow camera access in the browser settings, or type the code below.";
  if (/NotFound|no camera|Requested device not found/i.test(s)) return "No camera found on this device. Type the code below or use a handheld scanner.";
  if (/NotReadable|in use|Could not start/i.test(s)) return "The camera is busy in another app. Close it and try again.";
  return "Couldn't start the camera. Type the code below or use a handheld scanner.";
}
