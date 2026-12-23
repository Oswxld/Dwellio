# Phase 08D — Automatic rent reconciliation

Staged, not deployed. Phase 08D extends the shared recovery journal with a scheduler source and real operator identities only for operator-triggered checks. The worker receives a dedicated secret, has no browser user identity and can only claim database-selected work. It uses the existing live PalPluss transaction GET and existing signed-callback settlement (including oldest-first allocation). The worker never creates an STK, payout, payment reversal or fabricated callback.

- Three attempts per invocation, starting after one minute; at least two minutes between automated checks, 15 minutes for attempts over one hour old. Shared budget: 20 recovery claims per minute across operators, scheduler and exceptional checks. The provider's overall limit also covers other calls; check live traffic during staging.
- Unknown IDs, identity conflicts, terminal success without callback and unresolved old records stay held for manual reconciliation. A later genuine signed event reactivates processing. Pending without a callback is polled for at most 24 hours; signed evidence remains eligible.
- PalPluss documents FAILED and CANCELLED as terminal. With no signed callback, a known, verified pending dispatch with no review flag can be released only after two matching live GETs, both started at least five minutes after initiation, separated by a minute, with exact identity, identical nonzero result code, no receipt, and no known successful or conflicting signed evidence. The database records both checks and audit evidence; no rent ledger mutation occurs. The tenant must explicitly request any new STK. EXPIRED and REVERSED without signed proof remain held. 
- A contradictory late signed callback after auto-release is flagged in operations and recorded in the audit trail. It does not automatically post, reverse or reopen an old checkout when a new attempt could already exist. Meridian must investigate with the landlord.
- UI exposes the prior phase's exceptional verification action and the most recent check source.

References: https://docs.palpluss.com/guides/transaction-lifecycle and https://supabase.com/docs/guides/functions/schedule-functions.

## Staging activation (do not automatically run)

Apply phase08d.sql only after phase08c.sql in a staging database, run database advisors, and deploy the separate `dwellio-payment-recovery` Edge Function with gateway JWT verification disabled (dedicated secret authorization is enforced in the handler). Set server secrets `PALPLUSS_RECOVERY_ENABLED=true`, `PALPLUSS_AUTO_RECOVERY_ENABLED=true`, existing live provider key/callback URL, and a new randomly generated 32+ character `DWELLIO_RECOVERY_CRON_SECRET`. Never expose this secret to a browser or source control. Configure Supabase Cron only after staging acceptance. Store the staging project URL and same dedicated secret in Vault as `dwellio_recovery_project_url` and `dwellio_recovery_cron_secret`. In an admin SQL session with pg_cron and pg_net enabled, register the job using:

```sql
select cron.schedule(
 'dwellio-payment-recovery', '* * * * *',
 $job$
 select net.http_post(
 url := (select decrypted_secret from vault.decrypted_secrets where name='dwellio_recovery_project_url') || '/functions/v1/dwellio-payment-recovery',
 headers := jsonb_build_object('Content-Type','application/json',
 'x-dwellio-recovery-secret',(select decrypted_secret from vault.decrypted_secrets where name='dwellio_recovery_cron_secret')),
 body := '{}'::jsonb,
 timeout_milliseconds := 60000
 );
 $job$
);
```

Restrict database access to Vault and the pg_net outbound queue; the secret is present in the outbound headers until delivery. To stop the worker, disable the flag and unschedule with `select cron.unschedule('dwellio-payment-recovery');`. No cron job is installed by the migration itself. Monitor run history and provider rate limits. Verify live response identity fields and nonzero result codes with a controlled staging merchant before enabling automatic release. 

Tests: `node supabase/dwellio_v2/tests/phase08d_db.mjs`; `deno test supabase/functions/dwellio-payment-recovery/handler_test.ts`; `npm run build` (mocked/fixture only). Production schema, profiles, existing rent history and deployment remain untouched.
