import Scanner from "./Scanner";

export const dynamic = "force-dynamic";

export default function Staff() {
  return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <h1>Staff scanner</h1>
      <p className="muted" style={{ marginTop: 0 }}>Signed in as <b>Security Guard 1</b></p>
      <Scanner />
    </main>
  );
}
