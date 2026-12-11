import { after } from "next/server";
import QRCode from "qrcode";
import { q, TICKET_COLS, type Ticket, type ItemRow } from "./db";
import { PASSES, ITEMS, money } from "./passes";

/**
 * Receipt + QR emails via Resend (REST, no SDK).
 * Off unless BOTH RESEND_API_KEY and RESEND_FROM are set. Optional RESEND_REPLY_TO.
 */
export function emailEnabled(): boolean {
  return !!process.env.RESEND_API_KEY?.trim() && !!process.env.RESEND_FROM?.trim();
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** "Mon 14 Dec" from "2026-12-14". */
const niceDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

const order = (k: string) => { const i = Object.keys(ITEMS).indexOf(k); return i < 0 ? 99 : i; };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Base URL for the "Open your pass" link. Only from configuration, never from request headers: emails go to
 * other people (Cloudbeds imports, admin resends), so a spoofed Host / X-Forwarded-Host must not end up in them.
 * PUBLIC_BASE_URL, else CANONICAL_HOST, else Vercel's production domain; no link when none is set.
 */
function emailBaseUrl(): string {
  const env = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
  if (env) return env;
  const host = process.env.CANONICAL_HOST?.trim() || process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return host && /^[a-z0-9.-]+$/i.test(host) ? `https://${host.toLowerCase()}` : "";
}

export type RenderedEmail = { subject: string; html: string; text: string; qrBase64: string };

/** One Cloudbeds booking with several passes: this is pass `n` of `of` for booking `booking`. */
export type PassGroup = { n: number; of: number; booking: string };

export async function renderTicketEmail(t: Ticket, items: ItemRow[], baseUrl: string, group?: PassGroup): Promise<RenderedEmail> {
  const pass = PASSES[t.pass]?.name ?? t.pass;
  const date = niceDate(t.visit_date);
  const first = t.name.trim().split(/\s+/)[0] || "there";
  // Cloudbeds stores 1 guest per Day Pass unit, so its adult/child split means nothing: show the head count.
  const people = t.source === "cloudbeds"
    ? (t.pass === "family" ? "Family group (up to 4 people)" : plural(t.people, "person", "people"))
    : `${plural(t.adults, "adult", "adults")}${t.children ? `, ${plural(t.children, "child", "children")}` : ""}`;
  const multi = group && group.of > 1 ? group : undefined;
  const groupNote = multi ? `This is pass ${multi.n} of ${multi.of} for booking ${multi.booking}. Each pass is emailed separately and has its own code: everyone shows their own pass at the entrance.` : "";
  const incl = items.length
    ? [...items].sort((a, b) => order(a.item) - order(b.item)).map((i) => `${i.qty} × ${(ITEMS[i.item] ?? i.item).toLowerCase()}`)
    : ["Beach entry only. Food and drinks are paid on the day."];
  const total = money(t.total, t.currency, t.jmd_display);
  // Cloudbeds tickets are only emailed once Cloudbeds shows the reservation paid in full (the paid gate).
  const cb = t.source === "cloudbeds";
  const intro = cb ? "Thanks for booking with Sunny Beach Inn. Your payment is confirmed and your beach pass is below." : "Thanks for booking. Your payment went through and your beach pass is below.";
  const totalLabel = cb ? "Paid" : "Total paid";
  const link = baseUrl ? `${baseUrl}/ticket/${t.id}` : "";
  const qrBase64 = (await QRCode.toBuffer(t.id, { type: "png", margin: 2, width: 320, errorCorrectionLevel: "M" })).toString("base64");
  const subject = `Your Sunny Beach Inn beach pass – ${date}${multi ? ` (pass ${multi.n} of ${multi.of})` : ""}`;

  const row = (k: string, v: string) => `<tr><td style="padding:4px 12px 4px 0;color:#5d7380">${k}</td><td style="padding:4px 0"><b>${v}</b></td></tr>`;
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#FDF3D3;font-family:Arial,Helvetica,sans-serif;color:#123B4A">
<div style="max-width:520px;margin:0 auto;padding:16px">
<div style="background:#fff;border-radius:12px;padding:20px">
<h1 style="font-family:'DM Serif Display',Georgia,serif;font-weight:400;font-size:26px;margin:0 0 12px;color:#123B4A">Sunny Beach Inn</h1>
<p style="margin:0 0 12px">Hi ${esc(first)},</p>
<p style="margin:0 0 16px">${intro}</p>
${groupNote ? `<p style="margin:0 0 16px;padding:10px 12px;background:#FDF3D3;border-radius:8px"><b>${esc(groupNote)}</b></p>` : ""}
<table style="border-collapse:collapse;font-size:15px;margin:0 0 12px">
${row("Pass", esc(pass) + (multi ? ` (${multi.n} of ${multi.of})` : ""))}
${row("Date", esc(date))}
${row("People", esc(people))}
${row(totalLabel, esc(total))}
</table>
<p style="margin:0 0 4px;color:#5d7380">What's included</p>
<ul style="margin:0 0 16px;padding-left:20px">${incl.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
<div style="text-align:center;margin:16px 0">
<img src="cid:passqr" width="240" height="240" alt="Your pass QR code" style="display:block;margin:0 auto">
<div style="color:#5d7380;font-size:13px;margin-top:8px">Your entry code</div>
<div style="font-size:34px;font-weight:bold;letter-spacing:6px;font-family:'Courier New',monospace">${esc(t.ref)}</div>
</div>
${link ? `<p style="text-align:center;margin:0 0 16px"><a href="${esc(link)}" style="display:inline-block;background:#F6C343;color:#123B4A;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold">Open your pass</a></p>` : ""}
<p style="margin:0 0 8px">Show the QR code (or tell staff your code) at the entrance.</p>
<ul style="margin:0 0 12px;padding-left:20px">
<li>Entry until 4 PM. The beach closes at 5 PM.</li>
<li>When you leave, scan the exit sign QR so your spot frees up.</li>
</ul>
<p style="margin:0;color:#5d7380;font-size:13px">See you on the beach!<br>Sunny Beach Inn</p>
</div></div></body></html>`;

  const text = [
    `Hi ${first},`,
    ``,
    intro,
    ...(groupNote ? [``, groupNote] : []),
    ``,
    `Pass: ${pass}${multi ? ` (${multi.n} of ${multi.of})` : ""}`,
    `Date: ${date}`,
    `People: ${people}`,
    `${totalLabel}: ${total}`,
    ``,
    `What's included:`,
    ...incl.map((s) => `- ${s}`),
    ``,
    `Your entry code: ${t.ref}`,
    ...(link ? [`Your pass (with QR code): ${link}`] : []),
    ``,
    `Show the QR code (or tell staff your code) at the entrance.`,
    `- Entry until 4 PM. The beach closes at 5 PM.`,
    `- When you leave, scan the exit sign QR so your spot frees up.`,
    ``,
    `See you on the beach!`,
    `Sunny Beach Inn`,
  ].join("\n");
  return { subject, html, text, qrBase64 };
}

/**
 * Email a paid ticket its receipt + QR, exactly once. Claims the ticket atomically (emailed_at);
 * on failure the claim is released and an 'email_failed' event is logged. Never throws.
 */
export async function sendTicketEmail(ticketId: string): Promise<void> {
  try {
    if (!emailEnabled()) return;
    const [t] = await q<Ticket>(
      `UPDATE flow_ticket SET emailed_at=now() WHERE id=$1 AND status='paid' AND emailed_at IS NULL RETURNING ${TICKET_COLS}`,
      [ticketId],
    );
    if (!t) return;
    let reason = "";
    try {
      const items = await q<ItemRow>(`SELECT * FROM flow_item WHERE ticket_id=$1 ORDER BY item`, [ticketId]);
      let group: PassGroup | undefined;
      if (t.source === "cloudbeds" && t.ext_ref) {
        const booking = t.ext_ref.split(":")[0];
        const sib = await q<{ id: string }>(
          `SELECT id FROM flow_ticket WHERE source='cloudbeds' AND split_part(ext_ref, ':', 1)=$1 AND status IN ('paid','pending') ORDER BY length(ext_ref), ext_ref`, [booking]);
        const i = sib.findIndex((x) => x.id === t.id);
        if (sib.length > 1 && i >= 0) group = { n: i + 1, of: sib.length, booking };
      }
      const m = await renderTicketEmail(t, items, emailBaseUrl(), group);
      const body: Record<string, unknown> = {
        from: process.env.RESEND_FROM!.trim(),
        to: [t.email],
        subject: m.subject,
        html: m.html,
        text: m.text,
        attachments: [{ filename: "pass-qr.png", content: m.qrBase64, content_id: "passqr" }],
      };
      const replyTo = process.env.RESEND_REPLY_TO?.trim();
      if (replyTo) body.reply_to = replyTo;
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { name?: unknown } | null;
        const name = typeof j?.name === "string" ? ` ${j.name.replace(/[^\w-]/g, "").slice(0, 40)}` : "";
        reason = `Resend HTTP ${res.status}${name}`;
      }
    } catch (e) {
      console.error("sendTicketEmail: send error", (e as Error)?.name, (e as Error)?.message);
      reason = (e as Error)?.name === "TimeoutError" ? "Timed out reaching Resend" : "Could not send (network or render error)";
    }
    if (reason) {
      await q(`UPDATE flow_ticket SET emailed_at=NULL WHERE id=$1`, [ticketId]);
      await q(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'email_failed',$2)`, [ticketId, reason.slice(0, 200)]);
      return;
    }
    await q(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,'emailed','Receipt emailed')`, [ticketId]);
  } catch (e) {
    console.error("sendTicketEmail failed", (e as Error)?.message);
  }
}

/**
 * Call right after a ticket's paid transaction has committed: sends after the response, so the
 * redirect isn't slowed.
 */
export async function scheduleTicketEmail(ticketId: string): Promise<void> {
  try {
    if (!emailEnabled()) return;
    after(() => sendTicketEmail(ticketId));
  } catch (e) {
    console.error("scheduleTicketEmail failed", (e as Error)?.message);
  }
}

/** For callers outside a page request (e.g. the Cloudbeds import): send now if not already emailed. Never throws. */
export async function emailTicketIfNeeded(id: string): Promise<void> {
  await sendTicketEmail(id);
}
