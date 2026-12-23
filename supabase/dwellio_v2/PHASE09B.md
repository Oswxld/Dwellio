# Phase 09B — Shared tenant account statement

Staged after Phase 09A. Read only; no production release, profile changes, or new ledger tables.

## Financial meaning
- The same private SQL function returns the tenant's current all-time account summary and dated activity for both portals. Activity may be filtered by East Africa Time calendar month; the summary never changes its scope with this filter.
- Exclude void invoices from the balance and non-receivable carried-forward lines from new charges. Separate additional debits, active credits, invoice-linked deposit offsets, and net cash allocated. Cross-check the stored balance against these components and flag inconsistencies instead of silently fixing records.
- Show each completed payment once (gross amount), with its original allocations listed in oldest-first invoice order. Include current invoice status and reversal status. The original payment remains in history after a landlord records a reversal; record the reversal as separate dated activity. Report gross receipts, recorded reversals, and net receipts separately.
- Cash not allocated to non-void invoices is reported separately; it does not reduce outstanding automatically. Legacy payments marked reversed without Phase 08A reversal evidence are excluded, consistent with Phase 09A.
- Activity is a current-ledger view of dated recorded events, not a reconstruction of earlier balances or a complete audit log of voided invoices and inactive adjustments. Invoice details show current state. No fabricated running balance or bank reconciliation. Allocation detail is capped at 50 records per payment with the total count clearly visible.

## Authorization and rollout
- Tenant statements use the existing managed token digest and require an active, non-revoked session with the temporary password already changed. Tenant and organization come from session only.
- Landlords use verified Supabase Auth actor identity and an active owner/admin/manager membership of the requested active organization. Tenant ownership is checked again inside the shared function. Direct browser access to all new SQL functions is denied. Internal notes, payment-provider credentials and reversal evidence are omitted.
- Apply phase09b.sql after phase09a.sql in staging, release the updated dwellio-tenant-auth and dwellio-payment-settings functions, then release the frontend. Verify advisors and real browser flows against staging before production cutover. Legacy overview/account cards outside the statement are not redesigned in this phase.
- The new statement is accessible from tenant Invoices & Payments and landlord Tenant details > Billing. No invoice targeting, new checkout rules or change to the oldest-first allocation algorithm.

## Verification
- `node supabase/dwellio_v2/tests/phase09b_db.mjs` — isolated cumulative database fixture, including access scope, shared results, cash/adjustment/reversal integrity, pagination, date boundaries, balance mismatch and profiles unchanged.
- `deno test supabase/functions/dwellio-payment-settings/handler_test.ts` and `deno test supabase/functions/dwellio-tenant-auth/handler_test.ts` — endpoint request handling and authentication. This workspace ran the mocked endpoint tests with a Node test shim; real Argon2 tests were not run due to an unavailable dependency. No crypto implementation changed.
- `npm run build` — frontend compilation. Live browser and staging acceptance remain pending.

Next: usage-charge management and reporting, separate from rent receipts.
