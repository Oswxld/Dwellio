# Phase 07B — Monthly usage statements and receipts

Status: staged after Phase 07A. Do not deploy or apply to the production database yet. This phase is separate from tenant rent and future subscription billing, preserves `public.profiles`, and does not initiate a collection or payout.

## Workflow

1. A Meridian payment operator starts a full wallet scan from the existing payment operations page. The server retains the provider cursor and page count. Each next-page action takes only the scan ID; the Edge reads the saved cursor, fetches one authenticated live page, and records that page and its event membership atomically. Resume a running scan rather than starting a competing import. Scans expire after 24 hours; the next begin action abandons an expired running scan. A repeated, skipped or stale cursor cannot complete a scan. The old Phase 07A single-page import remains a diagnostic tool, not proof of complete coverage.
2. Independently reconcile the full service wallet and investigate held items. The provider's pagination endpoint does not promise a transactional snapshot in the public docs, so the scan journal is a necessary but **not sufficient** reconciliation check. Verify provider wallet scope, amounts, directions, refund handling and completeness directly before issuing. No browser-supplied charge amounts or cursors are accepted for a scan.
3. Select an organization and already closed Nairobi billing month, with the completed scan and reconciliation evidence reference. The scan must have started after the month's end, completed within 24 hours, and contain every known fee/refund entry prior to the cutoff. Unmatched prior evidence blocks closing globally; prior evidence matched to that organization but requiring review also blocks closing. The system does not guess ownership/exclude unmatched entries. Phase 08 must provide review and attribution/exclusion workflows based on verified evidence. This is deliberately conservative.
4. Issuance freezes charges, refunds, signed opening and closing account balances and exact provider entries. Attributed but previously unbilled older entries are included in the next statement with their actual original dates. Each entry can belong to only one statement. Replays return the original statement; subsequent months must be issued in order. No automatic due date, penalty, tax rate, markup or collection policy was chosen. The first statement may include earlier unbilled evidence.
5. Meridian may record an independently verified **actual** receipt for usage fees, not rent or subscription, with a globally unique normalized reference, amount, timestamp and evidence reference. Replays of the same receipt are idempotent; conflicts and known tenant payment references are rejected. Recording is an audited manual acknowledgment, not a provider verification or payment initiation. No funds are moved. Partial payments and overpayments are accepted as verified money received; overpayment becomes account credit.
6. The landlord account shows the latest issued statements, their immutable item details, recorded receipts, current outstanding usage amount or credit. The provisional monthly preview remains distinct. A negative balance is credit against future usage, not a payout or a credit against tenant rent.

## Flags and access

- `PALPLUSS_USAGE_IMPORT_ENABLED=true`: enables live read-only scans with the server-only live PalPluss API key. Default off.
- `PALPLUSS_USAGE_BILLING_ENABLED=true`: enables **manual** verified statement issuance and receipt recording. Default off; activate only after staging and integration verification. Does not initiate collection.
- The private tables and helper are inaccessible to browser roles and direct service-role table access; guarded RPCs use the authenticated, verified operator or organization owner/admin actor. No new Auth users or tenant identity changes.
- Current landlord UI is under M-Pesa payment settings, and operator UI is under Meridian payment operations. Visual redesign is deferred.
- Issue/receipt operations are serialized per organization; issuance locks the relevant evidence tables briefly for an internally consistent snapshot. Re-evaluate query/locking performance in staging at production-scale data.

## Verification

```bash
cd supabase/dwellio_v2/tests
npm ci
node phase07b_db.mjs
# repository root:
node --experimental-transform-types --test supabase/functions/_shared/palpluss_usage_statement_test.ts supabase/functions/_shared/palpluss_usage_test.ts
npm ci
npm run build
```

Synthetic test database and mock provider transport only. Before production: run staging migration and advisors, confirm provider response and pagination semantics, resolve unknown evidence, verify reconciliation and receipt recipient/uniqueness, perform UI acceptance tests, and agree on pricing and collection policy. No real provider API call or production DB mutation was made.
