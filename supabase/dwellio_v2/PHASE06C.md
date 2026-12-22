# Phase 06C — Landlord destination settings & Meridian approval

Apply after 06B2. No live SQL, operator creation, provider key, channel creation,
STK prompts, or deployment were performed. Existing profiles, Auth accounts,
payments, and allocation ledger are not modified.

## Product flow

- Authenticated org owner/admin selects property in Settings → Payments,
  submits legal merchant name, Paybill/account number or Till, and sees pending
  or approved state. They can assign an already approved destination from
  another property in their own organization with no new provider POST.
- Meridian payment operations at /ops/payment-destinations is separate from
  landlord organization roles. It authenticates a verified-email Supabase
  user, then checks private payment_operators by user UUID on every operation.
  Operators must independently establish merchant authority before supplying
  the evidence reference and choosing Approve & Activate. No KYC documents,
  Daraja credentials or M-Pesa PIN are requested by this UI.
- Live API registration is explicitly off until
  PALPLUSS_CHANNEL_REGISTRATION_ENABLED=true. When enabled, server-held
  PALPLUSS_API_KEY must be a live key. This flag alone cannot enable checkout.
  The gateway claims the request once, sends a single channel creation POST
  with isDefault=false, and verifies the returned channel with an independent
  GET by ID, matching the deterministic name, type, shortcode, account number
  and provider account. Existing verified channels in the same org are reused.
- 202 provider approval is stored and never activates a channel. Ambiguous
  request outcomes remain held in needs_review (or registering if DB persistence
  fails), without automatic retry or deletion. An operator must recover the
  existing channel ID from PalPluss; GET must match the previously claimed
  route, then persist/activate. A known reused channel's ID is retained.
  Active replacement waits until unresolved STK attempts are resolved.
- Owner/admin assignment, rejection, registration, provider result and
  activation audit existing organization audit logs. No existing active
  route is disabled by a pending or rejected replacement.

## Release

Bootstrap only authorised Meridian staff via privileged database operation
on dwellio_private.payment_operators(user_id). Never give the browser/service
key to an operator. The operator table starts empty and access is default-deny.
The server authenticates each request via Supabase Auth GET /auth/v1/user.
Configure DWELLIO_ALLOWED_ORIGINS; the gateway uses service-only restricted RPCs.
Use the same project and release checks as the other Dwellio v2 functions.
Review provider multi-landlord permission and KYC/ownership process, confirm
accountNumber/reference semantics, and verify actual channel response fields
and 202 approval lifecycle with PalPluss before allowing real money. Provider
approval recovery is an explicit operator action; no automated provider
approval poll or channel deletion. If provider response or outcome is
uncertain, do not create more channels to guess.

## Checks

- 8 PGlite SQL tests through Phase 06C: browser RPC access, owner/org scope,
  operator permit, one-sender, mismatched destination rejection, reusable
  channel, cross-org denial, pending/review and replacement, no profile/Auth
  or ledger changes.
- 6 Deno mock gateway/transport tests: spoofing, flags, attestation, pending,
  unknown, reuse, recovery, GET match and provider URL. Type check passes.
- TypeScript/Vite production build succeeds; pre-existing large chunk warning.
  Browser UI smoke test not performed in this phase.
- Dwellio's prior Phase 06B2 FIFO settlement remains unchanged.

Next: usage-based landlord transaction charge journal and statements (not
yet collecting charges), bounded transaction reconciliation, platform review
and auditable financial corrections, financial dashboard. PalPluss service
wallet fees must be assigned to the landlord that incurred each actual
charge; do not assume all initiation outcomes are chargeable or apply a fee
schedule before actual provider reconciliation.
