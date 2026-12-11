import Scanner from "../staff/Scanner";

export const dynamic = "force-dynamic";

export default function Kitchen() {
  return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <h1>Kitchen &amp; bar</h1>
      <p className="muted" style={{ marginTop: 0 }}>Signed in as <b>Kitchen</b> · scan the guest&apos;s QR (or type their code) to hand over their complimentary small plate and drink</p>
      <Scanner station="kitchen" />
    </main>
  );
}
