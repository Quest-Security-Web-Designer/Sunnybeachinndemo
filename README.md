# Sunny Beach Inn: passes, credits, gate and POS (demo)

A demo web app for **Sunny Beach Inn**, a beachfront inn at Cutlass Bay (Shaw Park Beach Road), Ocho Rios, St. Ann, Jamaica. *Sunny Days, Irie Nights At Sunny Beach.*

The property has three businesses that share one credit system:

| Business | What it is | In this app |
|---|---|---|
| **Sunny Beach Inn** | The hotel and beach: private beach with loungers, the pier, a tiled waterfront terrace, lobby lounge, games room with a pool table, one red-clay tennis court | Landing site, day passes, the gate |
| **Marhaba** | On-site restaurant, "Jamaican Centered with a Mediterranean Flair" ("Marhaba" means "welcome" in Arabic) | `/marhaba` menu, POS outlet `marhaba` |
| **Club Inn** | The name of **both** the bar and the night club (open every night) | `/club-inn`, POS outlets `club-inn-bar` and `club-inn-night-club` |

Patrons buy a pass online and get one QR code. The QR code (and any wristbands linked to it at the gate) carries one shared **credit balance** they can spend at all three outlets on the booked day. **1 credit = J$1.** Credits **expire at 5:00 PM** (America/Jamaica, configurable). Leftover credits are forfeited, not refunded.

> **All payments are simulated.** No real money moves. WiPay and Lynk are stand-ins behind a provider interface that the real integrations can replace (see [Payments](#payments)).

---

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Local setup](#local-setup)
- [Environment variables](#environment-variables)
- [Deploying to Vercel](#deploying-to-vercel)
- [Demo logins](#demo-logins)
- [Test cards and the Lynk simulator](#test-cards-and-the-lynk-simulator)
- [Demo script](#demo-script)
- [Roles and permissions](#roles-and-permissions)
- [Tests](#tests)
- [Assumptions / owner to confirm](#assumptions--owner-to-confirm)
- [Replacing placeholder photos](#replacing-placeholder-photos)

---

## Features

**Patron site (mobile-first)**
- Landing page (what the printed resort QR code opens): the inn and amenities, Marhaba and Club Inn with menus from the database, nearby attractions, passes for sale and contacts, including WhatsApp click-to-chat to 876-512-7421. Room stays link out to thesunnybeachinn.com; room booking is not built.
- Three passes, with distinct names everywhere in the UI:
  - **Family Pass**: J$9,000, **1 to 4 people (hard cap)**, loads 9,000 credits onto ONE shared account and ONE QR code.
  - **Single Day Pass**: J$12,000, 1 person, loads 12,000 credits.
  - **Beach Entry**: J$2,500 per person aged 12+, J$1,500 per child under 12. **Entry only, no credits.** Staff can still top up credits for these guests.
- A 5-step booking wizard: pass, date, people, details, then review and pay. The calendar greys out fully booked dates, and the 200 people/day cap is enforced on the server.
- Checkout with **Pay by card (WiPay)** or **Pay with Lynk**, both with realistic simulated hosted pages and processing, approved and declined states.
- Confirmation page with the QR code (PNG download) and a branded confirmation email with a receipt, the QR, the date, the headcount, what the pass includes, the 5 PM rule and the contacts.
- `/q/<code>` is what a phone camera opens from the QR. It says *"This QR code is not valid until <date>"* before the date and *expired* after it.

**Staff apps (tablet-first, login required)**
- **Gate** (`/staff/gate`): camera scanner (html5-qrcode) plus a manual and handheld-scanner box. Shows the name, pass, headcount, date, status and credits, with a big CHECK IN button. You can link wristbands (one per person on the booking) and deactivate lost bands.
  - **Offline mode**: the tablet caches a signed list of today's valid codes, keeps checking guests in from it, queues those check-ins and syncs them when the connection is back. A **Simulate offline** toggle lets you demo this. Double check-in is prevented both on the tablet and on the server.
- **Outlet POS** (`/staff/pos/marhaba`, `/staff/pos/club-inn-bar`, `/staff/pos/club-inn-night-club`): a menu grid in the venue's palette, the order and its total, then the payment method. Card and Lynk come first and cash is allowed but de-emphasised. **Credits**: scan the QR or wristband, see the name and balance, confirm (blocked if the balance is too low or credits have expired).
- **Top-up** at any outlet: scan, enter an amount, and record how it was paid (card, Lynk or cash). Credits are added at once.

**Admin (`/admin`)**
- **Board**: today's people against the cap, check-ins, sales by outlet and by payment method (credits, card, Lynk, WiPay, cash), top-ups, credits spent against expired, and a calendar of people booked per day. super_admin also gets the credit-expiry panel, including the demo "Run 5:00 PM expiry now" button.
- **Bookings**: search; create manual bookings for WhatsApp or email guest lists, marked *comp* or *paid offline* (they count toward the cap); cancel; resend the email.
- **Accounts**: guest accounts with balance, ledger, linked wristbands and status; credit adjustments and order refunds (both written as new ledger entries).
- **Activity log**: every top-up, charge, sale, refund or adjustment, check-in and wristband link, with staff, outlet, account, amount, method and time. Filterable and exportable as CSV.
- **Menus**: add, edit and hide items, with JMD prices and a USD reference; "reprice from USD" applies the exchange rate.
- **Staff**: create, edit and deactivate staff logins.
- **Wristbands**: generate codes, print a sheet of unlinked codes as QR codes, deactivate bands.
- **Emails**: the outbox. When `RESEND_API_KEY` is not set, every confirmation email is stored here so you can open it.
- **Settings** (super_admin only): prices, credit amounts, daily capacity, credit expiry time, USD to JMD rate, enabled payment providers, payment hold minutes and the booking window.

---

## Architecture

**Stack:** Next.js 15 (App Router, TypeScript strict), React 19, Tailwind CSS v4, PostgreSQL through Prisma 6, zod v4, html5-qrcode, qrcode, Resend. Currency JMD, timezone America/Jamaica.

```
prisma/
  schema.prisma            data model (see below)
  migrations/              SQL migrations, incl. the append-only ledger trigger and CHECK constraints
  seed.ts                  demo data, relative to "today" in Jamaica (WIPES the database first)
src/
  middleware.ts            cookie gate for /staff and /admin (every page/route ALSO re-checks the role)
  app/
    (public)/              patron site: /, /marhaba, /club-inn, /book, /booking/[ref], /q/[code]
    pay/                   simulated hosted payment pages: /pay/wipay/[ref], /pay/lynk/[ref], /pay/error
    staff/                 /staff/login, /staff (home), /staff/gate, /staff/pos/[slug]
    admin/                 board, bookings, accounts, activity, menus, staff, wristbands, emails, settings
    api/                   route handlers (thin: auth + zod validation + call into src/lib)
      checkout, availability, payments/{wipay,lynk,status}, qr/[ref]
      gate/{lookup,checkin,sync,manifest,stats,wristbands/*}
      pos/{menu,lookup,sale,topup,summary}
      admin/*  auth/{login,logout}  cron/expire-credits
  components/              UI (public/, checkout/, staff/, pos/, admin/, brand.tsx)
  lib/                     ALL business and security logic lives here
tests/                     node:test suite (npm test), runs against a separate *_test database
scripts/e2e-demo.mjs       Playwright run of the demo script below (npm run test:e2e)
vercel.json                Vercel Cron for the daily credit expiry
```

### Library modules (`src/lib`)

| Module | Responsibility |
|---|---|
| `db.ts` | Prisma client; `serializableTx()` runs a SERIALIZABLE transaction and retries on serialization failures |
| `env.ts` | Central env access; secrets fall back to dev values **only** outside production |
| `time.ts` | Jamaica calendar dates (`jmDateString`, `addDays`, `creditExpiryInstant`, formatting) |
| `money.ts` | `formatJmd`, `formatUsdCents`, `usdCentsToJmd` (USD x rate, rounded to the nearest 10) |
| `settings.ts` | The singleton `Settings` row (prices, credits, cap, expiry time, rate, providers) |
| `passes.ts` | Pass names, `quotePass()` (validates the headcount and computes price and credits on the **server**), `passIncludes()` |
| `business.ts` | The real business details (contacts, amenities, nearby). The only place they are written |
| `tokens.ts` / `tokens-shared.ts` | QR and wristband code generation and HMAC verification (server); shape parsing and hashing (client-safe) |
| `session.ts` / `auth.ts` / `roles.ts` | Signed session cookie (JWT HS256), `requireUser(roles)`, password hashing, role helpers and outlet scoping |
| `api.ts` / `client.ts` | `route()` error wrapper, zod `parseJson`, `assertSameOrigin`; browser `api()` fetch helper (sends `x-device-id`) |
| `ratelimit.ts` | Fixed-window rate limiter stored in Postgres (works on serverless) |
| `scan.ts` | `resolveScan()`: **every** scan is verified, rate-limited, looked up in the DB, checked against the rules and logged |
| `gate.ts` | `checkInAccount`, `linkWristband`, `deactivateWristband`, the signed offline manifest |
| `ledger.ts` | Append-only ledger: `appendLedger`, `getBalance` (always derived), `lockAccount` |
| `capacity.ts` | People per day, per-date advisory lock, `assertCapacity` |
| `bookings.ts` | `startCheckout`, `applyPaymentResult` (idempotent), `createManualBooking`, `cancelBooking` |
| `sales.ts` | `recordSale` (credits / card / Lynk / cash), `topUp`, `adjustCredits`, `refundOrder` |
| `expiry.ts` | `runCreditExpiry()`: the 5 PM job (idempotent) |
| `email.ts` | Branded confirmation email; Resend or the EmailLog outbox |
| `payments/*` | `PaymentProvider` interface, registry, simulated WiPay and Lynk |
| `reports.ts` | Board and report queries (scoped to the outlet for outlet managers) |

### Data model (`prisma/schema.prisma`)

- **Settings** (one row): prices, credits per pass, `dailyCapacity` (200), `creditExpiryTime` ("17:00"), `usdToJmdRate` (160), `enabledProviders`, `holdMinutes`, `bookingWindowDays`.
- **Booking**: pass type, visit date, headcount (Beach Entry also stores adults and children), contact details, amount, credits, status (`pending_payment` → `confirmed` / `payment_failed` / `cancelled`), source (`online` / `comp` / `paid_offline`).
- **Account**: one per confirmed booking. It holds the opaque QR `token`, its `tokenHash`, and a status of `pending` → `checked_in` → `expired`. **It has no balance column.**
- **Wristband**: a pre-printed code, optionally linked to an account, which can be deactivated.
- **LedgerEntry**: **append-only** signed amounts: `purchase` (+), `top_up` (+), `charge` (−), `expiry` (−), `adjustment` (±). It also stores the outlet, staff, payment and order, plus an optional unique `dedupeKey` for idempotency (`purchase:<bookingId>`, `expiry:<accountId>` (later expiries of credits that arrived afterwards: `expiry:<accountId>:<n>`), `refund:<orderId>`, `expiry:refund:<orderId>`).
- **Order** / **OrderItem**: POS sales; prices are copied from the menu at the time of sale.
- **Payment**: every movement of money, online or in person, with `method`, `provider`, `providerRef` and `status`.
- **SimTransaction**: state held by the simulated providers (a stand-in for WiPay's and Lynk's own servers).
- **ScanLog**: every scan attempt, valid or not: action, result, staff, device, outlet or location, IP and time.
- **ActivityLog**: an audit trail of staff actions (with a unique `idempotencyKey` for offline gate events).
- **EmailLog**: the email outbox. **RateLimit**: limiter windows.

### Ledger: balances are derived, never stored

A balance is always `SUM(amount)` over the account's ledger entries. A Postgres trigger rejects every `UPDATE` and `DELETE` on `LedgerEntry`, and a CHECK constraint enforces the sign for each entry type. Refunds and corrections are new `adjustment` entries; the original charge is never edited. Other CHECK constraints enforce a Family Pass headcount of 1 to 4, a Single Day Pass of exactly 1, and Beach Entry adults + children = headcount.

### Capacity and concurrency

- `startCheckout` and `createManualBooking` run in a **serializable transaction**. Inside it they take a **per-date Postgres advisory lock** (`pg_advisory_xact_lock(hashtext('capacity:<date>'))`) and then re-count the people booked. Two buyers can't both take the last spots (the race is covered by a test).
- Capacity counts confirmed bookings plus pending bookings with a live payment hold (`holdMinutes`, default 15). If a payment arrives after the hold has lapsed and the date has filled up, the payment is **refunded automatically** and the booking cancelled. The day is never over-booked. Unpaid bookings have a hard payment deadline of hold + 15 minutes: after it the simulated payment pages refuse ("This payment link has expired"), the booking page offers **Book again**, admin lists show **Expired (unpaid)**, and a payment that still lands late is only honoured if today's price and credits for that pass are identical and the date has room (otherwise it is refunded and the booking cancelled). Unpaid holds may take at most 25% of a day's capacity at once (min. 20 people), so throwaway checkouts can't sell a date out.
- Credit charges and top-ups lock the account row (`SELECT … FOR UPDATE`) inside a serializable transaction. They re-check the status, date, expiry time, wristband state and balance before writing the entry, so parallel charges can't overdraw.
- Check-in is a conditional update (`pending` → `checked_in` only once). An offline event carries a `clientEventId`, stored as a unique idempotency key, so a replayed sync can't check a guest in twice.

### QR codes and wristband security

- A booking QR encodes `https://<app>/q/SBI1.<token>.<sig>`. The token is a **128-bit random** value (base64url); the signature is a truncated **HMAC-SHA256** with `QR_SIGNING_SECRET`. The code holds no personal data and no balance.
- A wristband code is `SBW1.<96-bit id>.<sig>`, signed with a different HMAC domain so a wristband signature can't be reused as a QR signature.
- All validation happens on the server in `resolveScan()`, in this order: HMAC check → DB lookup → rules (cancelled booking, expired after the date, not valid before it, deactivated band, **spending requires checked in**, credits blocked after the expiry time). It is **rate-limited** (120 scans/min per staff member (the client-sent device id is not part of the key); 20/min per IP for public views) and **every attempt is logged** to ScanLog.
- Before check-in the QR does not work at outlets. Wristbands can only be linked to a checked-in account on its visit date, at most one per person on the booking. A deactivated band is rejected everywhere and can't be re-linked.

### Offline gate manifest

- `GET /api/gate/manifest` returns today's valid entries: the **sha256 hashes** of the full signed QR payloads (`SBI1.<token>.<sig>`) and wristband codes (never the codes themselves, and a code with a forged signature never matches) with the name, pass, headcount and status. They are signed with **Ed25519** (key derived from `QR_SIGNING_SECRET`).
- The gate page has the public key built in. The tablet verifies the signature with WebCrypto before it trusts a cached list (stored in `localStorage`), and refuses a list that isn't for today.
- Offline, a scan is hashed in the browser and looked up in the cached list. Check-ins are queued with a `clientEventId` and the tablet's timestamp, and the tablet marks each guest locally so it won't check them in twice. On reconnect the queue syncs through `POST /api/gate/sync`, which reports each event as synced, already synced, or a conflict (already checked in elsewhere).

### Payments

`src/lib/payments/types.ts` defines the provider interface:

```ts
interface PaymentProvider {
  id: "wipay" | "lynk"; label: string; simulated: boolean;
  createPayment(input): Promise<{ providerRef; redirectUrl }>;  // hosted page to send the patron to
  getStatus(providerRef): Promise<"pending" | "succeeded" | "failed" | "refunded">;
  handleWebhook(req: Request): Promise<{ providerRef; paymentId; status } | null>; // null = invalid / forged
  refund(providerRef, amountJmd): Promise<{ ok; message? }>;
}
```

- `payments/registry.ts` maps ids to providers. super_admin switches providers on and off in **Settings** (`enabledProviders`); checkout offers only the enabled ones.
- Every `Payment` row stores the `provider`, the `providerRef` and the `status`. In-person sales and top-ups use the providers `ncb_terminal` (card), `lynk_qr` (Lynk), `cash` and `ledger` (credits).
- `applyPaymentResult()` is **idempotent**. The WiPay redirect callback, the Lynk webhook and status polling can all report the same result; the booking is confirmed, the account created and the credits loaded exactly once, and one email is sent.
- **Simulated WiPay** (`wipay-sim.ts`) follows WiPay's hosted-checkout redirect and callback flow. The patron is sent to a hosted card page; WiPay then redirects to the `response_url` with `status`, `transaction_id`, `order_id`, `total` and `hash`. `handleWebhook` verifies the hash **and** re-reads the provider's own record before trusting anything. The simulator signs with an HMAC over `PAYMENT_SIM_SECRET`; real WiPay uses `md5(transaction_id + total + API_KEY)`.
- **Simulated Lynk** (`lynk-sim.ts`): a request-to-pay screen (QR, or a push to the patron's Lynk phone number), approve or decline in the "app", then a signed webhook (`x-lynk-signature`) to `/api/payments/lynk/webhook`. The page also polls `/api/payments/status`.

**To plug in the real providers:** write `wipay-live.ts` and `lynk-live.ts` implementing `PaymentProvider` against the real APIs, using the `WIPAY_*` and `LYNK_*` env vars. Point them at the existing routes (`/api/payments/wipay/callback` as WiPay's `response_url`, `/api/payments/lynk/webhook`) and register them in `registry.ts` in place of the simulators. Nothing else changes: checkout, `applyPaymentResult`, refunds and reports go through the interface. The simulator-only routes (`/api/payments/wipay/sim-submit`, `/api/payments/lynk/sim-action`) and the `/pay/*` pages already return 404 when `DEMO_MODE=false`, and simulated providers are refused outside demo mode; remove them once the real providers are in.

### Email

`email.ts` builds the branded confirmation, with the QR as an inline image (`cid:`), because many mail clients block `data:` images. With `RESEND_API_KEY` set it sends through Resend; with it unset, the email is written to the **EmailLog outbox** with status `logged`, and you can read it in **Admin > Emails**. Every attempt is logged, including failures. Admins can resend from a booking.

---

## Local setup

Requirements: **Node.js 20+** and **PostgreSQL 14+** (local, Docker, or a Neon dev branch).

```bash
git clone <this repo> && cd Sunnybeachinndemo
cp .env.example .env          # then edit: DATABASE_URL (+ _UNPOOLED), secrets
npm install                   # also runs prisma generate
npx prisma migrate deploy     # creates tables, the ledger trigger and CHECK constraints
npm run db:seed               # demo data (WIPES the database first)
npm run dev                   # http://localhost:3000
```

For a local Postgres both URLs can be the same, e.g. `postgresql://postgres@localhost:5432/sunnybeach`. In development the secrets fall back to built-in dev values if left empty; **production refuses to start without them**.

The seed creates the outlets and menus from the spec, demo staff for every role, and bookings over the next 2 weeks. That includes a fully booked day (200 people, 5 days from today), today's checked-in guests (among them the *Campbell Family* Family Pass with 2 linked wristbands), unchecked bookings for today (*Kemar Reid*, *Simone Clarke*), a mix of WiPay and Lynk payments, and 58 unlinked wristbands. Dates are relative to "today" in Jamaica, so re-seed to refresh the demo.

Useful scripts: `npm run typecheck`, `npm test` (unit and integration tests), `npm run test:e2e` (browser demo run), `npm run db:migrate` (= `prisma migrate deploy`).

---

## Environment variables

| Variable | Required | What it does |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection used by the app. On Vercel Postgres or Neon use the **pooled** URL. |
| `DATABASE_URL_UNPOOLED` | yes | **Direct** (non-pooled) URL, used by Prisma Migrate (`directUrl`). Locally it can equal `DATABASE_URL`. |
| `NEXT_PUBLIC_APP_URL` | recommended | Public base URL, used in QR codes, emails and payment return URLs. Falls back to `VERCEL_PROJECT_PRODUCTION_URL` and then `VERCEL_URL`. **Set it to your final domain before guests get QR codes**, because the URL is printed in every QR. |
| `QR_SIGNING_SECRET` | yes (prod) | HMAC key for booking QR codes and wristband codes; also derives the offline-manifest signing key. Min 16 chars. **Rotating it invalidates every issued QR and printed wristband.** |
| `AUTH_SECRET` | yes (prod) | Signs staff session cookies. Rotating it signs everyone out. |
| `CRON_SECRET` | yes (prod) | Vercel Cron sends `Authorization: Bearer $CRON_SECRET` to `/api/cron/expire-credits`. In production the route refuses to run without it. |
| `PAYMENT_SIM_SECRET` | yes (prod) | Signs the **simulated** WiPay callbacks and Lynk webhooks. Not needed once real providers replace the simulators. |
| `RESEND_API_KEY` | optional | Sends confirmation emails through Resend. Unset means emails go to the outbox (Admin > Emails). |
| `EMAIL_FROM` | with Resend | Sender, e.g. `Sunny Beach Inn <bookings@thesunnybeachinn.com>`. The domain must be verified in Resend. Default: `Sunny Beach Inn <onboarding@resend.dev>` (Resend's test sender). |
| `DEMO_MODE` | optional | Default `true`. Enables the payment **simulators** (the `/pay/wipay` and `/pay/lynk` pages, `/api/payments/*/sim-*` routes and the simulated providers), the "Run 5:00 PM expiry now (demo)" button and test-card hints. With `DEMO_MODE=false` the simulators are switched off (404, and checkout refuses them with "payment provider not configured"), so **wire real WiPay/Lynk providers into `registry.ts` before setting `DEMO_MODE=false`**, otherwise nobody can pay online. |
| `LYNK_MERCHANT_ID`, `LYNK_API_KEY`, `LYNK_WEBHOOK_SECRET`, `LYNK_API_BASE_URL` | future | Placeholders for a real Lynk integration. **Not read** by the simulator. |
| `WIPAY_ACCOUNT_NUMBER`, `WIPAY_API_KEY`, `WIPAY_ENVIRONMENT` (`sandbox`/`live`), `WIPAY_COUNTRY_CODE` (`JM`) | future | Placeholders for a real WiPay integration. **Not read** by the simulator. |

Generate each secret with `openssl rand -base64 32`.

Test-only variable: `TEST_DATABASE_URL` (see [Tests](#tests)). Playwright run: `BASE_URL`, `DEMO_PASSWORD`, `HEADED`, `SLOWMO`, `SHOTS`.

---

## Deploying to Vercel

1. **Push the repo to GitHub** and click **Import Project** in Vercel (framework: Next.js).
2. **Database**: add **Vercel Postgres (Neon)** from the Vercel Storage tab, or create a Neon project. Set `DATABASE_URL` to the pooled connection string and `DATABASE_URL_UNPOOLED` to the direct one. The Vercel/Neon integration usually creates both; if the names differ, add these two names yourself.
3. **Environment variables** (Production, and Preview if you use it): `NEXT_PUBLIC_APP_URL` (your production URL), `QR_SIGNING_SECRET`, `AUTH_SECRET`, `CRON_SECRET`, `PAYMENT_SIM_SECRET`, `DEMO_MODE`, plus `RESEND_API_KEY` and `EMAIL_FROM` if sending real email.
4. **Build command**: nothing to set. Vercel automatically runs the `vercel-build` script in `package.json`:
   ```
   prisma generate && prisma migrate deploy && node scripts/seed-if-empty.mjs && next build
   ```
   Migrations run on every deploy (they use `DATABASE_URL_UNPOOLED`). Install command: the default `npm install`.
5. **Demo data is seeded automatically on the first deploy** (`scripts/seed-if-empty.mjs` seeds only when the database has no Settings row, so later deploys never wipe data). Dates are relative to the day of that first deploy. To reseed deliberately (this **wipes everything**), run from your machine:
   ```bash
   DATABASE_URL="<direct url>" DATABASE_URL_UNPOOLED="<direct url>" npm run db:seed
   ```
   Before real guests use it, sign in as `dibbs@demo` and **change every demo password** in Admin > Staff (or deactivate the demo staff and create real ones).
6. **Resend**: add and verify the sending domain (e.g. `thesunnybeachinn.com`) in Resend by adding its DNS records (SPF/DKIM), then set `EMAIL_FROM` to an address on that domain. Until the domain is verified, Resend only delivers from `onboarding@resend.dev` to your own account address, so leave `RESEND_API_KEY` unset and use the outbox.

### Credit expiry cron

`vercel.json` schedules the expiry job:

```json
{ "crons": [{ "path": "/api/cron/expire-credits", "schedule": "0 22 * * *" }] }
```

Vercel Cron runs in **UTC**. `0 22 * * *` is **17:00 America/Jamaica** (UTC−5, Jamaica has no daylight saving time). Vercel calls the route with `Authorization: Bearer $CRON_SECRET`. The job writes an `expiry` ledger entry for each account with leftover credits (balance re-read under the account lock) and marks accounts from earlier days as `expired`. It is idempotent, so a repeat or overlapping run does nothing extra.

- **The expiry setting and the cron schedule are separate.** Changing *Credit expiry time* in Settings changes when charges are blocked and what the patron is told immediately. The ledger entry, however, is written when the cron runs. If you change the expiry time, **also change the cron schedule** in `vercel.json` (local time + 5 hours, in UTC) and redeploy.
- **Hobby plan limits:** cron jobs on Vercel Hobby run at most once a day, and the invocation time isn't guaranteed to the minute (it can land any time within the hour). That is fine for this job: charges are blocked from 5:00 PM by the clock check in `recordSale` and `topUp` whatever the cron timing, and the job catches up on anything it missed. On Pro, invocations are on time.
- Run it by hand: `curl -H "Authorization: Bearer $CRON_SECRET" https://<app>/api/cron/expire-credits`.

---

## Demo logins

Password for all: **`irie2026`** (sign in at `/staff/login`; there is a small "Staff" link in the site footer).

| Email | Role | Home outlet | Sees |
|---|---|---|---|
| `dibbs@demo` | super_admin (Mrs Dibbs) | – | Everything, incl. Settings and the expiry panel |
| `admin@demo` | admin | – | Gate, all POS outlets, Admin (no Settings) |
| `gate@demo` | gate_staff | – | Gate |
| `marhaba.mgr@demo` | outlet_manager | Marhaba | Marhaba POS, Marhaba menu, Marhaba reports |
| `marhaba@demo` | outlet_staff | Marhaba | Marhaba POS |
| `clubinn.mgr@demo` | outlet_manager | Club Inn Bar | Club Inn Bar POS, menu, reports |
| `clubinn.bar@demo` | outlet_staff | Club Inn Bar | Club Inn Bar POS |
| `clubinn.club@demo` | outlet_staff | Club Inn Night Club | Club Inn Night Club POS |

---

## Test cards and the Lynk simulator

**WiPay (simulated hosted card page)**. The page has one-tap buttons that fill these in:

| Card number | Result |
|---|---|
| `4111 1111 1111 1111` | **Approved** |
| `4000 0000 0000 0002` | **Declined** by the issuer |

Use any future expiry (e.g. `12/29`), any 3-digit CVV and any name. Numbers that fail the Luhn check, and bad expiry or CVV values, are declined as invalid.

**Lynk (simulated)**. The Lynk screen shows a payment QR and a "Send a request to my Lynk" form. Enter any Jamaican mobile number (`876-XXX-XXXX`), then use the yellow **Demo simulator** panel: **Simulate: approve in Lynk app** or **Simulate: decline**. The page notes that Lynk needs a Jamaican Lynk account (TRN).

**In person** (POS and top-ups), nothing is charged by the app. Staff record that the guest paid by card on the NCB terminal, by scanning the outlet's Lynk QR, or in cash. An approval code or reference is optional.

---

## Demo script

The full story, about 10 minutes. Use a phone (or a narrow browser window) for the patron, and a tablet or laptop for staff. `npm run test:e2e` runs exactly this in a headless browser (see [Tests](#tests)).

> Run the demo **before 5:00 PM Jamaica time**. After that, today's credits have already expired and the credit steps are correctly refused. (Or set a later expiry time in Admin > Settings for the demo.)

**1. A tourist buys a Family Pass by card (WiPay)**
1. Open the site `/` (this is what the printed resort QR opens). Scroll through the inn, Marhaba, Club Inn, nearby places and the passes.
2. Tap **Family Pass** (or **Book a pass**). Pick **today** in the calendar. Note the greyed-out, crossed-through **fully booked** day 5 days from now.
3. Set **3 people**. The stepper stops at 4, the Family Pass cap. Enter a name, an email and a phone number.
4. Choose **Pay by card (WiPay)**, tick the credit-expiry box and tap **Pay J$9,000 by card**.
5. On the WiPay page tap the **Approves** test card (4111 1111 1111 1111), then **Pay J$9,000**. You see "Payment approved" and come back to the confirmation page.

**2. The email with the QR**
6. The **confirmation page** shows "You're booked!", the QR code, the receipt (paid by Card (WiPay)), what's included and the 5 PM rule.
7. The email: with `RESEND_API_KEY` set, check the inbox. Otherwise sign in as `admin@demo` (or `dibbs@demo`) and open **Admin > Emails**. The newest entry is the exact email, with the QR.
8. Optional: open the QR link on a phone. On the booked date it shows the pass; for a future date it says "This QR code is not valid until <date>".

**3. Gate check-in (including an offline test)**
9. Sign in as `gate@demo`, open **Gate**. Scan the tourist's QR with the camera, or paste the code (or the `/q/…` URL) into **Type or paste code**. Check the name, the Family Pass, **3 people** and today's date, then tap **CHECK IN**.
10. **Offline test:** you need a second booking for today that hasn't been checked in. Use the seeded *Kemar Reid* or *Simone Clarke* (Admin > Bookings), or buy a Single Day Pass with **Lynk** as in step 1. The offline list must have loaded **after** that booking was made (reload the gate page if needed). Then:
    - Tap **Simulate offline**. The status turns **● OFFLINE**.
    - Scan the second guest's QR. The result comes from the **cached, signature-checked list** ("VALID TODAY · OFFLINE"). Tap **CHECK IN (OFFLINE)**. It shows **QUEUED — WILL SYNC** and **QUEUE 1**.
    - Scanning the same guest again shows "ALREADY CHECKED IN (OFFLINE)": no double check-in.
    - Tap **Simulating offline · tap to go online**. The queue syncs by itself (or tap **Sync now**), and **Offline check-ins** shows **SYNCED**.

**4. Link wristbands**
11. Print stand-in wristbands: **Admin > Wristbands > Print** shows unlinked codes as QR codes.
12. At the gate, scan the tourist's QR again and tap **Link wristbands (3 left)**. Optionally type a label ("Mom", "Kid 1"), then scan a wristband. Link a second one. The panel shows **2 / 3 linked**. Every band draws on the same balance. Use **Deactivate (lost)** to show how a lost band is turned off.

**5. Hummus and a Dragon at Marhaba, on credits**
13. Sign in as `marhaba@demo` and open the **Marhaba** till. Tap **Hummus** (J$2,080) and, under *Beer*, **Dragon** (J$1,200). The total is **J$3,280**. Tap **Charge**, then **CREDITS**, and scan one of the wristbands. You see the name, the J$9,000 balance and the balance after. **Confirm**. The balance is now **J$5,720**.
14. Optional: a guest who hasn't been checked in is refused ("Not checked in at the gate yet"), as is an order bigger than the balance.

**6. Lynk top-up at Club Inn Bar**
15. Sign in as `clubinn.bar@demo` and open the **Club Inn Bar** till (black and neon, 18+ notice). Tap **Top-up**, scan the other wristband, enter **5,000**, choose **Lynk** (the guest scans the outlet's Lynk QR) and confirm. The screen shows **CREDITS ADDED** and a balance of **J$10,720**.

**7. The 5 PM expiry on the admin board**
16. Sign in as `dibbs@demo` and open **Admin** (the board). It shows today's people against the 200 cap, check-ins, sales by outlet and by method, and top-ups.
17. In **Credit expiry**, tap **Run 5:00 PM expiry now (demo)** and confirm. It reports "Expired N credits on M accounts". The **Credits spent vs expired** panel now shows today's **expired** credits, and the panel says "Today's expiry has run". In production the Vercel Cron does this at 5:00 PM.
18. Back at the Marhaba till, a credits charge on the family's wristband is now refused, while card, Lynk or cash still work for evening sales. **Admin > Activity** shows every step above with the staff member, outlet, amount, method and time, and you can export it as CSV.

---

## Roles and permissions

Every page and API route checks the session **and the role on the server** (`requirePageUser` / `requireUser`). The middleware is only the first line of defence. Outlet staff and managers are limited to their own outlet (`canUseOutlet`, `canManageMenu`).

| Capability | super_admin | admin | outlet_manager | gate_staff | outlet_staff |
|---|:-:|:-:|:-:|:-:|:-:|
| Gate: scan, check in, offline mode, link and deactivate wristbands | ✓ | ✓ | – | ✓ | – |
| POS sell and top-up | all outlets | all outlets | own outlet | – | own outlet |
| Admin board and reports | all | all | own outlet only | – | – |
| Activity log and CSV export | all | all | own outlet only | – | – |
| Menu editor (items, prices, hide) | all outlets | all outlets | own outlet | – | – |
| Reprice menu from USD rate | ✓ | ✓ | – | – | – |
| Bookings (search, manual comp / paid-offline, cancel, resend email) | ✓ | ✓ | – | – | – |
| Guest accounts, credit adjustments, refunds | ✓ | ✓ | – | – | – |
| Staff accounts | all roles | outlet_manager, gate_staff, outlet_staff | – | – | – |
| Wristbands (generate, print, deactivate) | ✓ | ✓ | – | – | – |
| Email outbox | ✓ | ✓ | – | – | – |
| Settings (prices, credits, cap, expiry time, rate, providers) | ✓ | – | – | – | – |
| Run credit expiry now | ✓ | – | – | – | – |

---

## Tests

### Unit and integration tests: `npm test`

```bash
npm test
```

`tests/run.mjs` keeps the demo data safe:
1. It uses `TEST_DATABASE_URL` if that is set. Otherwise it takes `DATABASE_URL` (from the environment or `.env`) and appends `_test` to the database name, e.g. `…/sunnybeach` → `…/sunnybeach_test`. It refuses to run against any database whose name doesn't end in `_test`.
2. It creates that database if it's missing (by connecting to the server's `postgres` database; your user needs `CREATEDB`, or create it yourself: `createdb sunnybeach_test`).
3. It runs `prisma migrate deploy` against it.
4. It runs `tests/*.test.ts` with `node:test` through `tsx`, one file at a time. **Each file wipes the test database** and builds its own fixture. Emails always go to the outbox (`RESEND_API_KEY` is blanked).

Pass extra flags through, e.g. `npm test -- --test-name-pattern=capacity`.

What is covered (49 tests):

| File | Covers |
|---|---|
| `tokens.test.ts` | QR: 128-bit token, valid HMAC, URL form, forged signature, wrong formats; wristband codes valid and forged; QR and wristband signatures can't be swapped; browser-side hashes match the offline manifest |
| `passes.test.ts` | Pass names; Family Pass 1–4 accepted, 5+/0/fractional rejected; Single Day Pass = 1; Beach Entry adult/child prices and no credits; prices come from settings |
| `capacity.test.ts` | **Race:** 10 concurrent checkouts for the last 4 spots → exactly 4 succeed; concurrent Family Passes; mixed sizes never exceed the cap; lapsed holds free their spots; manual bookings respect the cap |
| `ledger.test.ts` | Ledger **append-only** (UPDATE and DELETE rejected by the DB) and sign CHECKs; credits sale before check-in rejected; insufficient funds rejected; Hummus + Dragon reduces the derived balance; outlet scoping; **10 concurrent charges can't overdraw**; QR + wristband share one balance; **credits rejected after the expiry time** (sale and top-up) while card, Lynk and cash still work; top-up validation; refunds |
| `expiry.test.ts` | Nothing expires before the time; one expiry entry per account, and a **second run is a no-op**; **concurrent runs** still write one entry; past visits are marked expired |
| `gate.test.ts` | **Concurrent check-ins** → exactly one; the **same clientEventId** synced twice → duplicate; check-in only on the date ("not valid until …"); cancelled bookings; forged codes logged; scan rate limit; **wristband limit = headcount**, **deactivated band rejected**, replacement band; concurrent links; Ed25519 manifest verifies, holds hashes only and covers only today |
| `payments.test.ts` | Checkout input validation; **WiPay tampered hash, amount, order or missing hash → `handleWebhook` returns null, nothing changes**; a declined card can't be turned into a success; **`applyPaymentResult` is idempotent** (5 calls, some concurrent → one account, one purchase entry, one email); Lynk webhook signature; a late payment on a sold-out date is auto-refunded |

Notes: concurrency tests trigger Postgres serialization retries, and Prisma prints those as `prisma:error … write conflict` lines. That is expected: the retries are the mechanism being tested. The fixture uses a 23:59 credit expiry so the suite works at any time of day, except in the minute before midnight in Jamaica. Lib modules import `HttpError` from `src/lib/http-error.ts` (not `auth.ts`), so the suite needs no `next/*` shims.

### Browser end-to-end demo run: `npm run test:e2e`

```bash
npm run dev            # or any running deployment with the seeded data and DEMO_MODE on
BASE_URL=http://localhost:3000 npm run test:e2e
```

`scripts/e2e-demo.mjs` drives Chromium through the [demo script](#demo-script) and prints PASS or FAIL for each step. It decodes the booking QR from the confirmation page and the wristband codes from the print sheet with the same html5-qrcode decoder the scanners use. It needs Playwright with Chromium installed (`npm i -D playwright && npx playwright install chromium` if it isn't available). **It changes the target database** (new bookings and sales, and it expires today's credits), so run it against a scratch or demo database. Re-seed afterwards for a fresh demo. Run it before today's expiry time; step 0 checks this.

---

## Assumptions / owner to confirm

- **USD → JMD rate = 160** (`USD_TO_JMD_RATE`, Settings). Marhaba's menu prices are USD; JMD prices are seeded as USD × 160, rounded to the nearest J$10 (e.g. Hummus US$13 → J$2,080, Dragon US$7.50 → J$1,200). Change the rate in Settings, then use **Reprice from USD** in Admin > Menus.
- **Pass prices and credits** (Family J$9,000 / 9,000 credits, Single Day J$12,000 / 12,000 credits, Beach Entry J$2,500 / J$1,500 under 12) are still being confirmed with the owner. All are editable in Settings.
- **Capacity 200 people/day** and **credit expiry 5:00 PM** are as specified. Both are editable; see the cron note above for the expiry time.
- **Wristbands** are assumed to be pre-printed with a **QR code** of the signed random ID (`SBW1.…`), which the same camera scanners read. Admin > Wristbands > Print produces stand-ins. If the real bands use a different barcode format, only `tokens.ts` and the print sheet need to change.
- **Payment holds**: a patron's spots are held for 15 minutes while they pay (Settings).
- **Booking window**: online bookings up to 60 days ahead (Settings). Beach Entry online bookings are capped at 20 people each (larger groups go through WhatsApp and are entered as manual bookings).
- **Club Inn night club entry** isn't sold here: the site says "WhatsApp us for tonight's rate", as specified.
- **Menus**: only the items in the spec are seeded. Managers add the rest in the menu editor.
- **In-person card and Lynk** payments are recorded by staff, not processed by the app (no terminal integration).
- **Emails** are sent from `EMAIL_FROM`; the sending domain must be verified in Resend.
- **Payments are simulated.** Real WiPay and Lynk accounts and API credentials are needed to go live.

---

## Replacing placeholder photos

There are no real photos yet. The site uses tasteful SVG placeholders with descriptive alt text in **`/public/images`**:

| Key in `src/lib/images.ts` | File | Shows |
|---|---|---|
| `beachPier` | `beach-pier.svg` | Private beach with loungers and the pier |
| `terrace` | `terrace.svg` | Tiled waterfront terrace |
| `marhabaDining` | `marhaba-dining.svg` | Marhaba dining room under string lights |
| `clubInnBar` | `club-inn-bar.svg` | Club Inn bar shelves |
| `tennis` | `tennis-court.svg` | Red-clay tennis court |
| `gamesRoom` | `games-room.svg` | Games room with a pool table |
| `lobby` | `lobby-lounge.svg` | Lobby lounge |

To use real photos:
1. Put them in `public/images/` (e.g. `beach-pier.jpg`, about 1600 px wide, compressed).
2. In `src/lib/images.ts`, change each `src` to the new file (and update the `alt` text if the photo shows something different).

Every page reads images from `IMAGES`, so nothing else needs editing. The pages use plain `<img>` tags; you can switch to `next/image` once all the images are JPG or PNG.
