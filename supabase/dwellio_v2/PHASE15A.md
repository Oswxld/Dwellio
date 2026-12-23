# Property expenses and monthly cash flow

Apply phase15a.sql after phase14b.sql, then release the matching web app. No cron, provider credentials, profile changes or backfill are required.

Owners and administrators use Expenses or the dashboard cash flow link. Each expense belongs to one property. The estimated amount repeats on the first due date's day, clamped to shorter months. A one-time expense has one due month. An unpaid entry never moves money. Mark paid records one actual amount per occurrence. The first occurrence can also be recorded as paid during creation. For a permanent change, end the schedule and start another one. Stopping is effective at the start of the selected month and cannot hide paid entries.

The report uses Nairobi calendar months. Receipts are split by invoice allocation, reversals use their recorded property and reversal date, and unmatched amounts appear separately at portfolio level. Expenses use the payment date. A late payment settles the original due month once. Voiding a mistaken entry removes it from that payment month's totals, retains its history and reopens the obligation. This is a bookkeeping correction, not a refund. Select a month and property before printing or saving as PDF.

Run from the project root with the existing PGlite test dependency, Playwright Python and a local Chromium executable.

    node supabase/dwellio_v2/tests/phase11b_db.mjs --settlement --checkout --access --admin --revenue --sms --automation --expenses
    CHROMIUM_PATH=/usr/bin/chromium python3 supabase/dwellio_v2/tests/phase15a_browser.py
    npm run build
