# Phase 16N — Stitch 13 resident profile

The profile uses a resident-scoped query under the existing organization and table RLS; directory filtering and historical unit labels retain their previous behavior. The identification field is queried only for the selected resident. It is masked to the last two characters before being added to frontend profile state; the original remains in the authorized API response, not in the displayed record or directory. A future database-side masking endpoint would avoid returning the original altogether.

Current and proposed tenancies are distinguished from ended or rejected proposals. History contains accepted/current and ended leases; it excludes drafts, pending acceptance and declined proposals. A former resident's header does not reuse historical rent or unit assignment, and the previous inspection/settlement record remains accessible. The historical lease state is not proof of a settled financial balance.

Recent activity combines the existing invoice and notice records with the scoped statement endpoint; payment dates and reversal status are actual ledger values. Failed statement or identity reads do not fabricate information.

No migrations, Edge deployments or production changes in this phase.

Local regression:
- `node supabase/dwellio_v2/tests/phase16n_resident_profile.mjs`
- `node supabase/dwellio_v2/tests/phase16k_tenant_directory.mjs`
- `npm run build`

Interactive browser checks remain outstanding because the local Chromium wrapper has no installed browser binary.
