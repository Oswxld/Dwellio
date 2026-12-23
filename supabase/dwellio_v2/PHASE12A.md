# Phase 12A — Expiry, renewal and delayed payment checks

Apply phase12a.sql after phase11d.sql in staging alongside the updated payment settings function and Subscription page. This migration leaves renewal disabled. It preserves historical invoices, receipts and profile data. The status display does not suspend access or trigger automatic billing.

## Renewal policy

An active organization owner or admin can choose a currently offered plan after the previous billing period ends. The next period starts on the Nairobi date of confirmation and ends one calendar month later, exclusive. The landlord pays no subscription charge for the gap. Preparing an invoice neither sends a prompt nor activates paid coverage. Repeating the same request returns the existing invoice. A changed plan version or date requires a new confirmation.

An expired invoice with no payment activity can lapse. Partial receipts, reversals, unresolved attempts and outstanding callback reviews block renewal. The billing team must reconcile those items before another invoice can be issued. The prior invoice stays in the ledger.

Renewal requires the existing invoice gates and the private subscription_checkout_settings.renewal_enabled flag. Normal payment gates and Meridian routing still apply independently. An unattempted invoice past its start date requires billing review before the end of that period.

## Delayed confirmations

DWELLIO_SUBSCRIPTION_RECOVERY_ENABLED is a separate server setting, disabled by default. With the Phase 11D Meridian credentials configured, it allows an owner or admin to request verification of an existing signed callback. The server selects the transaction from the scoped inbox and uses the Meridian provider lookup. It never initiates another prompt. Five checks per organization per minute are permitted.

A verified success for a prompt created on the invoice start date can settle during the same billing period. This retains the dates confirmed by the landlord. An expired period, conflicting evidence or a changed balance requires review. Without a signed callback the page cannot verify the payment. Previously processed review items remain untouched. No background reconciliation job or manual resolution console is included.

## Verification

Run from the project root after installing the web and SQL test dependencies.

```sh
node supabase/dwellio_v2/tests/phase11b_db.mjs --settlement --checkout --renewal
node supabase/dwellio_v2/tests/phase11d_render.mjs
npm run build
```

The payment settings handler and shared PalPluss transport, dispatch and settlement tests use synthetic responses. Confirm the real provider contract, concurrent database sessions and interactive checkout on staging before enabling live collections.
