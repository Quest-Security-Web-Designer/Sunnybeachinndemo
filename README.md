# Sunny Beach Inn — beach pass flow (concept demo)

The whole flow in one small app: **buy → pay with Lynk → QR → gate → hand out inclusions → admin**.

| Pass | Price | On the QR |
|---|---|---|
| Beach Entry (adult) | J$2,500 | nothing (entry only) |
| Beach Entry (child) | J$1,500 | nothing (entry only) |
| Beach Day Pass | J$7,500 per person | lounger, umbrella, small plate, drink (each) |
| Beach Family | J$9,000 for 3–4 people | 2 loungers |

Anything else the guest wants is paid on the day. No credits.

## Demo script
1. `/` — choose a pass, people, date → **Pay with Lynk** (simulated: Approve / Decline).
2. Approve → ticket page with the QR and what's on it.
3. `/staff` (signed in as Security Guard 1, no password) → scan/paste the QR → **Check in** (can't admit more than the ticket covers, can't pass 200 on site, wrong day / unpaid refused) and **Record leaving** (security logs exits for capacity).
4. Same screen → scan the same QR → **Give lounger / umbrella / small plate / drink** — each can only be given as many times as was paid for; guest must be checked in.
5. `/admin` (signed in as Mrs Dibbs, no password) → sales, people on the beach vs 200, arrivals, inclusions used/owed, every ticket and an activity log.

Logins are switched off for the demo: Staff opens as Security Guard 1, Admin as Mrs Dibbs.

## Not yet real
- **Lynk**: the payment page is a stand-in until the Lynk merchant account is approved (needs business TRN + company docs).
- **Cloudbeds**: room bookings stay in Cloudbeds. Cloudbeds **Day Pass** bookings are imported (read-only) as tickets so the gate can admit them and the 200/day cap covers both sites — see below.

## Going live on passes.thesunnybeachinn.com
- **DNS (GoDaddy)**: add a CNAME record, name `passes` → `9b131aaa00de8c09.vercel-dns-017.com` (the domain is already attached in Vercel).
- **`PUBLIC_BASE_URL`** = `https://passes.thesunnybeachinn.com` — used for links that leave the app (Stripe return URLs, the pass link in receipt emails). If unset, Stripe uses the request host; emails use `CANONICAL_HOST` or Vercel's production domain, never the request host.
- **`CANONICAL_HOST`** = `passes.thesunnybeachinn.com` — optional; when set, page visits on a `*.vercel.app` address get a 308 redirect to this host (API calls, server actions and static files are never redirected). Set it only once DNS is live.
- New QR codes: `share/exit-sign-checkout-qr-passes.png` (→ `/leave`) and `share/scan-me-passes.png` (→ home page). The old `share/exit-sign-checkout-qr.png` still points at `sunny-beach-inn-demo.vercel.app/leave`; with `CANONICAL_HOST` set it will redirect to the new address.

## Receipt emails
- Off unless **`RESEND_API_KEY`** and **`RESEND_FROM`** are set (optional `RESEND_REPLY_TO`). Sent for Stripe-paid orders and confirmed Cloudbeds imports. Simulated payments send no email unless `EMAIL_SIMULATED=1` (testing only, never on a public site).

## Cloudbeds Day Pass import
- **`CLOUDBEDS_API_KEY`** (read access is enough; the app only sends GET requests). Optional `CLOUDBEDS_PROPERTY_ID` (default 240736962195648). Unset = no import, but the hold-back still applies (Cloudbeds sells either way); switch it off in Admin.
- Syncs by itself at most every 10 minutes when the booking form, Staff or Admin is used (never holds a page up more than ~4 s); Admin has "Sync Cloudbeds now". Daily backstop: `vercel.json` cron → `/api/cron/cloudbeds`, which needs **`CRON_SECRET`** (Vercel sends it as `Authorization: Bearer …`).
- Our site keeps back what Cloudbeds could still sell that day (unsold Family units × 4 + other unsold units × "people per other unit", default 1; set in Admin, default 17 / 10 units). Each Day Pass room is matched on its Cloudbeds sub-reservation; a room removed from a reservation releases its ticket. `not_confirmed` reservations are held but only emailed once confirmed. Cloudbeds sales are always imported, even over the cap; Admin shows an alert when that happens.

## Tech
Next.js 15 + Postgres (`pg`). Tables `flow_ticket`, `flow_item`, `flow_event` are created automatically on first request. Env: `DATABASE_URL`, `AUTH_SECRET`.
