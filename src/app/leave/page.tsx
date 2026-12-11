import LeaveForm from "./LeaveForm";

export default function Leave() {
  return (
    <main className="wrap" style={{ maxWidth: 480 }}>
      <div className="card center">
        <h1 style={{ marginTop: 0 }}>Leaving Sunny Beach Inn?</h1>
        <p className="muted">Check out in 5 seconds — no need to wait at the gate. Enter the 6-letter code on your pass.</p>
        <LeaveForm />
      </div>
    </main>
  );
}
