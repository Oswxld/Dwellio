# Phase 13A — Meridian administration

The development route is `/ops/meridian`. Rehearse phase13a.sql after phase12b.sql in an isolated staging database before releasing the frontend. This migration creates no administrator, price, customer policy or payment. It does not change profiles.

## Authorization

Use an existing, confirmed Supabase Auth account. Only the database owner should enroll a verified staff UUID in dwellio_private.meridian_admins and set enabled to true. Disable the row to revoke future calls. The dashboard and both write functions resolve the actor from auth.uid() and verify membership on every request. Neither organization ownership nor the separate payment operator role grants this access. The existing payment operations link appears only for a dual-role administrator.

## Operations

- Search organizations by name or slug. Counts cover the whole directory. Filters overlap because access, payment review and billing status are separate. Each page returns at most 20 organizations.
- Payment review shows the most recent flagged subscription attempt per organization. It omits phone numbers, full callback bodies and credentials. Reviewing an item cannot post a receipt, release a payment or reverse rent.
- Publishing creates a versioned Dwellio offer at a whole KES amount supported by checkout. Withdrawing hides the offer from new purchases and renewals. Existing invoices retain their original terms.
- Manage access changes one workspace's enforcement and grace period. Enabling requires a completed, active workspace. Verify that renewal and checkout are available before enabling restrictions for a customer. A workspace with no qualifying payments can become restricted immediately.
- Each change requires confirmation and a reason. Stale revisions are rejected. The transaction records the actor and previous and resulting records in an append-only log. Activity displays the latest 20 events.

## Local checks

```sh
node supabase/dwellio_v2/tests/phase11b_db.mjs --settlement --checkout --access --admin
node supabase/dwellio_v2/tests/phase13a_render.mjs
npm run build
```

The tests use isolated PGlite records and static React rendering. Interactive staging, concurrent sessions, live role provisioning and real payment reconciliation remain outside these checks.
