import "./globals.css";
import Link from "next/link";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "Sunny Beach Inn — Beach Pass Flow (demo)",
  description: "Concept demo: buy a beach pass, pay with Lynk, scan in at the gate, redeem inclusions.",
  robots: { index: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0e7c86" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-JM">
      <body>
        <div className="demo">CONCEPT DEMO · payments are simulated until Lynk is connected</div>
        <header className="top">
          <Link href="/" className="brand">Sunny Beach Inn<small>Cutlass Bay · Ocho Rios</small></Link>
          <nav style={{ display: "flex", gap: "1rem", fontSize: ".9rem" }}>
            <Link href="/">Buy a pass</Link>
            <Link href="/staff">Staff</Link>
            <Link href="/admin">Admin</Link>
          </nav>
        </header>
        {children}
        <footer>Sunny Beach Inn · Cutlass Bay, Shaw Park Beach Road, Ocho Rios, Jamaica</footer>
      </body>
    </html>
  );
}
