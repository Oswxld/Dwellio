# Phase 10 — Reusable Meridian subscription ledger

Status: staged after Phase 09C. No production migration, deployment, real plan prices, real receipts, automatic collection, or entitlement enforcement.

## Scope

The private `meridian_billing` schema is independent of Dwellio's tenancy and financial tables. A product code identifies the SaaS; a product/customer pair identifies one subscription contract. Only Dwellio is registered. Another product can use its own customer identifier and adapter, without copying the financial ledger. The Dwellio binding uses the organization's actual UUID and composite foreign keys; tenant credentials and profiles are unchanged.

The core supports fixed-price monthly KES plan versions, explicit half-open monthly windows, immutable invoices and immutable verified receipt/reversal events. No billing plans or prices are seeded. Pricing versions never rewrite prior invoices. An authorized orchestration layer explicitly selects the applicable version; automatic repricing/grandfathering is not imposed. Monthly periods must have 28–31 calendar days, with adjacent windows allowed and overlaps rejected. A contract-row write serializes issuance and payment operations. The same invoice period and plan replay returns the existing invoice; conflicting terms are rejected.

## Financial rules

- Amounts are exact numeric KES with two decimals; invalid fractional amounts are rejected before storage. Partial payments are recorded against a specific issued **subscription** invoice only. The sum of verified receipts less verified full reversals determines whether that period is paid.
- A normalized verified reference cannot be booked twice or reused for a different invoice, and a duplicate matching receipt returns the original event. Excess collection is not silently applied to another invoice, another service, or a future month; it requires manual reconciliation outside this posting primitive. Future product policy may add a credit or refund workflow.
- Payment and reversal events preserve the original amount, event time, actor and verification reference. A reversal is full-only, idempotent, and cannot exceed or modify the original. It recalculates the paid amount without changing period dates.
- Dwellio's separate reference-claim adapter backfills the existing valid normalized references from rent payments, usage receipts and recorded rent reversals, and adds triggers on all four ledgers. It reserves a unique reference to the existing ledger family **or** the subscription ledger, never both, even in concurrent transactions. Old historical conflicts within the existing ledger family are preserved, not automatically corrected. Claims stay reserved after edits/deletes. This is a uniqueness guard, not another balance or charge ledger. A conflicting incoming rent/usage receipt requires reconciliation rather than dual posting. Migration takes a brief write lock on those tables during backfill; measure it in staging.
- No automatic renewals, trial/grace periods, auto-deductions, payment-provider routing, or subscription cancellation policy is chosen in this phase.

## Security and rollout

The generic mutation primitives are invoker-mode and directly accessible only to the database owner (all browser and service-role grants revoked). They do not by themselves prove actual provider receipt; Phase 11 must supply a trusted adapter which authenticates the owner/operator, checks provider identity, actual receipt by Meridian and verified amount before any write endpoint is granted. Do not use the primitives as an exposed API. Plan configuration and verified receipt/reversal privileges must be defined by Meridian in that phase. No new client-facing mutation route was added.

The read-only `subscription_account` payment-settings action derives the authenticated actor from the verified JWT; SQL independently requires an active organization owner/admin. No account is created by reading. It returns current and latest issue windows and a factual `has_paid_current_period` flag from current Nairobi date and net cash. A paid expired or future period never grants current coverage. **No existing landlord or tenant feature is gated by that flag.** Read errors are safe and no private verification evidence is returned.

Apply phase10.sql after phase09c.sql in staging and then release the updated payment-settings Edge function. The frontend does not change in this phase. Integration plans, checkout, pricing, policies, access enforcement and Meridian admin workflows follow in phases 11–13. Before production: compare live schema/grants, run staging advisors, rehearse cross-ledger guard conflicts, and verify concurrent transactions plus real provider receipt and reversal handling. No real provider calls or production schema changes made.

## Verification

- `node supabase/dwellio_v2/tests/phase10_db.mjs` — cumulative synthetic PGlite fixture, including second fixture product, plan versions, idempotency, partial payments/reversals, old/new cross-ledger references, privilege boundaries and unchanged existing records.
- Phase09B and Phase09C regressions run against the schema with Phase10 layered on in temporary copies of the existing fixtures.
- `deno test supabase/functions/dwellio-payment-settings/handler_test.ts` — request-level mocked auth and routing, using Node transform-types and a Deno.test shim here.
- Concurrent multi-connection and real staging/provider checks remain pending; this environment uses PGlite rather than a live staging database.
