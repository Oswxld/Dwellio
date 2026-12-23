# Phase 09C — Landlord usage billing workspace

The existing Phase 07A/07B provider-evidence ledger, statement issuance and verified Meridian receipt workflow remain the only source of truth. No new charging or collection process, no subscription invoice, no markup, no deduction from rent, no profiles changes.

The landlord navigation now links to Dwellio usage at /settings/usage. M-Pesa settings links to that workspace instead of repeating it. The page separates issued all-time charges, refunds, recorded receipts, current amount payable (or credit), provisional monthly usage, issued statement details and receipt history. The older usage_account endpoint remains for compatibility; the new account-page endpoint returns 20 statements and 20 receipts per page with independent offsets and total counts. Receipts are ordered by received date and ID, statements by unique billing month. As with ordinary offset pagination, fresh inserts may change page boundaries; refresh returns current records. All-time figures always include every issued statement and recorded receipt, regardless of page. Provisional fees are not included in that issued balance.

Verified owner/admin access is enforced by the existing SQL membership guard. The Edge obtains the actor from the verified Supabase Auth request, only accepts organization and bounded offsets, and makes no PalPluss call for viewing. No direct browser SQL grants or operator bypass. Private verification evidence is not exposed. The new receipt index is scoped by organization and receipt date. No live provider flags changed.

Apply phase09c.sql after phase09b.sql in staging, then release the updated payment-settings Edge and frontend. The new page requires the new RPC. Run staging advisors, browser acceptance and provider reconciliation before any real-money activation.

## Tests
- node supabase/dwellio_v2/tests/phase09c_db.mjs (isolated cumulative schema; historical synthetic statements and receipts; six tests)
- deno test supabase/functions/dwellio-payment-settings/handler_test.ts (mocked endpoint checks, executed under Node transform-types and a Deno.test shim in this workspace)
- npm run build

Browser acceptance and live provider integration were not performed. Subscription pricing and SaaS fee collection are not introduced by this read-only phase.
