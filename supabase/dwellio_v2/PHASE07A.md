# Phase 07A — Actual landlord transaction usage

Status: staged only. Apply after Phase 06C. Do not enable or deploy to production until staging rehearsal, provider confirmation, and statement/reconciliation controls are complete.

## Billing policy

- Tenant rent continues to go straight to the landlord's approved Paybill/Till and settle outstanding rent oldest-first. This migration does not write tenant payments, invoice balances, profiles, or Auth records.
- Meridian's PalPluss service wallet pays for the integration. Record actual provider service-wallet STK charges and refunds separately from rent and from the forthcoming SaaS subscription ledger.
- No markup or provider rate is assumed. The provisional net is actual attributed charges less refunds, in KES. A refund dated in a later month is a credit in that month. A negative net is not a payment request.
- No statements are issued, landlord collections triggered, wallet top-ups started, or balance deductions made in 07A.

## Provider evidence and guarded import

Official wallet API: https://docs.palpluss.com/api-reference/account/wallet-history

The operator-only Edge action fetches one page from the fixed `GET /v1/wallets/history?wallet=service&limit=100` endpoint using the configured **live** API key. Only a page cursor may be supplied by a browser. Charge/refund entries are validated against wallet, ID, category, direction, KES amount, timestamp and transaction ID. Matching uses the unique provider transaction ID already recorded by the existing verified STK workflow. Never match by customer phone, amount, or the PalPluss account/tenant identifier.

Repeated entry IDs are idempotent; changing previously imported evidence aborts the page. Non-live attempts, pending/review attempts, unrecognized charge types, unidentified transactions, and refund totals exceeding recorded charges cannot add to a landlord's provisional total. A later verified attempt or debit can resolve previously held evidence. There are no browser grants to the private evidence table/view or RPCs. The Edge verifies Auth and checks operator access before provider calls; organization-owner/admin preview checks membership independently in SQL.

The current provider documentation identifies service-wallet entries with `transactionId`, `entryType`, `category`, and `direction` but does not establish a complete STK refund-type enum. We recognize explicit STK_FEE debits and service-wallet refund credits linked to those same verified transaction IDs. Confirm live response schema, directions, refund semantics, and pagination in a controlled staging verification before enabling the import. Unknown charge types are held, not silently ignored. Do not enable with a test API key or mix multiple Meridian provider accounts in a single import.

## API (existing dwellio-payment-settings function)

- `access`: returns `usage_import_enabled` independently of registration.
- `usage_import`: operator only; optional `cursor` string or null. Returns inserted/duplicate counts and `next_cursor`. Use next cursor until null, then restart from newest page on the next reconciliation run. If a page fails, retry the same page after review; never skip it.
- `usage_review`: operator only; attribution counts and up to 100 outstanding review entries.
- `usage_preview`: organization owner/admin only; `organization_id`, `month` as YYYY-MM-01. Returns provisional charges, refunds, net and held/attributed entry counts using Nairobi calendar months.
- Set `PALPLUSS_USAGE_IMPORT_ENABLED=true` only after staging validation, with the live server-side `PALPLUSS_API_KEY`. Default disabled. No new public secrets.

The preview is **not a finalized bill**: imports are operator-driven, pagination may be incomplete, unseen provider entries may exist, and no month-closing/coverage checkpoint exists yet. Phase 07B must add complete reconciliation evidence, immutable statements/credits, and the landlord interface before any usage collection can be enabled. Subscription pricing and any fee markup require a separately agreed business policy.

## Tests

```bash
cd supabase/dwellio_v2/tests && npm ci && node phase07a_db.mjs
# From repository root (Node 24):
node --experimental-transform-types --test supabase/functions/_shared/palpluss_usage_test.ts
```

Isolated PGlite synthetic database with all migrations through 07A; injected/mock provider transport only. No real endpoint calls or production database writes.
