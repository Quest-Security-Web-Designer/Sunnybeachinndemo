import BuyForm from "./BuyForm";
import PatronShell from "./PatronShell";
import { todayJM } from "@/lib/passes";

export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <PatronShell>
      <main className="p-main">
        <section className="p-hero">
          <div className="p-wrap">
            <p className="p-eyebrow">Cutlass Bay · Ocho Rios</p>
            <h1>Beach Passes</h1>
            <p className="lead">Spend the day on our beach, with the pier and the bay right in front of you. Book online, pay securely, and your QR passes are emailed to you.</p>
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
