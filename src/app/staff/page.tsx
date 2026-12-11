import Scanner from "./Scanner";
import LiveTracker from "../LiveTracker";
import ExitControls from "./ExitControls";

export const dynamic = "force-dynamic";

export default function Staff() {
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
