"use client";

import { useState } from "react";
import { ConfirmAction, ErrorBox, OkBox, useAdminAction } from "./client";

export function BookingActions({ bookingId, ref_, canResend, canCancel, checkedIn }: { bookingId: string; ref_: string; canResend: boolean; canCancel: boolean; checkedIn: boolean }) {
  const { run, busy, error } = useAdminAction<{ status: string }>();
  const [sent, setSent] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="poster-btn bg-turquoise text-ink"
          disabled={!canResend || busy}
          onClick={async () => {
            setSent(null);
            const r = await run(`/api/admin/bookings/${bookingId}/resend`, {});
            if (r) setSent(r.status === "sent" ? "Confirmation email sent." : "Email stored in the outbox (no RESEND_API_KEY set).");
          }}
        >
          {busy ? "Sending…" : "Resend confirmation"}
        </button>
        {canCancel && (
          <ConfirmAction
            path={`/api/admin/bookings/${bookingId}/cancel`}
            label="Cancel booking"
            title={`Cancel ${ref_}?`}
            message={
              <>
                <p>This frees the spots on that date and the QR code and wristbands stop working. Ledger history is kept.</p>
                {checkedIn && <p className="mt-2 font-extrabold text-chili">This guest is already checked in.</p>}
                <p className="mt-2">Refunds for online payments are handled separately.</p>
              </>
            }
            confirmLabel="Yes, cancel it"
            reason
            onDone={() => setCancelled(true)}
          />
        )}
      </div>
      {!canResend && <p className="text-xs font-semibold text-ink/70">Resend is available for confirmed bookings with an email address.</p>}
      <ErrorBox error={error} />
      {sent && <OkBox>{sent}</OkBox>}
      {cancelled && <OkBox>Booking cancelled.</OkBox>}
    </div>
  );
}
