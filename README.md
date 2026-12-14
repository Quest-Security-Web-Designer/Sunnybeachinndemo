# Sunny Beach Inn — beach passes

Guests book beach passes on **passes.thesunnybeachinn.com** and pay on the hotel's **Cloudbeds booking engine** (the same one used for rooms). Staff scan the QR at the gate and hand out what's included. Our app never charges a card.

| Pass (ours) | Cloudbeds package (room type "Day Pass") | Price | On the QR |
|---|---|---|---|
| Beach Entry | Beach Escape × 1 per person | US$16 (J$2,500) per person, children too | entry only |
| Beach Day Pass | Sunny Experience × 1 per person | US$48 (J$7,500) per person | lounger, umbrella, small plate, drink (each) |
| Beach Family | Family Escape × 1 for the group | US$58 (J$9,000) for 3–4 people | 2 loungers |

## How a booking works
1. `/` — the guest picks a pass, the number of people (Entry / Day Pass 1–17, Family 3–4) and a day (next 6 weeks). Days are greyed out when they can't take the group (people already counted for that day + this group > capacity, default 200) and today is greyed out after 4 PM Jamaica time. Guests never see capacity numbers.
2. **Continue** re-checks the 4 PM cut-off and capacity on the server, then shows the "Almost done" panel: a summary (including "Refunds: Non-refundable"), what to tap on the Cloudbeds page, and **Continue to secure payment**, which opens the booking engine (same tab) with the date preselected, `room_type=DAY` and `rate_plan=<the package's private rate plan name>` (`RATE_PLAN_NAME` in `src/lib/booking.ts`). The booking engine then shows only the guest's package, so they just tap Add and pay. If a package is renamed in Cloudbeds (Rate Plan Name (Private)), update `RATE_PLAN_NAME`. Nothing is saved on our side at this point.
   The three Day Pass packages use Cloudbeds' "Strict non-refundable" policy (100% charged at booking, no refunds), matching "All beach passes are non-refundable" on our pages.
3. The guest books and pays on Cloudbeds. A Cloudbeds webhook (and the background sync) imports the reservation: one ticket per Day Pass unit (a Family Escape unit is one ticket for 4).
4. **Paid gate**: a ticket is `paid` only when `getReservation` shows status `confirmed`/`checked_in`, balance 0 and `balanceDetailed.paid >= grandTotal > 0`. Until then it is `pending`: it holds its spot, gets no email, and the gate refuses it. Later syncs/webhooks re-check; when it becomes paid the guest is emailed the receipt + QR once.
5. Cancelled / no-show reservations (or removed rooms) release their tickets, unless the guest was already admitted (then Admin gets an alert).

Staff, kitchen and admin screens (`/staff`, `/kitchen`, `/admin`) are unchanged. `/pay/[id]` (the old payment simulator) returns 404 unless `ALLOW_SIMULATOR=1` (local testing only).

## Environment
| Variable | What it does |
|---|---|
| `DATABASE_URL` | Postgres. Tables are created/migrated automatically. |
| `CLOUDBEDS_API_KEY` | Cloudbeds API key (read access to reservations; the app only sends GET requests). Optional `CLOUDBEDS_PROPERTY_ID` (default 240736962195648). |
| `CLOUDBEDS_WEBHOOK_SECRET` | Shared secret Cloudbeds sends in the `X-SBI-Webhook` header. Unset = webhook endpoint answers 503. |
| `OPS_PASSWORD` | Staff password for /staff, /admin, /kitchen and /api/live (browser login prompt, any username). Unset = those pages are locked. |
| `RESEND_API_KEY`, `RESEND_FROM` | Receipt + QR emails (off unless both are set). Optional `RESEND_REPLY_TO`. |
| `PUBLIC_BASE_URL` | e.g. `https://passes.thesunnybeachinn.com` — used for the pass link in emails. |
| `CRON_SECRET` | Protects the daily backstop sync `/api/cron/cloudbeds` (Vercel sends `Authorization: Bearer …`). |
| `CANONICAL_HOST` | Optional: redirect page visits on `*.vercel.app` to this host. |

## Cloudbeds webhooks
Endpoint: `POST /api/cloudbeds/webhook` (header `X-SBI-Webhook: <CLOUDBEDS_WEBHOOK_SECRET>`, JSON or form body with `reservationID` and `propertyID`). It answers 200 at once and re-imports that reservation in the background (1–2 read-only Cloudbeds calls). Other properties are ignored. Safe to receive twice.

Register / inspect with the script (keys come from the environment and are never printed):

```sh
export CLOUDBEDS_API_KEY=… CLOUDBEDS_WEBHOOK_SECRET=…
node scripts/cloudbeds-webhooks.mjs list
node scripts/cloudbeds-webhooks.mjs register https://passes.thesunnybeachinn.com/api/cloudbeds/webhook
node scripts/cloudbeds-webhooks.mjs delete   https://passes.thesunnybeachinn.com/api/cloudbeds/webhook
```
`register` subscribes `reservation/created` and `reservation/status_changed` (replacing older subscriptions for the same URL).

## Background sync (backstop)
Besides webhooks, the import runs by itself at most every 10 minutes when the booking form, Staff or Admin is used (never holds a page up more than ~4 s), Admin has "Sync Cloudbeds now", and `vercel.json` runs `/api/cron/cloudbeds` daily (full re-check of the next 60 days).

## Going live on passes.thesunnybeachinn.com
- DNS (GoDaddy): CNAME `passes` → `9b131aaa00de8c09.vercel-dns-017.com` (domain already attached in Vercel).
- QR codes: `share/exit-sign-checkout-qr-passes.png` (→ `/leave`) and `share/scan-me-passes.png` (→ home page).

## Tech
Next.js 15 (App Router) + Postgres (`pg`), plain CSS. Guest pages use `src/app/patron.css` (the hotel website's fonts and colours); staff pages use `globals.css`.
