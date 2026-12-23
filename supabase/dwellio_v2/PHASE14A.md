# Phase 14A — Included tenant SMS

SMS uses Dwellio's existing Africa's Talking integration. Tenant notifications use no email or WhatsApp. The tenant portal stays available. No SMS wallet, usage statement line, markup, tenant charge or change to the subscription price is introduced. The proposed KSh 20–30 per tenant is a pricing range. The current fixed monthly plan model remains unchanged.

## Delivery rules

- A paid current period or an applicable subscription grace period covers production messages. Owners and admins can enable new payment confirmations and due-day reminders independently under Subscription. Both default off.
- An owner, admin or manager still approves monthly invoice and move-out summaries. Monthly invoice phone numbers must match the current tenant number. The full move-out statement remains available in the landlord workflow. Messages use one short, restricted-character segment.
- The worker reads committed completed payments created and received after opt-in within the last 24 hours. Reversed payments are excluded. It checks the current outstanding invoice balance on the due date in Nairobi, verifies the saved phone and skips paid, void or ineligible invoices. Skipped alerts do not carry over to another day. No event trigger can interrupt rent posting.
- The budget is KSh 2 per tenant record per Nairobi calendar month. All four message types share it. Each submission reserves the configured upper-bound cost, including failed or uncertain sends. At KSh 0.60 this covers three submissions. The provider's actual price may differ, so configure the verified maximum inclusive of applicable costs. Provider acceptance is distinct from handset delivery. A timeout or lost write requires provider review. Automatic events are never resubmitted. A manually rejected invoice may be retried within budget.
- Only the service role claims and records sends. Delivery summaries are scoped to an organization. Database and Edge gates default to off for live sends. No change to profiles.

## Staging order

1. Use an isolated staging project and synthetic tenant numbers. Confirm the legacy invoice_sms_delivery.sql and move_out_sms_v1.sql tables and functions are installed. Apply phase14a.sql after phase13b.sql. It supersedes prior SMS instructions, including the full move-out message and direct claim RPC. Do not rerun legacy SMS scripts afterwards.
2. Release both updated functions with the shared tenant_sms.ts module and the corresponding UI together. Keep JWT verification enabled. Use AFRICASTALKING_USERNAME=sandbox and the sandbox AFRICASTALKING_API_KEY for staging. Legacy invoice delivery status is unique per invoice across environments. Keep sandbox fixtures separate from real invoices.
3. For an authorized live rollout, set the private tenant_sms_config.rate_kes to the verified per-segment upper bound, set approved Africa's Talking credentials and AFRICASTALKING_SENDER_ID, and enable DWELLIO_SMS_LIVE_ENABLED. Do not use the sandbox example price as a provider quote.
4. Automatic delivery separately needs DWELLIO_SMS_WORKER_ENABLED and a random, private DWELLIO_SMS_WORKER_SECRET of at least 32 characters. For Supabase Cron with pg_net, configure Vault entries dwellio_sms_project_url (project base URL without trailing slash), dwellio_sms_anon_jwt (project anon JWT) and dwellio_sms_worker_secret (matching worker secret). Only apply phase14a_schedule.sql when ready to start scheduled sends. The optional schedule runs every minute from 08:00 to 18:59 Nairobi time, at most ten events per invocation. To stop it, disable the worker flag and unschedule dwellio-tenant-sms. Review capacity, opt-in and provider costs before rollout.

## Isolated checks

Run with frontend and database test dependencies installed and Node 24.

```sh
node supabase/dwellio_v2/tests/phase11b_db.mjs --settlement --checkout --access --admin --revenue --sms
node supabase/dwellio_v2/tests/phase14a_transport.mjs
npm run build
```

Real Edge runtime, scheduler, provider delivery and concurrent-session checks are pending staging. No scheduling or deployment runs through these commands.
