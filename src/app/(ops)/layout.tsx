import Link from "next/link";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { opsAuthorized } from "@/lib/opsauth";

export const metadata: Metadata = { title: { absolute: "Staff | Sunny Beach Inn" }, robots: { index: false, follow: false } };

/** Staff, kitchen and admin screens keep their original look (old header + CSS classes in globals.css). */
export default async function OpsLayout({ children }: { children: React.ReactNode }) {
  // Defence in depth: the middleware already asks for the staff password; never rely on it alone.
  if (!opsAuthorized((await headers()).get("authorization"))) notFound();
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
