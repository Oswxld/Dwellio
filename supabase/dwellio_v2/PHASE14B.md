# Monthly billing and draft reminders

Apply phase14b.sql after 14A. Coordinate the payment settings function and web release with the migration. Pause plan editing until all three are current. The new admin form publishes whole KSh 20–30 per active tenant. Existing offers keep their fixed price until replaced or withdrawn. No rate is seeded.

The quote counts active, undeleted tenant records once per organization, including tenants without leases. Each invoice freezes quantity and rate. Changes affect the next invoice without proration. Zero or totals above KSh 150,000 block checkout. A changed quantity requires a refresh and new confirmation. Subscription payments still require manual approval. SMS uses the existing shared allowance.

Install phase14b_schedule.sql separately with pg_cron under the migration owner before enabling schedules in the UI. At 06:00 Nairobi the job checks active owner/admin permissions and access. Each opted-in organization gets missing current-month drafts only. Day 31 falls on the last day in shorter months. Removing the scheduling administrator pauses creation until another owner/admin saves the schedule. Disable by choosing Off. No finalization, texts or M-Pesa prompts run from this job.

The subscription page shows current draft counts and a reminder in the final seven days of paid coverage.

Run locally with the existing PGlite fixture dependencies.

    node supabase/dwellio_v2/tests/phase11b_db.mjs --settlement --checkout --access --admin --revenue --sms --automation
    node supabase/dwellio_v2/tests/phase13a_render.mjs
