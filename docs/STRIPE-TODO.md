# Stripe — paused, to do before real payments go live

Unverified findings from a partial review (review was paused before verification):

- **High:** A guest who pays but never comes back to the site keeps a pending ticket (charged, no pass). Fix: Stripe webhook (`checkout.session.completed`) + admin "Check payment" sweep.
- **Medium:** A late payment confirmation skips the capacity check and can overbook the day.
- **Medium:** Paid-but-amount-mismatch takes the money with no ticket, and admin has no action to resolve it (needs refund/issue-anyway button).
- **Low:** A checkout started just before 4 PM can be paid after entry closes, issuing an unusable ticket for today.
- **Low:** Admin people counts include old J$ test rows while revenue excludes them.
- **Low:** When `PUBLIC_BASE_URL` is unset, success/cancel URLs come from request host headers — set `PUBLIC_BASE_URL=https://sunny-beach-inn-demo.vercel.app` in Vercel.

Setup still needed: restricted key (Checkout Sessions: Write) from the Stripe account linked in Cloudbeds (`…JvJ7B79`), saved in Vercel as `STRIPE_SECRET_KEY` (Production, Sensitive).
