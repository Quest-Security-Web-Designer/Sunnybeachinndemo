import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sunny Beach Inn — staff", robots: { index: false, follow: false } };

/** Staff, kitchen and admin screens keep their original look (old header + CSS classes in globals.css). */
export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="ops">
      <header className="top">
        <Link href="/admin" className="brand">Sunny Beach Inn<small>Cutlass Bay · Ocho Rios</small></Link>
        <nav style={{ display: "flex", gap: "1rem", fontSize: ".9rem" }}>
          <Link href="/" target="_blank">Booking page</Link>
          <a href="/staff" target="sbi-staff">Staff</a>
          <a href="/kitchen" target="sbi-kitchen">Kitchen</a>
          <a href="/admin" target="sbi-admin">Admin</a>
        </nav>
      </header>
      {children}
      <footer>Sunny Beach Inn · Cutlass Bay, Shaw Park Beach Road, Ocho Rios, Jamaica</footer>
    </div>
  );
}
