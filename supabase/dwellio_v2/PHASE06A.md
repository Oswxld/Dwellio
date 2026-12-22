# Phase 06A — PalPluss payment-provider foundation

## Confirmed settlement model

Rent goes **directly into the landlord's verified Paybill or Till** via an explicitly selected PalPluss channel. Meridian is not a custodial collection account; there are no B2C payouts or redistribution flows in this integration. PalPluss handles the STK prompt. Service wallet fees are a separate operating cost, not tenant rent. Property, organization, tenant, invoice and amount are held in Dwellio's private attempt journal.

This phase is staged only. No secrets configured, no PalPluss API calls, no live Supabase mutation, no actual STK pushes, no financial postings, and no checkout frontend activation.

## Provider documentation reviewed

- Authentication: https://docs.palpluss.com/guides/authentication (standard Base64 Basic username + empty password)
- STK Push: https://docs.palpluss.com/api-reference/stk/initiate (explicit channelId for live, <=12 character accountReference, <=13 character description, Idempotency-Key retry semantics)
- Payment channels: https://docs.palpluss.com/api-reference/channels/create and https://docs.palpluss.com/api-reference/channels/list (Paybill/Till)
- Transaction lookup: https://docs.palpluss.com/api-reference/transactions/get (verify transaction ID, amount, phone, reference, channel, status; webhook receipt may be absent from query response)
- Webhooks: https://docs.palpluss.com/guides/webhooks and https://docs.palpluss.com/guides/webhook-signing (verify raw bytes, webhook-id, webhook-timestamp, webhook-signature, five-minute tolerance)
- Test mode: https://docs.palpluss.com/guides/test-mode (pp_test_ keys, livemode false, TEST receipt; no actual prompt or money). A test key does not need a real channel.

## Implemented

- Private property/organization route registry. Owner or admin may request a destination; only trusted platform operations can approve once verified independently. A request does not replace an active route. Live approval requires channel ID, provider account ID and matching type, shortcode and account number. The same destination may be used by multiple properties under the same organization, but not by unrelated organizations. Destination switches are blocked while unresolved payment attempts exist. Approval must be based on direct evidence of landlord ownership/authority, not merely the existence of a PalPluss channel; the verification reference is retained.
- Private payment intent journal. An authorized managed tenant session reserves a specific issued invoice, server derives the property and verified landlord route. It enforces a whole-KES amount from 1 to the smaller of the existing KES 150,000 guard or the recorded invoice balance. One unresolved intent per tenant/property/mode, request-key idempotency, global per-phone and per-tenant throttles, unique <=12 character Dwellio reference. The route and provider identities are snapshotted. A timeout does not unlock a second payment while the first might succeed.
- Provider adapter with fixed PalPluss API origin. Live requests recheck the actual channel metadata immediately before sending; the explicit approved channel is mandatory, never the provider default. The adapter sends an intent ID as Idempotency-Key, does not automatically retry ambiguous requests, distinguishes test and live, and validates provider transaction identity. It is not attached to a live browser checkout yet.
- Signed-webhook Edge handler with exact raw body HMAC validation, timestamp guard, rotating signing secrets, 64 KiB payload cap, and durable idempotent inbox before 2xx acknowledgment. Signed console test events and unrelated payouts do not create STK evidence. Test events are separated. No callback posts a payment.
- Existing Daraja tables, routines, triggers, historical payments and Auth/profiles remain untouched.

## Next release work (Phase 06B)

Connect the tenant Edge gateway to the private intent reservation and provider transport with one-sender dispatch claims. Persist provider transaction IDs even if the network outcome is uncertain; reconcile ambiguous outcomes using stable reference/Idempotency-Key and provider lookup before enabling another request. Implement an independently verified settlement gate using the signed callback + authenticated GET transaction. Verify amount/currency/phone/Dwellio reference/transaction ID/channel/provider account and receipt; transaction success alone does not prove receipt if query omits it. Missing, conflicting, reversed or unknown evidence stays in a review queue. Add atomic receipt posting and property/invoice-scoped allocation (existing auto-allocation is tenant-wide, so don't simply call the old routine when another property has arrears). Test transactions may never create real ledger payment records. Handle reversals with an auditable correction rather than deleting records. Then wire landlord destination setup/verification status, tenant checkout, polling and ledger UI. Add fresh-session/step-up safeguards before sending paid STK prompts; M-Pesa authorization itself is on the payer's phone.

Confirm the Paybill channel's configured accountNumber versus the provider accountReference behavior for bank or other fixed-account Paybills with PalPluss before live routing; examples do not settle destination ownership/account routing by themselves.

## Configuration when approved for release (not set now)

- PalPluss service account KYC, authorized payment channels for each landlord and appropriate service-wallet fee balance.
- Server-only `PALPLUSS_API_KEY` (test key first; never browser or Git), `PALPLUSS_CALLBACK_URL` fixed HTTPS URL, `PALPLUSS_WEBHOOK_SECRET` configured in PalPluss console for callback hostname, optional previous signing secret during rotation. Use a separate test environment/verified mode, and no default when initiating live. Callback deploy requires gateway JWT verification disabled for this endpoint only; HMAC is mandatory and unsigned callbacks are rejected.
- Never send or collect a tenant's M-Pesa PIN in Dwellio. Never invoke payouts.
- Provider API docs show both encoded standard Basic Auth examples and shorthand header descriptions; adapter follows the explicit authentication-guide Base64 username: form. Real test-key compatibility still must be verified before launch.
- Migrations Phase 02–05 then 06A; final Phase 06B migration and compatible Edge/frontend must be deployed together only after release approval.

## Local checks

- From `supabase/dwellio_v2/tests`, run `npm ci && node phase06a_db.mjs` (12 PostgreSQL/PGlite tests with synthetic records, complete migrations through Phase 06A).
- From `supabase/functions`, run `deno check dwellio-palpluss-webhook/index.ts && deno test _shared/palpluss_test.ts` (13 unit tests using mock transport, actual HMAC validation). No real keys/provider connection or live test.
