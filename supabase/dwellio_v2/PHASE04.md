# Phase 04 — managed tenant onboarding and landlord account controls

Staged only: this is part of the coordinated v2 release, not a production migration yet. Apply Phase 02, then Phase 03, then Phase 04 in order; deploy the updated edge function with the Phase 03 JWT/CORS configuration and the matching frontend only after the tenant portal is migrated (Phase 05). The old frontend cannot use the new managed login.

## What changed

- Existing onboarding wizard now requires an organization-scoped username; email is optional contact data, never a Supabase Auth identity. Account and temporary password are generated on the server. The password must be changed on first login (minimum 12 characters) and the temporary password is shown for handover only.
- The organization member's verified Supabase JWT is checked at the edge. The service-only RPC repeats the membership check and locks the unit. Tenant, contact, lease, credential and audit records are created atomically; uniqueness errors roll everything back.
- New leases use the existing pending_confirmation state, which reserves the unit. The synchronization trigger function now handles both old pending_acceptance and pending_confirmation states. The pending lease index covers both. If older data contains duplicate pending leases for a unit, the migration deliberately fails and must be reconciled before release; historical records are not silently deleted. The live read-only migration preflight found zero such duplicate units when prepared.
- Old email-based onboarding RPC is revoked from browser roles. Existing tenant contacts can be edited without an email. Existing tenant profiles have a managed access card for provisioning, reset, suspension, reactivation and revoking sessions. Reset and suspension do not modify the lease, deposit or balance.
- Managed tenant sessions can accept/decline their own pending lease via respond_lease. Future accepted leases stay reserved and existing active-date leases become occupied. Lease events identify the actual tenant. The tenant portal UI will be wired in Phase 05.
- The profiles table, Auth user records, financial tables and historical records are unchanged.

## Checks

From the repository root:
- `npm ci && npm run build` (TypeScript and Vite production build; bundle-size warning remains)
- `cd supabase/dwellio_v2/tests && npm ci && node phase04_db.mjs` (12 tests; PGlite PostgreSQL synthetic fixture, including the audited unit trigger and additional emergency contact/uniqueness constraints; no real user records).
- `cd supabase/functions/dwellio-tenant-auth && npm ci && deno test --node-modules-dir=manual --cached-only handler_test.ts` (14 tests, including exact 12-character minimum and scoped onboarding/lease responses; cache/install dependencies before running).

Live browser and deployed Supabase integration have not been tested. Payment/renewal/move-out/notification routing for managed tenant sessions is not migrated by this phase.
