# Phase 11A — Dwellio plan catalogue and initial invoice preparation

Staged after Phase 10. No production change, seeded prices, STK push, charge, automatic access enforcement, or new receipts.

## Publication and landlord flow

- The Phase 10 fixed monthly KES plan versions remain immutable. The new private product-scoped offer record identifies the explicitly offered version per plan code. A published version alone is not automatically available to the customer. Only the database owner can currently call the existing publish_plan function and the new set_plan_offer function; dedicated Meridian administration follows in Phase 13. No plan/price has been published or assumed. Usage fees and rent stay separate.
- Landlords see the Subscription workspace at /settings/subscription. It reads the organization's own account status, current or latest issued invoice, and available Dwellio plan versions. It does not expose plan creation, billing price inputs, organization switching, verification evidence, or receipt posting.
- Explicit owner/admin confirmation can prepare an initial subscription invoice when both the SQL checkout gate and Edge flag are enabled. The request supplies only the organization, plan version ID, proposed start date and confirmation. SQL validates the exact currently offered version, derives the price and half-open period from the current Nairobi date, and freezes the issuance record. If date or offer changes, refresh; never silently substitute price or date.
- Existing contract and invoice primitives are reused. The contract row is updated to serialize first invoice creation. A repeat for the same version/date returns the original invoice even if the offer changes later. Different terms or an existing invoice block another initial invoice; expired/unpaid invoice resolution, plan changes and renewals are not implemented here. No entitlement activates simply because an invoice exists.
- **Staged date policy:** the date preview is today's Nairobi date through one calendar month later, exclusive. This represents the first invoice preparation period, not yet a policy for late payments or deferred access. Phase 11B/12 must agree payment-deadline and start-on-payment behavior before enabling for real customers. The gates remain off until then.

## Release and access

- SQL `dwellio_private.subscription_checkout_settings.initial_invoice_enabled` defaults false, and `DWELLIO_SUBSCRIPTION_INVOICE_ENABLED` defaults false in the Edge. Only the SQL owner can change the SQL gate. Both are required for the browser flow, and the SQL gate is independently enforced. Do not enable in production before Phase 11B's verified Meridian receiving account, payment adapter, reconciliation/retry and period handling have passed staging.
- Owner/admin membership checked in the existing SQL guard for every read and initial invoice; browser roles cannot directly execute the RPCs; verified actor is derived from Auth by the existing payment-settings Edge. No direct grants to private offer, checkout-setting or ledger tables.
- Apply phase11a.sql after phase10.sql in staging, then release the updated payment-settings function and frontend together. The screen's refresh is read-only. No provider credentials or transactions were used. No profiles, rent or usage ledger changes.

## Verification

- `node supabase/dwellio_v2/tests/phase11a_db.mjs`: cumulative isolated schema; synthetic plans and amounts only, unpublished/withdrawn/wrong-product offers, permissions, both default gates, stale period, correct price, replay, account separation and untouched existing records.
- Payment-settings handler tests via Node Deno.test shim, and `npm run build`.
- Real staging schema/advisors, multi-connection checkout concurrency, browser acceptance, live PalPluss collection and actual prices remain pending.
