# Phase 06B1 — Verified PalPluss settlement and dispatch core

Staged on develop/dwellio-v2 only. Apply after phase06a.sql. No live schema
changes, provider calls, keys or deployments were made. Tenant checkout is still
disabled. Rent is routed directly to the verified landlord; no payouts.

## Settlement invariant

1. The existing scoped intent reservation derives the verified property route
   from the managed tenant's invoice. A service-only claim atomically moves a
   current reserved attempt to submitting. Only one request can send; an expired
   reservation or changed invoice/account/destination cannot send. Never retry
   an ambiguous submission. The server-only dispatcher stores the normalized
   provider response upon return; when persistence fails, the original attempt
   remains held. A signed event plus independent GET may recover an absent
   provider transaction ID using the unique reference.
2. The HMAC-verified inbox receives the callback before any settlement. A
   server-only reconciler fetches the exact provider transaction by UUID using
   the correct mode's key. It reconciles the stored signed event with the GET,
   validating amount, phone, currency, reference, type, provider account,
   channel, transaction ID, terminal status and receipt/result code. The
   documented callback may omit channel: the independent live lookup must
   contain the approved channel and provider account. If query receipt is
   absent, the matching signed receipt is required; if both contain one, they
   must agree. A null/mismatched live query channel is held, never guessed.
3. Only verified live success posts a completed payment with an immutable
   attempt link, unique normalized M-Pesa receipt, one full allocation to the
   selected invoice, and an audit record in one transaction. Existing manual
   and Daraja payment allocation behavior is preserved. No cross-property
   allocation or mutation/deletion of linked receipt history is allowed.
   Other invoice balances are unchanged. Test success never posts to the ledger.
4. A terminal failure/cancellation/expiration with matching evidence ends the
   attempt. Pending or unavailable verification remains held. Receipt reuse,
   conflicting evidence, invoice amount changed while awaiting approval, and
   reversals go to review rather than guessing an accounting treatment.
   For a reversal after settlement, the original payment remains intact; the
   operator must apply an auditable financial correction (not yet implemented).
   A receipt found already manually recorded requires review, not duplicate posting.

## Runtime and release conditions

Webhook ingress continues to verify signatures and persist before acknowledgement.
With `PALPLUSS_RECONCILIATION_ENABLED=true` and correctly configured
`PALPLUSS_API_KEY` and `PALPLUSS_CALLBACK_URL` it also processes the durable
event. Live settlement additionally requires
`PALPLUSS_LIVE_SETTLEMENT_ENABLED=true`; default is inbox-only. Temporary GET
or DB failures and status pending return 503 for provider retry. Different
modes stay separate. All payment RPCs are service-role-only. No browser can
claim arbitrary attempts or provide provider evidence.

Provider documentation reviewed:
- https://docs.palpluss.com/api-reference/transactions/get
- https://docs.palpluss.com/guides/webhooks
- https://supabase.com/docs/guides/getting-started/api-keys

## Verification

- 17 isolated PGlite/SQL checks (complete synthetic Phase 02–06B1 schema):
  single claim, authorized service calls, signed inbox + lookup, successful
  receipt/selected invoice allocation, cross-property arrears untouched,
  immutable scoped records, duplicate receipt, reversal review, unknown
  submission recovery, mode isolation, terminal cancellation, stale claim,
  changed invoice hold, legacy allocation and untouched profiles/Auth.
- 20 Deno checks (13 Phase 6A regressions + 7 settlement transport tests).
- Deno type-check of the webhook entry point.
- Read-only schema comparison of live ledger trigger/RLS and normalized
  M-Pesa reference duplicates (zero duplicate groups). No production migration.

## Remaining before enabling payment checkout

Phase 06B2 needs tenant session + password step-up integration, landlord
destination onboarding/status and operations verification UI, frontend
checkout, receipt/status display, bounded scheduled reconciliation for
undelivered callbacks, and operator resolution for uncertain outcomes/reversals.
If a payment arrives after invoice change or the provider fails to expose the
approved channel in GET, operators must resolve it; no automatic reallocations.
The Paybill accountNumber vs accountReference contract, actual key
authentication, and real provider response field compatibility are not yet
confirmed with a PalPluss test account. Keep live disabled until verified.
No IP/payer PII/secret should be written to client logs or returned to browser.
