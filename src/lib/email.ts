import "server-only";
import QRCode from "qrcode";
import { Resend } from "resend";
import { prisma } from "./db";
import { env } from "./env";
import { DIRECTIONS_URL, INN, calendarUrl } from "./business";
import { formatJmd } from "./money";
import { PASS_NAMES, passIncludes } from "./passes";
import { getSettings } from "./settings";
import { dbToDate, formatHhmm, formatJmDate, formatJmDateTime } from "./time";
import { qrUrl } from "./tokens";

const METHOD_LABEL: Record<string, string> = {
  wipay: "Card (WiPay)",
  lynk: "Lynk",
  comp: "Complimentary",
  offline: "Paid offline",
  card: "Card",
  cash: "Cash",
  credits: "Credits",
};

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/**
 * Build the branded confirmation email. The QR is attached inline (cid:booking-qr) because most
 * mail clients block data: URIs.
 */
export async function buildConfirmationEmail(bookingId: string) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { account: true, payments: { where: { status: "succeeded" }, orderBy: { createdAt: "desc" } } } });
  if (!b.account) throw new Error("Booking has no account yet");
  const settings = await getSettings();
  const visit = dbToDate(b.visitDate);
  const qrText = qrUrl(b.account.token);
  const qrPng = await QRCode.toBuffer(qrText, { width: 480, margin: 2, errorCorrectionLevel: "M", color: { dark: "#0A0A0A", light: "#FFFFFF" } });
  const pay = b.payments[0];
  const method = pay ? METHOD_LABEL[pay.method] ?? pay.method : "—";
  const confirmUrl = `${env.appUrl}/booking/${b.ref}?k=${b.viewKey}`;
  const people = b.passType === "BEACH" ? `${b.adults} aged 12+${b.children ? `, ${b.children} under 12` : ""}` : `${b.headcount} ${b.headcount === 1 ? "person" : "people"}`;
  const includes = passIncludes(b.passType, settings, b.creditsJmd).map((i) => `<li style="margin:0 0 6px">${esc(i)}</li>`).join("");
  const expiry = formatHhmm(settings.creditExpiryTime);
  const subject = `You're booked! ${PASS_NAMES[b.passType]} · ${formatJmDate(visit, { weekday: "short", day: "numeric", month: "short" })} · ${b.ref}`;

  const calUrl = calendarUrl(visit, `${INN.name}: ${PASS_NAMES[b.passType]} (${b.ref})`, "Show your gate QR (in your confirmation email) on arrival.");
  const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#5b4a2e;font-size:14px">${k}</td><td style="padding:6px 0;text-align:right;font-weight:700;font-size:14px;color:#0A0A0A">${v}</td></tr>`;

  const html = `<!doctype html><html><body style="margin:0;background:#F6E7C8;font-family:Arial,Helvetica,sans-serif;color:#0A0A0A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6E7C8"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:4px solid #0A0A0A">
<tr><td style="background:#FFC72C;padding:28px 24px;border-bottom:4px solid #0A0A0A">
  <div style="font-family:Impact,'Arial Black','Arial Narrow Bold',Arial,sans-serif;font-weight:900;font-size:44px;line-height:1;text-transform:uppercase;letter-spacing:1px;color:#0A0A0A">Sunny Beach Inn</div>
  <div style="margin-top:8px;font-weight:700;color:#FF5A36;text-transform:uppercase;letter-spacing:1px;font-size:14px">${esc(INN.tagline)}</div>
</td></tr>
<tr><td style="background:#007A87;padding:18px 24px;color:#ffffff">
  <div style="font-family:Impact,'Arial Black','Arial Narrow Bold',Arial,sans-serif;font-weight:900;font-size:30px;text-transform:uppercase;line-height:1.05">You're booked, ${esc(b.customerName.split(" ")[0])}!</div>
  <div style="margin-top:6px;font-size:15px">${esc(PASS_NAMES[b.passType])} · ${esc(formatJmDate(visit))}</div>
</td></tr>
<tr><td align="center" style="padding:24px">
  <img src="cid:booking-qr" width="240" height="240" alt="Your booking QR code" style="display:block;border:4px solid #0A0A0A;width:240px;height:240px">
  <div style="margin-top:10px;font-weight:700;font-size:18px;letter-spacing:2px">${esc(b.ref)}</div>
  <div style="margin-top:6px;font-size:13px;color:#5b4a2e">Show this QR at the gate on ${esc(formatJmDate(visit))}. It won't work before then.</div>
  <div style="margin-top:10px"><a href="${confirmUrl}" style="color:#007A87;font-weight:700">View your booking online</a></div>
</td></tr>
<tr><td style="padding:0 24px 8px">
  <div style="font-family:Impact,'Arial Black','Arial Narrow Bold',Arial,sans-serif;font-weight:900;font-size:22px;text-transform:uppercase;border-bottom:3px solid #FFC72C;padding-bottom:4px">Receipt</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    ${row("Booking", esc(b.ref))}
    ${row("Pass", esc(PASS_NAMES[b.passType]))}
    ${row("Date", esc(formatJmDate(visit)))}
    ${row("People", esc(people))}
    ${b.creditsJmd > 0 ? row("Credits loaded", `${b.creditsJmd.toLocaleString("en-JM")} credits`) : ""}
    ${row("Payment method", esc(method))}
    ${pay?.providerRef ? row("Payment reference", esc(pay.providerRef)) : ""}
    ${row("Paid", b.paidAt ? esc(formatJmDateTime(b.paidAt)) : "—")}
    <tr><td style="padding:10px 0;border-top:3px solid #0A0A0A;font-weight:700;font-size:16px">Total</td><td style="padding:10px 0;border-top:3px solid #0A0A0A;text-align:right;font-weight:700;font-size:20px">${esc(formatJmd(b.amountJmd))}</td></tr>
  </table>
</td></tr>
<tr><td style="padding:8px 24px 8px">
  <div style="font-family:Impact,'Arial Black','Arial Narrow Bold',Arial,sans-serif;font-weight:900;font-size:22px;text-transform:uppercase;border-bottom:3px solid #19C3C9;padding-bottom:4px">What's included</div>
  <ul style="padding-left:20px;font-size:14px;line-height:1.45">${includes}</ul>
</td></tr>
${b.creditsJmd > 0 ? `<tr><td style="padding:8px 24px">
  <div style="background:#FF5A36;color:#ffffff;padding:14px 16px;border:3px solid #0A0A0A;font-size:14px;line-height:1.4">
  <strong style="font-size:16px;text-transform:uppercase">Credits expire at ${esc(expiry)}</strong><br>
  1 credit = J$1. Spend them at Marhaba, Club Inn Bar and Club Inn Night Club on ${esc(formatJmDate(visit))} only. Unused credits expire at ${esc(expiry)} (Jamaica time) and are not refunded.
  </div></td></tr>` : ""}
<tr><td style="padding:16px 24px 8px;font-size:14px;line-height:1.5">
  <strong>Find us:</strong> ${esc(INN.address)}. ${esc(INN.locationNote)}.<br>
  <div style="margin:10px 0 12px"><a href="${esc(DIRECTIONS_URL)}" style="display:inline-block;background:#FFC72C;color:#0A0A0A;border:3px solid #0A0A0A;padding:8px 14px;font-weight:900;text-decoration:none;text-transform:uppercase;font-size:13px;margin:0 8px 8px 0">Get directions</a><a href="${esc(calUrl)}" style="display:inline-block;background:#ffffff;color:#0A0A0A;border:3px solid #0A0A0A;padding:8px 14px;font-weight:900;text-decoration:none;text-transform:uppercase;font-size:13px;margin:0 8px 8px 0">Add to calendar</a></div>
  <strong>WhatsApp / phone:</strong> <a href="${INN.whatsappUrl}" style="color:#007A87">${INN.phone}</a><br>
  <strong>Email:</strong> <a href="mailto:${INN.email}" style="color:#007A87">${INN.email}</a><br>
  <strong>Instagram:</strong> <a href="${INN.instagramUrl}" style="color:#007A87">${INN.instagram}</a> · <a href="${INN.website}" style="color:#007A87">${INN.websiteLabel}</a>
</td></tr>
<tr><td style="background:#0A0A0A;color:#FFC72C;padding:14px 24px;font-size:12px;text-transform:uppercase;letter-spacing:1px;text-align:center">Sunny days, irie nights · See you at Cutlass Bay</td></tr>
</table></td></tr></table></body></html>`;

  return { to: b.email, subject, html, qrPng, bookingId: b.id };
}

/** Send (or, without RESEND_API_KEY, log to the outbox) the booking confirmation. */
export async function sendBookingConfirmation(bookingId: string) {
  const m = await buildConfirmationEmail(bookingId);
  const logHtml = m.html.replace("cid:booking-qr", `data:image/png;base64,${m.qrPng.toString("base64")}`);
  if (!env.resendKey) {
    await prisma.emailLog.create({ data: { bookingId, to: m.to, subject: m.subject, html: logHtml, status: "logged" } });
    return { status: "logged" as const };
  }
  try {
    const resend = new Resend(env.resendKey);
    const { data, error } = await resend.emails.send({
      from: env.emailFrom,
      to: m.to,
      replyTo: INN.email,
      subject: m.subject,
      html: m.html,
      attachments: [{ filename: "sunny-beach-inn-qr.png", content: m.qrPng.toString("base64"), contentId: "booking-qr" }],
    });
    if (error) throw new Error(error.message);
    await prisma.emailLog.create({ data: { bookingId, to: m.to, subject: m.subject, html: logHtml, status: "sent", providerId: data?.id ?? null } });
    return { status: "sent" as const };
  } catch (e) {
    await prisma.emailLog.create({ data: { bookingId, to: m.to, subject: m.subject, html: logHtml, status: "failed", error: e instanceof Error ? e.message : String(e) } });
    throw e;
  }
}
