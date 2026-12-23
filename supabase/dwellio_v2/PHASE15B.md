# Annual reporting and CSV downloads

Apply phase15b.sql after Phase 15A before publishing the web changes. The RPC is read-only and restricted to active owners and administrators. It uses the existing payments, payment allocations, rent reversals and paid expense records. No worker or additional credentials are required.

Open Expenses → Annual report to select a calendar year and property. The current year runs through today in Nairobi. Previous years include all twelve months. Select a month for its cash statement. The portfolio includes unassigned receipts once. A property's gross amount uses only its allocations. The unassigned CSV column is a subset of receipts. Net cash equals receipts minus reversals and paid expenses. This is a cash report, not an accrual income statement.

The monthly statement CSV includes property totals. Payments CSV includes the original expense, reference, correction reason and amount included in cash flow. Annual CSV contains one row per month plus a total. Print or save as PDF for the category breakdown.

Activity CSV on a tenant statement uses the selected month or all activity, across pages. Amounts are unsigned and the type distinguishes credits, debits, receipts and reversals. The all-time balance remains in the statement panel. Exports stop on detected changes to totals, missing rows or duplicates. Each page is a separate authorized read. If activity changes during download, refresh and retry. Downloads are generated in the browser and may contain private financial information.

Run with the existing local test dependencies.

    node supabase/dwellio_v2/tests/phase11b_db.mjs --settlement --checkout --access --admin --revenue --sms --automation --expenses --annual
    CHROMIUM_PATH=/usr/bin/chromium python3 supabase/dwellio_v2/tests/phase15a_browser.py
    npm run build
