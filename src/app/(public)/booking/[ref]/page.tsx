import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { DIRECTIONS_URL, INN, MARHABA, calendarUrl } from "@/lib/business";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES, PASS_SLUGS, passIncludes } from "@/lib/passes";
import { isExpiredUnpaid } from "@/lib/bookings";
import { getSettings } from "@/lib/settings";
import { dbToDate, formatHhmm, formatJmDate, formatJmDateTime } from "@/lib/time";
import { qrUrl } from "@/lib/tokens";
import { payPath, safeKeyEq, syncProviderPayment } from "@/components/checkout/server";
import { RetryPayment } from "@/components/checkout/retry-payment";
import { AutoRefresh, PrintButton } from "@/components/checkout/client-bits";
import { Stamp } from "@/components/brand";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your booking", robots: { index: false, follow: false } };

const METHOD_LABEL: Record<string, string> = {
  wipay: "Card (WiPay)",
  lynk: "Lynk",
  comp: "Complimentary",
  offline: "Paid offline",
  card: "Card",
  cash: "Cash",
};

async function load(ref: string) {
  return prisma.booking.findUnique({
    where: { ref },
    include: { account: true, payments: { orderBy: { createdAt: "desc" } }, emails: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
}

export default async function BookingPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ k?: string }> }) {
  const { ref } = await params;
  const { k } = await searchParams;
  if (!/^SBI-[A-Z0-9]{4,10}$/.test(ref)) notFound();
  let b = await load(ref);
  if (!b || !safeKeyEq(b.viewKey, typeof k === "string" ? k : null)) notFound();

  // Still waiting? Ask the provider for its own record (idempotent) before rendering.
  if (b.status === "pending_payment") {
    const pending = b.payments.find((p) => p.status === "pending" && p.providerRef);
    if (pending?.providerRef) {
      await syncProviderPayment(pending.providerRef);
      b = (await load(ref))!;
    }
  }

  const settings = await getSettings();
  const visit = dbToDate(b.visitDate);
  const dateLong = formatJmDate(visit);
  const expiry = formatHhmm(settings.creditExpiryTime);
  const providers = settings.enabledProviders.filter((p): p is "wipay" | "lynk" => p === "wipay" || p === "lynk");
  const lastPayment = b.payments[0];
  const people = b.passType === "BEACH" ? `${b.adults} aged 12+${b.children ? ` · ${b.children} under 12` : ""}` : `${b.headcount} ${b.headcount === 1 ? "person" : "people"}`;

  if (isExpiredUnpaid(b, settings.holdMinutes)) {
    const again = `/book?pass=${PASS_SLUGS[b.passType]}&date=${visit}`;
    return (
      <StatusShell tone="bg-sand" title="This booking expired" kicker={b.ref}>
        <p className="text-lg font-bold">The payment wasn&apos;t completed in time, so your spot was released and nothing was charged.</p>
        <div className="mt-4 border-[3px] border-ink bg-white p-3 text-sm font-bold">
          {PASS_NAMES[b.passType]} · {dateLong} · {people}
        </div>
        <Link href={again} className="poster-btn mt-5 w-full bg-coral text-white sm:w-auto" data-testid="book-again">
          Book again · same pass and day →
        </Link>
        <p className="mt-5 text-sm">
          Questions? WhatsApp us on{" "}
          <a href={INN.whatsappUrl} className="font-extrabold text-teal underline">
            {INN.phone}
          </a>
          .
        </p>
      </StatusShell>
    );
  }

  if (b.status === "pending_payment") {
    const cont = lastPayment?.status === "pending" && lastPayment.providerRef ? payPath(lastPayment.provider, lastPayment.providerRef, b.viewKey) : null;
    return (
      <StatusShell tone="bg-sun" title="Payment processing" kicker={b.ref}>
        <AutoRefresh ms={3000} />
        <div className="flex items-center gap-4">
          <span className="block h-12 w-12 shrink-0 animate-spin border-[5px] border-ink border-t-coral" aria-hidden="true" />
          <p className="text-lg font-bold">
            We&apos;re waiting to hear back from {lastPayment ? METHOD_LABEL[lastPayment.method] ?? lastPayment.method : "the payment provider"}. This page updates by itself.
          </p>
        </div>
        <p className="mt-4 text-sm font-bold">
          {PASS_NAMES[b.passType]} · {dateLong} · {people} · {formatJmd(b.amountJmd)}
        </p>
        {cont && (
          <Link href={cont} className="poster-btn mt-5 w-full bg-coral text-white sm:w-auto">
            Continue to payment
          </Link>
        )}
      </StatusShell>
    );
  }

  if (b.status === "payment_failed") {
    return (
      <StatusShell tone="bg-coral" title="Payment didn't go through" kicker={b.ref}>
        <p className="text-lg font-bold">
          {lastPayment ? METHOD_LABEL[lastPayment.method] ?? lastPayment.method : "The payment"} was declined, so nothing was charged and your spot was released.
        </p>
        <div className="mt-4 border-[3px] border-ink bg-sand p-3 text-sm font-bold">
          {PASS_NAMES[b.passType]} · {dateLong} · {people} · {formatJmd(b.amountJmd)}
        </div>
        <h2 className="mt-6 font-display text-3xl">Try again</h2>
        <p className="mb-3 text-sm font-bold">Same pass, date and details. Choose how to pay:</p>
        <RetryPayment bookingRef={b.ref} viewKey={b.viewKey} providers={providers} preferred={lastPayment?.provider === "lynk" ? "lynk" : "wipay"} />
        <p className="mt-5 text-sm">
          Trouble paying? WhatsApp us on{" "}
          <a href={INN.whatsappUrl} className="font-extrabold text-teal underline">
            {INN.phone}
          </a>
          .
        </p>
      </StatusShell>
    );
  }

  if (b.status === "cancelled" || !b.account) {
    const refundedPay = b.payments.find((p) => p.kind === "booking" && p.status === "refunded");
    const duePay = b.payments.find((p) => p.kind === "booking" && p.status === "succeeded" && (p.meta as { needsManualRefund?: boolean } | null)?.needsManualRefund);
    const refundDue = !!duePay;
    const staffCancelled = !!(duePay?.meta as { adminCancel?: boolean } | null)?.adminCancel;
    const refundReason = (refundedPay?.meta as { reason?: string } | null)?.reason;
    return (
      <StatusShell tone="bg-ink text-sand" title="Booking cancelled" kicker={b.ref}>
        <p className="text-lg font-bold">
          {refundedPay
            ? `${refundReason ?? "This booking could not be completed"}, so your payment has been refunded in full.`
            : refundDue && staffCancelled
              ? `This booking has been cancelled and its QR code no longer works. Your payment of ${formatJmd(duePay!.amountJmd)} will be refunded; our team will contact you.`
              : refundDue
              ? "This booking could not be completed after your payment went through. Your refund is in progress and our team will contact you."
              : "This booking has been cancelled and its QR code no longer works."}
        </p>
        <p className="mt-3">
          Questions? WhatsApp{" "}
          <a href={INN.whatsappUrl} className="font-extrabold text-teal underline">
            {INN.phone}
          </a>
          .
        </p>
        <Link href="/book" className="poster-btn mt-5 bg-coral text-white">
          Book another date
        </Link>
      </StatusShell>
    );
  }

  // Confirmed.
  const account = b.account;
  const paid = b.payments.find((p) => p.status === "succeeded");
  const qrSvg = await QRCode.toString(qrUrl(account.token), { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0A0A0A", light: "#FFFFFF" } });
  const email = b.emails[0];
  const includes = passIncludes(b.passType, settings, b.creditsJmd);
  const k2 = encodeURIComponent(b.viewKey);

  return (
    <div className="bg-sand">
      <section className="sunburst relative overflow-hidden border-b-[3px] border-ink bg-coral px-4 pb-10 pt-8 text-white print:bg-white print:text-ink">
        <div className="mx-auto max-w-3xl">
          <p className="text-xs font-extrabold uppercase tracking-[0.3em]">Booking {b.ref}</p>
          <h1 className="mt-2 font-display text-7xl leading-[0.9] tracking-[0.02em] [text-shadow:4px_4px_0_#0a0a0a] sm:text-8xl print:[text-shadow:none]">
            You&apos;re
            <br />
            booked!
          </h1>
          <p className="mt-3 text-lg font-extrabold">
            {PASS_NAMES[b.passType]} · {dateLong}
          </p>
          <Stamp className="absolute right-4 top-6 rotate-6 bg-sun text-ink sm:right-10">{account.status === "checked_in" ? "Checked in" : account.status === "expired" ? "Used" : "Paid"}</Stamp>
        </div>
      </section>

      <div className="mx-auto grid max-w-3xl gap-6 px-4 py-8">
        <section className="poster-card bg-white p-5 text-center" aria-labelledby="qr-h">
          <h2 id="qr-h" className="font-display text-3xl">
            Your gate QR
          </h2>
          <div
            className="mx-auto mt-3 w-full max-w-[280px] border-[4px] border-ink bg-white p-2 [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
            role="img"
            aria-label={`QR code for booking ${b.ref}`}
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
          <p className="mt-3 font-display text-4xl tracking-wider">{b.ref}</p>
          <p className="mx-auto mt-2 max-w-sm text-sm font-bold">
            Show this at the gate on <span className="text-coral">{dateLong}</span>. It won&apos;t work before then.
            {b.passType === "FAMILY" ? " One QR for the whole group: staff can link a wristband for each person." : ""}
          </p>
          <div className="no-print mt-4 flex flex-col justify-center gap-3 sm:flex-row">
            <a href={`/api/qr/${b.ref}?k=${k2}`} className="poster-btn bg-sun" download>
              Download QR
            </a>
            <PrintButton className="poster-btn bg-white" />
          </div>
        </section>

        <section className="poster-card bg-white" aria-labelledby="rc-h">
          <h2 id="rc-h" className="border-b-[3px] border-ink bg-sun px-5 py-3 font-display text-3xl">
            Receipt
          </h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-5 py-4 text-[15px]">
            <Row k="Booking" v={b.ref} />
            <Row k="Pass" v={PASS_NAMES[b.passType]} />
            <Row k="Date" v={dateLong} />
            <Row k="People" v={people} />
            {b.creditsJmd > 0 && <Row k="Credits loaded" v={`${b.creditsJmd.toLocaleString("en-JM")} credits`} />}
            <Row k="Payment method" v={paid ? METHOD_LABEL[paid.method] ?? paid.method : b.source === "comp" ? "Complimentary" : "—"} />
            {paid?.providerRef && <Row k="Payment reference" v={paid.providerRef} mono />}
            {b.paidAt && <Row k="Paid" v={formatJmDateTime(b.paidAt)} />}
            <Row k="Name" v={b.customerName} />
          </dl>
          <div className="flex items-center justify-between border-t-[3px] border-ink px-5 py-3">
            <span className="font-display text-2xl">Total</span>
            <span className="font-display text-4xl">{formatJmd(b.amountJmd)}</span>
          </div>
        </section>

        {b.creditsJmd > 0 && (
          <section className="flex flex-col items-start sm:flex-row sm:items-center gap-4 border-[3px] border-ink bg-ink p-4 text-sand">
            <span className="shrink-0 whitespace-nowrap font-display text-5xl leading-none text-sun">{expiry}</span>
            <p className="text-sm font-bold">
              Credits are for {dateLong} only and <span className="text-sun">expire at {expiry}</span> (Jamaica time). Leftover credits are forfeited, not refunded. 1
              credit = J$1. Spend them at Marhaba, Club Inn Bar and Club Inn Night Club.
            </p>
          </section>
        )}

        <section className="poster-card bg-white p-5" aria-labelledby="inc-h">
          <h2 id="inc-h" className="font-display text-3xl">
            What&apos;s included
          </h2>
          <ul className="mt-3 space-y-2">
            {includes.map((i) => (
              <li key={i} className="flex gap-2">
                <span className="mt-1.5 h-3 w-3 shrink-0 border-2 border-ink bg-turquoise" aria-hidden="true" />
                <span>{i}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="border-[3px] border-ink bg-turquoise p-4 font-bold">
          {email ? (
            <p>
              We&apos;ve emailed your QR code and receipt to <span className="underline">{b.email}</span>. Can&apos;t find it? Check spam, or just use this page.
            </p>
          ) : (
            <p>Your confirmation email to {b.email} is on its way. You can also use this page on the day.</p>
          )}
        </section>

        <section className="poster-card bg-white p-5" aria-labelledby="ct-h">
          <h2 id="ct-h" className="font-display text-3xl">
            Find us &amp; contact
          </h2>
          <p className="mt-2 text-sm font-bold">
            {INN.address}. {INN.locationNote}.
          </p>
          <ul className="mt-3 grid gap-2 text-[15px]">
            <li>
              WhatsApp / phone:{" "}
              <a className="font-extrabold text-teal underline" href={INN.whatsappUrl}>
                {INN.phone}
              </a>
            </li>
            <li>
              Email:{" "}
              <a className="font-extrabold text-teal underline" href={`mailto:${INN.email}`}>
                {INN.email}
              </a>
            </li>
            <li>
              Instagram:{" "}
              <a className="font-extrabold text-teal underline" href={INN.instagramUrl}>
                {INN.instagram}
              </a>
            </li>
            <li>
              Marhaba restaurant:{" "}
              <a className="font-extrabold text-teal underline" href={`tel:${MARHABA.phoneTel}`}>
                {MARHABA.phone}
              </a>
            </li>
          </ul>
          <div className="no-print mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <a href={DIRECTIONS_URL} target="_blank" rel="noopener noreferrer" className="poster-btn w-full bg-sun sm:w-auto" data-testid="directions-link">
              Get directions
            </a>
            <a
              href={calendarUrl(visit, `${INN.name}: ${PASS_NAMES[b.passType]} (${b.ref})`, "Show your gate QR on arrival.")}
              target="_blank"
              rel="noopener noreferrer"
              className="poster-btn w-full bg-white sm:w-auto"
              data-testid="calendar-link"
            >
              Add to calendar
            </a>
            <a href={INN.whatsappUrl} className="poster-btn w-full bg-[#25D366] text-ink sm:w-auto">
              WhatsApp us
            </a>
          </div>
        </section>
      </div>
    </div>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <>
      <dt className="font-bold text-ink/70">{k}</dt>
      <dd className={`text-right font-extrabold ${mono ? "break-all font-mono text-sm" : ""}`}>{v}</dd>
    </>
  );
}

function StatusShell({ tone, title, kicker, children }: { tone: string; title: string; kicker: string; children: React.ReactNode }) {
  return (
    <div className="sunburst-dark bg-sand px-4 py-10">
      <div className="poster-card mx-auto max-w-2xl bg-white">
        <div className={`border-b-[3px] border-ink px-5 py-5 ${tone}`}>
          <p className="text-xs font-extrabold uppercase tracking-[0.3em]">Booking {kicker}</p>
          <h1 className="mt-1 font-display text-5xl leading-[0.9] sm:text-6xl">{title}</h1>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
