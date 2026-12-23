# Phase 11D — Landlord subscription checkout

This change is staged for development. Keep live payment and invoice flags off.

## Checkout

The Subscription page reads the current or latest invoice and its most recent attempt. Only an authorized owner or admin can request a prompt. The landlord reviews the phone number, recipient and full outstanding amount. The service checks the invoice, the authoritative balance and the configured Meridian destination. It allows up to five new requests per organization and per actor in ten minutes. Rent and landlord usage charges remain separate.

A single transaction reserves and claims the attempt. Reusing a request key with identical inputs returns the original attempt without dispatching again. A pending or uncertain attempt blocks a replacement. An explicit rejection permits a new request. Page reloads and automatic checks only read status. The page checks up to 12 times at five-second intervals, then offers manual refresh. The initial provider response cannot mark the invoice paid. Phase 11C handles verification and settlement.

## Staging dependencies

Apply phase11d.sql after phase11c.sql in an isolated environment. Coordinate the payment settings function, subscription webhook and frontend release. The two checkout RPCs are service-only.

- The database needs a verified active Meridian destination, a settlement audit actor, and the initial_invoice_enabled and subscription_payment_enabled settings.
- The function checks DWELLIO_SUBSCRIPTION_INVOICE_ENABLED and DWELLIO_SUBSCRIPTION_PAYMENT_ENABLED. Both must be true to send a prompt.
- Keep MERIDIAN_PALPLUSS_API_KEY and MERIDIAN_PALPLUSS_WEBHOOK_SECRET server-side. MERIDIAN_PALPLUSS_CALLBACK_URL must match the Supabase project URL followed by /functions/v1/dwellio-subscription-webhook. Verify webhook delivery separately.

Checkout currently accepts whole KES 1–150,000 on the invoice start date in Nairobi. Later dates require review. Before live use, complete delayed-payment recovery and reconciliation, confirm billing dates and renewals, and test actual provider responses, concurrent sessions and the interactive checkout in staging.

## Local regression checks

Run from the repository root with root and database test dependencies installed.

```sh
npm run build
node supabase/dwellio_v2/tests/phase11b_db.mjs --settlement --checkout
node supabase/dwellio_v2/tests/phase11d_render.mjs
```

The database suite uses synthetic records in PGlite. The React test renders every checkout state without a payment provider. Neither test initiates an M-Pesa prompt.
