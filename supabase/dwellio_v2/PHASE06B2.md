# Phase 06B2 — Rent FIFO and managed tenant checkout

The product decision is **oldest unpaid invoice first, within the tenant's
property and organization**. No tenant-selected invoice payment or one-off
landlord bill feature. The previous Phase 06B1 invoice-specific code was staged
only. Phase 06B2 replaces it; apply before enabling payments. The migration
explicitly stops if the PalPluss attempt journal is not empty (does not delete
existing attempts or ledger history). Other existing payments/allocations,
manual payment and Daraja behavior, Auth and profiles are preserved.

## Core
- Payment intent is scoped to property + organization + tenant, not invoice.
  The server derives all identifiers from the managed session and property
  invoices, uses the verified property channel and a unique attempt reference,
  and enforces the aggregate outstanding amount (whole KES, max 150,000).
- Oldest-first uses existing due date, issued time, created time, then invoice
  UUID. Full confirmed amounts allocate in order to multiple eligible invoices
  in one atomic posting. Another property’s arrears are not eligible. Linked
  allocations are immutable, exact, bounded by remaining payment, and cannot
  be duplicated. If scoped balance drops below the received amount before
  verification, hold for review rather than allocate funds elsewhere.
- Previously unclaimed reservations expire after two minutes; submitted,
  pending and uncertain requests do not silently expire or resend. The
  dispatcher rechecks the original session, credential version, account,
  destination and balance at claim time. Verification uses the prior signed
  webhook and independent authenticated query settlement gate.
- Step-up uses the managed tenant's existing Dwellio password/PIN hash,
  credential version and rate limits. The service verifies it; no Supabase
  Auth user or email is created. No M-Pesa PIN is requested.
- Tenant home and invoice links lead to /tenant/payments. Show property
  total, optional whole-KES partial amount, M-Pesa payer phone, Dwellio password,
  route availability, pending/review/terminal status, receipt and actual
  allocation splits. The browser polls only Dwellio's durable journal for up
  to five minutes; refresh remains available. No client-controlled mode,
  channel ID, invoice ID, organization ID or tenant ID in the checkout API.

## Runtime flags (default disabled)
- PALPLUSS_CHECKOUT_MODE: disabled (default), test, or live.
- PALPLUSS_CHECKOUT_ENABLED=true requires PALPLUSS_RECONCILIATION_ENABLED=true.
- Live additionally requires PALPLUSS_LIVE_PROMPTS_ENABLED=true and
  PALPLUSS_LIVE_SETTLEMENT_ENABLED=true. The credential prefix must match
  the configured mode, and the callback must be fixed HTTPS.
- Never enable these flags until provider configuration and test-key
  compatibility have been verified. Keep the existing Phase 06A/B1
  signature, channel and provider-account checks. See their release notes.
- No migration, key change, API call, STK or deployment performed in production.

## Verification
- Isolated SQL/PGlite integration checks through Phase 06B2 (20 pass), including
  separate property arrears, multi-invoice FIFO, duplicates, wrong scope,
  receipt details, session revocation, simulated separation and profiles.
- Deno type check and 21 managed tenant handler tests pass; 4 new checkout
  tests. Used an offline import map to the already installed pinned
  @noble/hashes 2.4.0 package because public registry access is blocked in the
  executor. The committed dependency import is unchanged.
- Frontend TypeScript + Vite production build succeeds (existing large chunk
  warning). Local mobile browser regression uses a mocked provider and service
  API to verify disabled checkout, property amount, password step-up, exactly
  one prompt request, pending reload, confirmed split receipt, invoice
  navigation and sign-out. No real M-Pesa prompt.
- Before release: run SQL advisors on deployed/test Supabase, test real
  PalPluss test credentials and actual field compatibility, confirm Paybill
  accountReference vs accountNumber routing with provider, configure approved
  landlord channels, verify callback retry/scheduled reconciliation, and build
  operational review/correction screens. Landlord payment settings UI and
  scheduled reconciliation remain the next phase; no automatic reversal
  correction or excess payment redistribution is enabled.
