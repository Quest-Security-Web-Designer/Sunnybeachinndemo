"use client";

import { useState } from "react";
import { formatJmd } from "@/lib/money";
import { ConfirmAction, ErrorBox, OkBox, useAdminAction } from "./client";

const input = "w-full border-[3px] border-ink bg-white px-3 py-2 text-lg font-semibold focus:outline-none focus:ring-4 focus:ring-coral/50";

export function AdjustCreditsForm({ accountId, balance }: { accountId: string; balance: number }) {
  const [dir, setDir] = useState<1 | -1>(1);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [done, setDone] = useState<number | null>(null);
  const { run, busy, error, setError } = useAdminAction<{ balanceAfter: number }>();
  const n = Number(amount);
  const valid = Number.isInteger(n) && n > 0 && reason.trim().length >= 3 && (dir === 1 || n <= balance);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setDone(null);
        if (dir === -1 && n > balance) return setError(`The balance is only ${formatJmd(balance)}.`);
        const r = await run(`/api/admin/accounts/${accountId}/adjust`, { amountJmd: dir * n, reason: reason.trim() });
        if (r) {
          setDone(r.balanceAfter);
          setAmount("");
          setReason("");
        }
      }}
    >
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Add or remove">
        <button type="button" aria-pressed={dir === 1} onClick={() => setDir(1)} className={`border-[3px] border-ink py-2 font-display text-xl ${dir === 1 ? "bg-turquoise shadow-[3px_3px_0_#0a0a0a]" : "bg-sand"}`}>
          + Add
        </button>
        <button type="button" aria-pressed={dir === -1} onClick={() => setDir(-1)} className={`border-[3px] border-ink py-2 font-display text-xl ${dir === -1 ? "bg-coral text-white shadow-[3px_3px_0_#0a0a0a]" : "bg-sand"}`}>
          − Remove
        </button>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-extrabold uppercase tracking-wider">Credits (JMD)</span>
        <input inputMode="numeric" pattern="[0-9]*" required value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, "").slice(0, 7))} className={input} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-extrabold uppercase tracking-wider">Reason (required, logged)</span>
        <input required minLength={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={input} placeholder="e.g. Drink spilled, remade" />
      </label>
      <ErrorBox error={error} />
      {done !== null && <OkBox>Saved. New balance {formatJmd(done)}.</OkBox>}
      <button type="submit" disabled={!valid || busy} className="poster-btn bg-ink text-sun">
        {busy ? "Saving…" : `${dir === 1 ? "Add" : "Remove"} ${n > 0 ? formatJmd(n) : "credits"}`}
      </button>
    </form>
  );
}

export function RefundOrderButton({ orderId, total, method }: { orderId: string; total: number; method: string }) {
  return (
    <ConfirmAction
      path={`/api/admin/orders/${orderId}/refund`}
      label="Refund"
      className="border-2 border-ink bg-coral px-2 py-1 text-xs font-extrabold uppercase text-white"
      title={`Refund ${formatJmd(total)}?`}
      message={
        method === "credits" ? (
          <p>The {total.toLocaleString("en-JM")} credits go back on the guest&apos;s account as a new adjustment entry.</p>
        ) : (
          <p>The order is marked refunded. Return the money to the guest the same way they paid ({method}).</p>
        )
      }
      confirmLabel="Refund"
      reason
    />
  );
}

export function DeactivateBandButton({ wristbandId, label, quiet = false }: { wristbandId: string; label: string; quiet?: boolean }) {
  return (
    <ConfirmAction
      path={`/api/admin/wristbands/${wristbandId}/deactivate`}
      label={quiet ? "Lost? Deactivate" : "Deactivate (lost)"}
      className={
        quiet
          ? "inline-flex min-h-11 items-center self-start whitespace-nowrap border-2 border-ink/40 bg-transparent px-2 text-xs font-extrabold uppercase text-chili hover:border-chili"
          : "mt-1 self-start border-2 border-ink bg-coral px-2 py-1 text-xs font-extrabold uppercase text-white"
      }
      title={`Deactivate ${label}?`}
      message={<p>The band stops working immediately everywhere and can&apos;t be re-activated. Link a new band at the gate if needed.</p>}
      confirmLabel="Deactivate"
    />
  );
}
