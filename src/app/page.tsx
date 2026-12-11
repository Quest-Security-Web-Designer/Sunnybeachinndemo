import BuyForm from "./BuyForm";
import { todayJM } from "@/lib/passes";

export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <>
      <section className="hero">
        <h1>Beach Passes</h1>
        <p>Buy online, pay securely by card, and get a QR code. Show it at the gate. Your lounger, umbrella, plate and drink are on the same QR.</p>
        <div className="steps"><span>1 · Choose a pass</span><span>2 · Pay securely</span><span>3 · Get your QR</span><span>4 · Scan in at the gate</span></div>
      </section>
      <main className="wrap">
        <BuyForm today={todayJM()} />
      </main>
    </>
  );
}
