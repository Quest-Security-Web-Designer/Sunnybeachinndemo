# Sunny Beach Inn — beach pass flow (concept demo)

The whole flow in one small app: **buy → pay with Lynk → QR → gate → hand out inclusions → admin**.

| Pass | Price | On the QR |
|---|---|---|
| Beach Entry (adult) | J$2,500 | nothing (entry only) |
| Beach Entry (child) | J$1,500 | nothing (entry only) |
| Beach Day Pass | J$7,500 per person | chair, umbrella, small plate, drink (each) |
| Beach Family | J$9,000 for 3–4 people | 2 chairs |
| Extra chair add-on | J$600 each | extra chair |

Anything else the guest wants is paid on the day. No credits.

## Demo script
1. `/` — choose a pass, people, date → **Pay with Lynk** (simulated: Approve / Decline).
2. Approve → ticket page with the QR and what's on it.
3. `/staff/login` as **Gate** (`gate2026`) → scan/paste the QR → **Check in** (can't admit more than the ticket covers, can't pass 200 on site, wrong day / unpaid refused) and **Record leaving** (security logs exits for capacity).
4. Sign in as **Service** (`serve2026`) → scan the same QR → **Give chair / umbrella / small plate / drink** — each can only be given as many times as was paid for; guest must be checked in.
5. Sign in as **Admin** (`dibbs2026`) → sales, people on the beach vs 200, arrivals, inclusions used/owed, every ticket and an activity log.

Passwords can be changed with env vars `GATE_PASSWORD`, `SERVICE_PASSWORD`, `ADMIN_PASSWORD`.

## Not yet real
- **Lynk**: the payment page is a stand-in until the Lynk merchant account is approved (needs business TRN + company docs).
- **Cloudbeds**: room bookings stay in Cloudbeds; this demo covers the beach/day side only.

## Tech
Next.js 15 + Postgres (`pg`). Tables `flow_ticket`, `flow_item`, `flow_event` are created automatically on first request. Env: `DATABASE_URL`, `AUTH_SECRET`.
