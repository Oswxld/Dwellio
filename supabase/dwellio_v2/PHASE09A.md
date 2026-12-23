# Phase 09A — Landlord financial dashboard

Staged after Phase 08D. No production deployment, data rewrite or profile changes.

## Definitions

- **Invoice cohort:** non-void finalized invoices whose billing_period_start falls within the selected month. Includes regular, move-out, renewal and adjustment invoices; includes historical inactive properties with selected-month invoices or outstanding debt. The report is a current view of that billing cohort, not an end-of-month historical snapshot.
- **Receivables + debits:** actual receivable invoice lines and active invoice-specific debit adjustments; non-receivable carried-forward lines are display-only, and the original invoice holds the arrears.
- **Net expected:** sum per invoice of max(receivables + active debits − active credits − applied deposit, 0). Credits and deposit deductions reduce the cash target but are not cash. Draft-only adjustments, unfinalized invoices and void invoices do not count.
- **Cash allocated:** completed payment allocations to that invoice cohort, excluding confirmed landlord-recorded reversals. A payment can settle prior-month invoices, so this is deliberately different from calendar-month cash receipts.
- **Outstanding:** existing ledger-maintained invoice outstanding_amount. The report cross-checks the selected cohort against its scoped underlying receivables/allocations/adjustments/deposits and flags inconsistencies. Collection rate is withheld for affected groups.
- **Collection rate:** sum of cash allocations capped per invoice at its net expected amount, divided by total net expected; null when no cash target or a balance inconsistency exists. Excess cash in one invoice cannot hide debt on another.
- **Cash flow:** gross completed payments received in the selected Kenya calendar month by paid_at (received_at fallback if absent). Count each payment once even when split among invoices; subtract full landlord-recorded reversals by reversed_at in the selected calendar month. A previous month's receipt reversed this month reduces this month's cash and reopens its original invoice. Gross history remains intact. Net cash may be negative. Legacy payment records already marked status=reversed without Phase 08A evidence are excluded; no historical reversal date is invented. This is recorded ledger cash flow, not independent bank reconciliation or profit.
- **Portfolio arrears:** current outstanding on all non-void invoices where due_date is strictly before today's Nairobi date. Due today and future-due balances remain part of total outstanding but are not overdue. Missing due dates are reported separately and excluded from overdue. The arrears figure deliberately does not change when a billing month is selected.
- Property rows sum to the organization totals; inactive properties with real financial records remain visible. The selected-month figures are not Billing's face-value invoice total (which can include carried-forward debt). The old dashboard's Expected minus outstanding calculation and label were misleading for cash collections.

## Authorization and activation

The one new service-only read RPC is called through the existing payment settings Edge Function, which verifies the landlord's Supabase Auth session and passes the server-derived actor ID. SQL independently requires an active owner/admin/manager membership and active organization. Staff, anonymous callers, tenants and operators without such membership cannot read the report. Private reversal evidence is not exposed; only safe aggregates are returned. No ledger or balance changes, no new balance tables, no direct browser access to service RPCs. The report reads a single SQL query snapshot and pre-aggregates independent financial sources to avoid multiplication on joins.

Apply phase09a.sql to staging after phase08d.sql, deploy the updated dwellio-payment-settings function, then release the frontend together. The frontend does not fall back to the legacy misleading financial RPC. If the report is unavailable, other portfolio widgets remain usable and finance figures show unavailable rather than zero. Run staging database advisors/performance checks and browser acceptance against the actual staging schema before production cutover.

## Tests

- `node supabase/dwellio_v2/tests/phase09a_db.mjs` — isolated PGlite schema and synthetic users/receipts.
- `deno test supabase/functions/dwellio-payment-settings/handler_test.ts` — mocked authorization and request handling (also runnable with a Node test shim).
- `npm run build`.
- `python supabase/dwellio_v2/tests/phase09a_browser.py` — optional mocked local browser smoke test; requires installed Chromium, Python Playwright and npm dependencies. Browser execution was blocked in this workspace by the missing Chromium executable and is not verified.

Next: tenant and landlord payment statements/history, then usage charges/report integration (kept financially separate from rent receipts). Billing's detailed face-value invoice display remains unchanged in this subphase.
