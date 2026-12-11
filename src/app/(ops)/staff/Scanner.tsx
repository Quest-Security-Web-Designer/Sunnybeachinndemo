"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { scan, gateMove, redeem, type ScanView } from "@/lib/actions";
import { PASSES } from "@/lib/passes";

const KITCHEN_ITEMS = ["small_plate", "drink"];

export default function Scanner({ station = "staff" }: { station?: "staff" | "kitchen" }) {
  const [code, setCode] = useState("");
  const [view, setView] = useState<ScanView | null>(null);
  const [n, setN] = useState(1);
  const [camera, setCamera] = useState(false);
  const [pending, start] = useTransition();
  const scannerRef = useRef<{ stop: () => Promise<void> } | null>(null);
  const canGate = station === "staff";
  const canServe = true;

  const run = (fn: () => Promise<ScanView>) => start(async () => setView(await fn()));
  const doScan = (raw: string) => { setCode(raw); setN(1); run(() => scan(raw)); };

  useEffect(() => {
    if (!camera) return;
    let stopped = false;
    (async () => {
      const { Html5Qrcode } = await import("html5-qrcode");
      if (stopped) return;
      const s = new Html5Qrcode("reader");
      scannerRef.current = s;
      try {
        await s.start({ facingMode: "environment" }, { fps: 10, qrbox: 240 }, (text) => {
          s.stop().catch(() => {});
          setCamera(false);
          doScan(text);
        }, () => {});
      } catch {
        setCamera(false);
        alert("Camera not available — type or paste the code instead.");
      }
    })();
    return () => { stopped = true; scannerRef.current?.stop().catch(() => {}); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera]);

  const t = view?.ticket;
  return (
    <>
      <div className="card">
        <button className="btn sea block" onClick={() => setCamera((c) => !c)}>{camera ? "Stop camera" : "Scan QR with camera"}</button>
        <div id="reader" style={{ marginTop: camera ? "1rem" : 0 }} />
        <form onSubmit={(e) => { e.preventDefault(); doScan(code); }} style={{ display: "flex", gap: ".5rem", marginTop: ".8rem" }}>
          <input type="text" value={code} autoCapitalize="characters" autoComplete="off" style={{ fontFamily: "ui-monospace,monospace", letterSpacing: ".15em", textTransform: "uppercase" }} onChange={(e) => setCode(e.target.value)} placeholder="…or type the 6-letter code, e.g. K7P2QX" aria-label="Ticket code" />
          <button className="btn" disabled={!code || pending}>Check</button>
        </form>
        <p className="muted" style={{ marginBottom: 0, fontSize: ".85rem" }}>Camera not working? Type the code printed under the guest's QR.</p>
      </div>

      {pending && <p className="muted">Checking…</p>}
      {view && (
        <>
          <div className={`result ${view.tone}`} role="status">{view.message}</div>
          {t && (
            <div className="card">
              <h2>{PASSES[t.pass].name}</h2>
              <div>{t.name} · {t.people} {t.people === 1 ? "person" : "people"}{t.pass !== "day" && t.children ? ` (${t.adults} adult, ${t.children} child)` : ""}</div>
              <div className="muted">Code <b>{t.ref}</b> · Date {t.visit_date} · <span className={`pill ${t.status}`}>{t.status}</span>{t.source === "cloudbeds" && <> · <span className="pill cloudbeds">Cloudbeds</span></>}</div>
              {view.cloudbeds && <div className="muted">Cloudbeds reservation <b>{view.cloudbeds.reservation}</b>{view.cloudbeds.others.length > 0 && <> · other passes on it: <b>{view.cloudbeds.others.join(", ")}</b></>}</div>}
              <div className="muted">Entered {t.admitted_total}/{t.people} · On beach {t.inside} · Left {t.left_total}</div>
              {canGate && <div className="notice">No outside food or drinks allowed — check bags at entry.</div>}

              {canGate && view.ok && (
                <div style={{ marginTop: "1rem" }}>
                  <label className="f" htmlFor="n">How many people?</label>
                  <input id="n" type="number" min={1} max={t.people} value={n} onChange={(e) => setN(Math.max(1, Number(e.target.value) || 1))} />
                  <div className="big" style={{ marginTop: ".6rem" }}>
                    <button className="btn sea" disabled={pending || t.admitted_total >= t.people} onClick={() => run(() => gateMove(t.id, "in", n))}>Check in {n}</button>
                    <button className="btn red" disabled={pending || t.inside < 1} onClick={() => run(() => gateMove(t.id, "out", n))}>Record {n} leaving</button>
                  </div>
                </div>
              )}

              {canServe && view.ok && (
                <div style={{ marginTop: "1rem" }}>
                  <h3>{station === "kitchen" ? "Complimentary food & drink" : "Loungers & umbrellas"}</h3>
                  {(() => { const list = (view.items ?? []).filter((i) => station === "kitchen" ? KITCHEN_ITEMS.includes(i.item) : !KITCHEN_ITEMS.includes(i.item));
                    const left = list.reduce((a, i) => a + i.qty - i.used, 0);
                    return list.length ? (<>
                    {left === 0 && <div className="notice"><b>All complimentary items claimed.</b> This code now only shows the guest is allowed on the beach. Anything more is paid as normal.</div>}
                    <div className="big">
                      {list.map((i) => (
                        <button key={i.item} className="btn" disabled={pending || i.used >= i.qty} onClick={() => run(() => redeem(t.id, i.item, station))}>
                          Give {i.label}<br /><small>{i.qty - i.used} of {i.qty} left</small>
                        </button>
                      ))}
                    </div></>
                  ) : (
                    <p className="none">Nothing complimentary here on this pass{t.pass === "entry" ? " (entry only)" : ""}. Guest pays for anything they order.</p>
                  ); })()}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
