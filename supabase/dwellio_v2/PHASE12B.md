# Phase 12B — Workspace access after subscription expiry

Staged after phase12a.sql. Apply the database changes before releasing the updated landlord app and tenant onboarding handler. No live organization is enrolled by the migration.

## Access policy

An organization remains unrestricted until the database owner explicitly enables its row in dwellio_private.subscription_access_policies. The default grace period is seven Nairobi calendar days and the supported setting is 0–90 days. Enable only for organizations that have finished setup and can pay or renew. Turning the policy off restores access without changing invoices or receipts.

- Full payment covers the invoice until its exclusive end date. A period ending on 1 January with seven days of grace permits creation through 7 January. Restrictions start at 00:00 on 8 January in Nairobi.
- An unpaid renewal preserves remaining grace from the most recent qualifying paid invoice. A partial payment, future period or reversed receipt cannot extend coverage. With enforcement enabled, an organization with no qualifying payment has no grace.
- Restricted organizations can view records, finish existing billing cycles, collect rent, handle reversals and move-outs, manage existing accounts and reach subscription checkout. The tenant portal and payment webhooks remain independent.
- Database triggers block new properties, buildings, floors, units, tenants, leases and billing cycles, including inserts inside RPCs. They also check changes to parent references. Existing authorization and row-level security still govern all operations.
- Active members see the workspace decision. Only owners and admins receive the subscription link in the notice. A failed access check pauses creation controls and provides a retry. The app refreshes on navigation, focus, verified coverage and every five minutes while visible. The database evaluates its own decision on each guarded operation.

## Checks

Run from the project root with frontend and PGlite dependencies installed.

```sh
node supabase/dwellio_v2/tests/phase11b_db.mjs --settlement --checkout --access
node supabase/dwellio_v2/tests/phase12b_render.mjs
npm run build
```

The isolated suite uses synthetic billing histories and rent receipts. Before rollout, rehearse on a staging copy with actual RLS policies, concurrent sessions, tenant onboarding and the live app routes. No automatic rollout, account suspension, automatic charge or change to profiles is included.
