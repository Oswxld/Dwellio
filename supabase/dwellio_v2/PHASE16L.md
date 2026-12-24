# Phase 16L — Stitch 11 tenant onboarding

Responsive identity, identification and emergency contact wizard; the existing unit, lease and review steps follow the same shell. A verified landlord JWT is used for the username preflight. The Edge handler returns only a boolean. The service-only SQL function checks active organisation membership, and the original uniqueness constraint remains authoritative at creation. No identity numbers or birth dates are rendered in the summary rail.

## Release order (not applied to production in this phase)
1. Review and apply `phase16l.sql` after phase04 and the subsequently deployed schema.
2. Deploy the updated `dwellio-tenant-auth` Edge function.
3. Release the frontend, then verify the authenticated flow on a test organisation. The previous Edge version will not understand the new action; the UI intentionally blocks advancement if the check fails.

## Local regression
- `node supabase/dwellio_v2/tests/phase04_db.mjs` (PGlite)
- `node supabase/dwellio_v2/tests/phase16l_validation.mjs` (Node 24)
- Deno gateway tests in `supabase/functions/dwellio-tenant-auth/handler_test.ts`
- `npm run build`
