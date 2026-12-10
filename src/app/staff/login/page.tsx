import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { safeNext } from "@/components/staff/safe-next";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Staff sign in" };

export default async function StaffLoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const sp = await searchParams;
  const next = safeNext(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  const user = await getCurrentUser();
  if (user) redirect(next);

  return (
    <main className="sunburst relative flex min-h-dvh items-center justify-center overflow-hidden bg-sun px-4 py-10">
      <div className="halftone pointer-events-none absolute inset-x-0 bottom-0 h-1/3 opacity-60" aria-hidden />
      <div className="relative w-full max-w-lg">
        <div className="mb-6 text-center">
          <p className="inline-block -rotate-2 border-[3px] border-ink bg-coral px-3 py-1 font-display text-lg text-white">STAFF ONLY</p>
          <h1 className="mt-3 font-display text-6xl leading-[0.9] sm:text-7xl">
            SUNNY BEACH
            <br />
            <span className="text-teal">INN CREW</span>
          </h1>
          <p className="mt-2 text-sm font-extrabold uppercase tracking-[0.25em]">Gate · Marhaba · Club Inn · Admin</p>
        </div>
        <div className="poster-card bg-white p-6 sm:p-8">
          <LoginForm next={next} />
        </div>
        <p className="mt-5 text-center text-xs font-bold">Lost your password? Ask a manager to reset it in Admin → Staff.</p>
      </div>
    </main>
  );
}
