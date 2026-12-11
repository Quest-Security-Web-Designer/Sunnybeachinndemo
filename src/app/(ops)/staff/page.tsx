import Scanner from "./Scanner";
import LiveTracker from "../LiveTracker";
import ExitControls from "./ExitControls";
import { ensureCloudbedsFresh } from "@/lib/cloudbeds";

export const dynamic = "force-dynamic";

export default async function Staff() {
  await ensureCloudbedsFresh(); // so Cloudbeds guests can be found at the gate (max ~4 s)
  return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <h1>Gate &amp; beach staff</h1>
      <p className="muted" style={{ marginTop: 0 }}>Signed in as <b>Security Guard 1</b> · mark everyone who leaves so the spot reopens for booking</p>
      <LiveTracker />
      <Scanner station="staff" />
      <ExitControls />
    </main>
  );
}
