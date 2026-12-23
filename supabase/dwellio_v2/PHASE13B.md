# Phase 13B — Meridian collections and reconciliation

The Revenue tab is part of /ops/meridian. Stage phase13b.sql after phase13a.sql before releasing the interface. Both reporting functions check the signed-in Meridian administrator on every call. The underlying view is private. No payment provider or additional credentials are needed.

## Reading the dashboard

- Net collected is the sum of Dwellio subscription receipts and usage receipts less recorded subscription reversals. It includes usage overpayments when received. This is a cash report and does not calculate accounting profit or earned revenue.
- Subscription ledger event times and usage receipt times determine the Nairobi month. The six-month series ends with the selected month. Current-month figures run through the query time. A reversal reduces collections in its own month. Pending prompts, review flags, rent and wallet charges do not generate cash entries.
- Coverage uses issued subscription invoices covering the final day of the selected month, or today for the current month. Paid plans contribute their immutable invoice prices to monthly value. The balance is the remaining amount on those invoices. Past coverage excludes receipts and reversals dated after the reporting cutoff. An organization with no current invoice is absent from the breakdown.

## Comparing statements

Paste a complete monthly statement of Meridian subscription and usage entries into the comparison panel. Include only the reference and signed KES amount, comma-separated, with an optional Reference,Amount header. Use the reversal's own reference and a negative amount. No thousands separators, phone numbers, names, account numbers or additional fields. An empty statement requires explicit selection in the interface.

Each request compares up to 2,000 lines. References are trimmed and uppercased. Duplicate references are flagged once per reference even if their summed amount would match. The statement total includes all lines. A match requires the same reference and exact signed amount within that month. Results are paged in groups of 25. No comparison is stored in application tables. No receipt or reversal is created, confirmed or edited. Investigate differences against source records, including any timing difference between provider posting and Dwellio verification.

## Local verification

Run from the repository root with frontend and isolated test dependencies installed.

```sh
node supabase/dwellio_v2/tests/phase11b_db.mjs --settlement --checkout --access --admin --revenue
node supabase/dwellio_v2/tests/phase13a_render.mjs
node supabase/dwellio_v2/tests/phase13b_render.mjs
npm run build
```

These checks use synthetic records and server-rendered React components. Interactive staging and a real statement comparison are still pending.
