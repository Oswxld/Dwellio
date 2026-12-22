# Dwellio V2 — Phase 03: managed tenant authentication

**Status:** Staged, not applied/deployed. Apply `phase02.sql`, then `phase03.sql` in an isolated staging database. The live project, `profiles`, Auth records, other products, and production branch remain untouched. This is the backend contract; Phase 04 will wire onboarding and lease actions, Phase 05 the tenant UI.

## Security and identity
- Admins continue to use their Supabase Auth JWT. The Edge Function validates it against Supabase Auth's user endpoint and ignores any caller-supplied actor ID. Service-only RPCs verify active organization membership for each target tenant.
- Landlords/owners/admins/managers provision a unique lowercase username inside the existing organization slug. The function generates a high-entropy temporary password and returns it once. New passwords must be at least 12 characters, maximum 512 UTF-8 bytes; storage is salted Argon2id (m=19 MiB, t=2, p=1).
- Provisioning marks only the tenant record managed and clears its old `user_id`. The constraint and email-claim exclusion prevent relinking. No corresponding Supabase Auth user or profile is created, deleted, or modified. Unconverted legacy records are temporarily supported.
- Session tokens are 256-bit opaque random values, stored only as SHA-256 digests; 12-hour absolute expiration, explicit logout, rotation without extension, and reset/suspend/revoke/version checks. Password change revokes other sessions and creates a fresh session. Temporary-password sessions cannot read the portal/invoices.
- Login admission is atomic in the database (5 attempts per normalized organization/username per 15 minutes, global 240 per minute as an initial safety cap); unknown names get the same hash work and error as wrong passwords. Password change also has a per-tenant admission limit. Revisit limits/capacity and upstream abuse protection before production.
- All exposed `dwellio_v2_*` SQL RPCs are service-role-only. The private tables are not browser-readable. Tenant read operations derive both tenant/organization from the validated session digest in SQL, never from a user-supplied tenant ID; invoice details reject out-of-scope/nonexistent IDs identically.
- Scoped invoice reads use finalized invoice values and include move-out invoice records without a bill draft. Actual financial calculations still use the Phase 02 ledger.

## HTTP interface (POST JSON to dwellio-tenant-auth)
```
login               { action, organization_code, username, password }
session             { action }
rotate              { action }
logout              { action }
change_password     { action, current_password, new_password }
portal              { action }
invoices            { action, limit?, offset? }
invoice_detail      { action, invoice_id }
admin_status        { action, tenant_id }
admin_provision     { action, tenant_id, username }
admin_reset         { action, tenant_id }
admin_suspend       { action, tenant_id }
admin_activate      { action, tenant_id }
admin_revoke_sessions { action, tenant_id }
```
Admin actions require an authorized Supabase Auth Bearer token. Tenant actions other than login require the opaque Dwellio Bearer token. Login, rotate and change_password return a new token and safe session metadata; provision/reset return a one-time temporary password. All responses are no-store. Do not put tokens or passwords in URLs/logs; the frontend must not persist them in unrestricted localStorage. A future same-origin web session adapter can use Secure HttpOnly cookies.

## Staging deployment (only when approved)
`supabase/functions/dwellio-tenant-auth` is the new Edge Function. Set `DWELLIO_ALLOWED_ORIGINS` to an exact comma-separated allowlist of portal/admin origins (no wildcard). The function expects the standard server-only `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` runtime variables. Do not expose the service role key to browser builds. The Edge Function uses manual mixed credential validation; when deploying this function only, configure `verify_jwt=false` or deploy it with `--no-verify-jwt`. Do not disable JWT verification globally or for the existing M-Pesa initiator. No deployment commands were run.

## Reproducible tests
```bash
cd supabase/functions/dwellio-tenant-auth
npm ci
deno check --node-modules-dir=manual index.ts
deno test --node-modules-dir=manual handler_test.ts
cd ../../dwellio_v2/tests
npm ci
node phase03_db.mjs
deno test --node-modules-dir=manual --allow-read phase03_e2e_test.ts
```
Validated 17 PostgreSQL 17.5 database cases, 10 Deno handler/cryptography cases, and 1 joined real-crypto/isolated-SQL flow (28 tests total). The joined test mocks the landlord identity verifier; it never contacts real Supabase Auth or makes any payments. Dependency versions and npm integrity are pinned.

## Remaining before release
- Phase 04 must change landlord onboarding to stop requiring/verifying tenant emails and enable provisioning, lease acceptance/decline, renewal and tenant notifications using managed identities. Phase 05 must wire the new tenant login/errors/session lifecycle/read API. Old frontend and M-Pesa tenant initiation still use Supabase Auth until adapted; do not provision managed tenants on production prematurely.
- Phase 07 must connect payment initiation/status to a validated managed session, run live sandbox provider verification and property-scope reconciliations. No tenant can post a payment or invoke financial primitives through this auth API.
- Stage on hosted Supabase and verify real Auth JWT calls, CORS, Argon2 CPU/memory under hosted Edge limits (local hashing is about 0.6s per operation, not a hosted benchmark), grants/advisors and concurrent revocation/abuse behavior before release.
- Add scheduled cleanup for expired/revoked sessions and expired rate buckets, upstream IP/edge abuse controls and monitoring. Rate-limit cleanup currently bounds old login buckets probabilistically on admitted requests.
