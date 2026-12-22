# Dwellio V2 — Phase 02: tenant identity and financial boundaries

Status: staged for review; intentionally NOT a standard Supabase auto-migration. Do not execute against production until the managed tenant API and compatible frontend are ready and a staging rehearsal passes.

## Changes
- Four old `profiles.id` tenant foreign keys now target `tenants.id`. Preflight locks and requires those four tables to be empty; no blanket deletion, truncation or guessed mapping.
- Existing administrator membership and `profiles`/Auth schema and records remain unchanged. Contact email becomes optional. Existing `tenants.user_id` and legacy email-claim routes remain temporarily for compatibility, and must be retired at the Phase 03/04 cutover.
- Private organization-scoped username/password-hash and hashed-session tables. No public browser role access, no plaintext passwords or raw session tokens. Credential provisioning, Argon2id verification, rate limits, session issuance/rotation/revocation and scoped tenant APIs are Phase 03.
- Composite keys prevent mismatched tenant/organization, lease/tenant and adjustment/invoice relationships. Added explicit managed-tenant actor columns; do not place tenant UUIDs in Auth/profile actor columns.
- Protected payment posting: manager-only public manual RPC with audit record; verified M-Pesa callback uses a private core. Internal allocation and balance mutation functions are inaccessible to browser roles. Existing M-Pesa raw callback/query evidence gate is unchanged.
- Added explicit matching invoice reference to account adjustments (draft-only adjustments do not affect finalized invoices until assigned to a matching invoice). Corrected deposit deduction to respect prior refunds, enforce tenant matching, and write the correct deposit enum type.
- Fixed direct tenant UUID vs Auth UID comparisons for legacy reads; renewal request table now has RLS and browser write privileges revoked.

## Reproducible isolated tests
```bash
cd supabase/dwellio_v2/tests
npm ci
npm test
```

The fixture is reconstructed from catalog definitions of the audited Dwellio tables and selected existing database functions, with mocked Auth roles/identity and synthetic records only. PGlite 0.3.14 uses PostgreSQL 17.5. The tests never connect to Supabase or Safaricom. 19 cases passed, including rollback on legacy payment rows, tenant/account isolation, private credentials, correct carried-forward balance handling, scoped manual posting, allocation, duplicates, deposits/refunds, renewal RLS, and atomic/idempotent mock M-Pesa settlement.

## Release blockers
- Phase 03: secure provision/login and token/session middleware (no Supabase Auth user required), server-side tenant-scoped read/action wrappers, credential lifecycle, session revocation, rate limiting, and removal/retirement of legacy email-claim dependencies at cutover. The current frontend and current tenant portal are intentionally not updated in Phase 02.
- Phase 04: organization-managed onboarding, lease acceptance by managed tenant actor, notification routing and renewal/reminder changes. Existing reminder code still assumes an Auth profile for tenant notifications; do not enable new managed users before these paths are adapted.
- Phase 07: verify real provider integration separately including property-scoped payment allocation, move-out settlement/adjustment behavior, retries and reconciliation. Test all former RPC callers in isolated staging; existing unguarded legacy void/confirm routines were deliberately restricted, not removed.
- Run a schema/grant/advisor comparison and end-to-end verification after applying to staging, then schedule a coordinated production cutover. No live database change or production deployment has been made.
