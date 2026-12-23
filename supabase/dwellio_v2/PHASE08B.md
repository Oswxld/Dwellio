# Phase 08B — Safe payment recovery, part 1

Status: staged after Phase 08A. No production database change or live provider call.

Meridian payment operators can examine the oldest 100 unresolved live attempts, inspect the last recovery result, and request a bounded read-only check. The worker derives the transaction ID from a previously matched dispatch response or a stored HMAC-verified callback with the exact unique reference. Conflicting signed transaction IDs or a missing ID remain held. No browser-supplied provider ID, receipt, amount, query payload or STK request is accepted.

The worker uses the existing PalPluss authenticated transaction GET, never POST. A known, unprocessed signed callback is rechecked against the provider response and settled through the pre-existing atomic oldest-first procedure. The settlement and recovery journal update commit together. Replays are idempotent, failed lookups leave the attempt locked, and an in-flight webhook that wins the race makes the recovery check a no-op. There is a 15-second initial wait, at least 30 seconds between operator checks per attempt, a global 20-check/minute recovery limit and a two-minute completion deadline. A newer claim supersedes an abandoned check. These bounds are separate from normal provider traffic; confirm overall rate limits in staging.

**Missing callbacks:** PalPluss GET documentation lists status, amount, reference and result code but does not guarantee an M-Pesa receipt or complete channel identity in every response. Do not fabricate a signed callback or infer a tenant receipt. A matching GET-only terminal result is diagnostic, not a rent posting or permission to resend the STK prompt. Recover a genuinely signed callback when available; operator/provider/receiving-landlord evidence handling for unrecoverable callbacks and unknown IDs is the next subphase. No automatic rent reversal occurs; the landlord's existing verified reversal workflow remains authoritative.

- Provider documentation: https://docs.palpluss.com/api-reference/transactions/get
- Set `PALPLUSS_RECOVERY_ENABLED=true` only in verified staging, with the live server-side `PALPLUSS_API_KEY` and fixed HTTPS `PALPLUSS_CALLBACK_URL`. Default off.
- Existing Meridian payment operations page contains the recovery queue. Private recovery journal has RLS and no direct browser or service-role table access; RPCs verify the operator. No new tenant identity or profile changes.
- This is operator-triggered processing, not scheduled background polling. A production scheduler and handling for unrecoverable missing evidence are future work; do not enable collections or retry prompts based on diagnostic results.

Tests: run `node phase08b_db.mjs` in `supabase/dwellio_v2/tests` and `node --experimental-transform-types --test supabase/functions/_shared/palpluss_recovery_test.ts` from repository root. Run frontend build and staging acceptance testing before deployment. Synthetic fixture only; browser acceptance and database advisor review still pending.
