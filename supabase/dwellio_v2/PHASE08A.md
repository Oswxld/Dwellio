# Phase 08A — Landlord-recorded rent reversals

Status: staged after Phase 07B. The production database and existing profiles/Auth records have not been changed. No live PalPluss action or transfer is performed.

## Policy and flow

- Rent goes directly to the landlord. **Only an active owner/admin of the organization that received the payment**, not a Meridian operator by virtue of that role, can record a reversal. Tenant and manager/staff cannot record one. A landlord must independently verify the full reversal in their receiving M-Pesa statement. Dwellio does not validate the external reversal with the provider, initiate a refund, or deduct funds from a wallet.
- In M-Pesa settings, locate a verified original Dwellio rent receipt by exact M-Pesa receipt. The scoped lookup displays the tenant, property, original amount and each stored invoice allocation. Record a unique external reversal transaction/statement reference, actual reversal time in EAT, evidence reference and explicit full-reversal confirmation.
- The server derives the entire reversal amount and affected invoices from the immutable verified live PalPluss payment and allocation history; clients cannot supply a deduction amount or select arbitrary invoices. Phase 08A deliberately supports full reversals of those verified STK rent payments only. Partial refunds, manual/legacy payment corrections and reversal-of-reversal workflows are not included.
- Atomically add one immutable reversal record and an audit event, and refresh only the derived net paid/outstanding/status fields of originally allocated invoices. The original payment, receipt, allocation records, invoice lines and bill-draft snapshots remain unchanged. A duplicate request is idempotent; a changed reversal reference or previously used reference cannot create another deduction.
- If an external provider sends conflicting evidence, preserve the existing review state; no provider callback deducts rent automatically. PalPluss documents REVERSED for payout wallet reversal rather than as a normal STK post-success refund. Do not assume that an incoming rent reversal is automatically discoverable. The tenant's displayed `rent_reversed` is a derived Dwellio accounting state, not a provider transaction status.
- Later payments use normal oldest-first allocation and can settle reopened arrears. Any old move-out or issued statement snapshot is retained; the restored invoice balance represents a new accounting event. The existing move-out validation is patched to use net paid, with a fail-closed migration preflight if its live definition differs from the repo. Full move-out/closed-lease acceptance testing is still required, particularly for late reversal after final close-out.
- Usage fees and subscription balances are independent. A reversed rent payment does not reverse a PalPluss service fee; actual wallet fee refunds are reconciled separately.

## Deployment and access

- Apply only after all Phase 02–07B migrations in isolated staging. The private table has RLS enabled, no direct browser/service-role grants, unique payment and external references, and an update/delete guard. Two service-only RPCs authenticate membership through the existing verified Edge actor. The same tenant ledger advisory lock coordinates posting and deductions.
- `DWELLIO_RENT_REVERSALS_ENABLED=true` enables recording through the existing `dwellio-payment-settings` function. Default off. Lookup is read-only; no operator/tenant write path, no payout endpoint. UI remains functionally styled, pending later redesign.
- Tenant invoice history shows original amounts plus reversal metadata; net paid and outstanding use the existing canonical balance calculation. Tenant checkout distinguishes a recorded reversal from an unresolved provider review.

## Tests

```bash
cd supabase/dwellio_v2/tests
npm ci
node phase08a_db.mjs
node phase06b2_db.mjs
node phase07a_db.mjs
node phase07b_db.mjs
# repository root:
node --experimental-transform-types --test supabase/functions/_shared/rent_reversal_test.ts
npm ci
npm run build
```

Synthetic PGlite fixtures and mock Edge transport only. The move-out fixture tests the exact gross-to-net query replacement but does not simulate the entire move-out process. Browser visual acceptance, staging database/grants/advisors, live provider reconciliation and end-to-end closeout are release prerequisites.
