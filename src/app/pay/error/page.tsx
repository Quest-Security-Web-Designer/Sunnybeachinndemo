import type { Metadata } from "next";
import Link from "next/link";
import { INN } from "@/lib/business";

export const metadata: Metadata = { title: "Payment couldn't be verified" };

/** Shown when a payment callback fails verification (bad signature / tampered / unknown). Nothing was changed. */
export default async function PayErrorPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  const rate = reason === "rate";
  return (
    <main className="sunburst-dark flex min-h-dvh items-center justify-center bg-sun px-4 py-10">
      <div className="poster-card w-full max-w-lg bg-white">
        <div className="border-b-[3px] border-ink bg-ink px-5 py-4">
          <p className="font-display text-2xl text-sun">Sunny Beach Inn</p>
        </div>
        <div className="p-5 sm:p-7">
          <h1 className="font-display text-5xl leading-[0.9] sm:text-6xl">{rate ? "Slow down" : "We couldn't verify that payment"}</h1>
          <p className="mt-4 text-lg font-bold">
            {rate
              ? "Too many attempts from this connection. Please wait a minute and reload."
              : "The payment response we received didn't pass our security checks, so nothing has been changed on any booking."}
          </p>
          <p className="mt-3">
            If money left your account, don&apos;t worry: WhatsApp us on{" "}
            <a href={INN.whatsappUrl} className="font-extrabold text-teal underline">
              {INN.phone}
            </a>{" "}
            with your booking reference and we&apos;ll sort it out.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Link href="/book" className="poster-btn bg-coral text-white">
              Start a new booking
            </Link>
            <Link href="/" className="poster-btn bg-white">
              Home
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
