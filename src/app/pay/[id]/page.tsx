import { notFound, redirect } from "next/navigation";
import { q, TICKET_COLS, type Ticket } from "@/lib/db";
import { lynkApprove, lynkDecline } from "@/lib/actions";
import { PASSES, jmd } from "@/lib/passes";

export const dynamic = "force-dynamic";

export default async function Pay({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ declined?: string }> }) {
  const { id } = await params;
  const { declined } = await searchParams;
  const [t] = await q<Ticket>(`SELECT ${TICKET_COLS} FROM flow_ticket WHERE id=$1`, [id]);
  if (!t) notFound();
  if (t.status === "paid") redirect(`/ticket/${id}`);
  return (
    <div className="lynk">
      <header>Lynk · Pay merchant</header>
      <div className="body">
        <div className="muted" style={{ fontSize: ".8rem" }}>SIMULATED — stands in for the real Lynk checkout</div>
        <h2 style={{ fontFamily: "Arial" }}>Sunny Beach Inn</h2>
        <div>{PASSES[t.pass].name} · {t.people} {t.people === 1 ? "person" : "people"} · {t.visit_date}</div>
        <div className="total" style={{ margin: ".8rem 0" }}>{jmd(t.total)}</div>
        {(declined || t.status === "declined") && <div className="err">Payment not completed: declined, or the beach filled up or closed for that day. No ticket was issued and you were not charged.</div>}
        {t.status === "pending" && (
          <form className="big">
            <input type="hidden" name="id" value={id} />
            <button className="btn sea" formAction={lynkApprove}>Approve payment</button>
            <button className="btn red" formAction={lynkDecline}>Decline</button>
          </form>
        )}
        {t.status === "declined" && <a className="btn block" href="/">Back to passes</a>}
      </div>
    </div>
  );
}
