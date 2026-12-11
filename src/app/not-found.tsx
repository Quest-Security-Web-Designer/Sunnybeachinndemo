import PatronShell from "./PatronShell";

export default function NotFound() {
  return (
    <PatronShell>
      <main className="p-main p-sec">
        <div className="p-wrap p-narrow">
          <div className="p-panel p-center">
            <h1 style={{ fontSize: "2.6rem" }}>Page not found</h1>
            <p className="lead" style={{ margin: "0 auto 24px" }}>We couldn&apos;t find that page. Your pass link may be mistyped.</p>
            <a href="/" className="p-btn p-btn-sun">Book a beach pass</a>
          </div>
        </div>
      </main>
    </PatronShell>
  );
}
