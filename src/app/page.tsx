import BuyForm from "./BuyForm";
import PatronShell from "./PatronShell";
import type { Metadata } from "next";
import { todayJM } from "@/lib/passes";

export const dynamic = "force-dynamic";

const DESC = "Spend the day on our beach at Cutlass Bay, Ocho Rios. Beach Entry US$16, Beach Day Pass US$48, Beach Family US$58. Book online and your QR pass is emailed to you.";
export const metadata: Metadata = {
  description: DESC,
  openGraph: {
    type: "website",
    siteName: "Sunny Beach Inn",
    title: "Beach passes | Sunny Beach Inn",
    description: DESC,
    images: [{ url: "/brand/og.png", width: 1200, height: 630, alt: "Sunny Beach Inn" }],
  },
};

export default function Home() {
  return (
    <PatronShell>
      <main className="p-main">
        <section className="p-hero">
          <div className="p-wrap">
            <p className="p-eyebrow">Cutlass Bay · Ocho Rios</p>
            <h1>Beach Passes</h1>
            <p className="lead">Spend the day on our beach, with the pier and the bay right in front of you. Book online, pay securely, and your QR pass is emailed to you.</p>
          </div>
        </section>
        <section className="p-sec">
          <div className="p-wrap">
            <BuyForm today={todayJM()} />
          </div>
        </section>
      </main>
    </PatronShell>
  );
}
