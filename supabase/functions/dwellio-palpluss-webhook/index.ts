import { createPalPlussWebhookHandler, createWebhookVerifier, WebhookError } from "../_shared/palpluss_webhook.ts";
const projectUrl=Deno.env.get("SUPABASE_URL")?.replace(/\/$/,"");
const serviceRole=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const secret=Deno.env.get("PALPLUSS_WEBHOOK_SECRET");
const previous=Deno.env.get("PALPLUSS_WEBHOOK_PREVIOUS_SECRET");
if(!projectUrl||!serviceRole||!secret)throw new Error("PalPluss signed webhook configuration missing");
const verify=await createWebhookVerifier([secret,...(previous?[previous]:[])]);
Deno.serve(createPalPlussWebhookHandler({
  verify,
  ingest:async event=>{
    const r=await fetch(projectUrl+"/rest/v1/rpc/dwellio_v2_ingest_palpluss_webhook",{
      method:"POST",headers:{apikey:serviceRole,Authorization:"Bearer "+serviceRole,"Content-Type":"application/json"},
      body:JSON.stringify({p_event_id:event.eventId,p_transaction_id:event.transactionId,p_mode:event.mode,
        p_event_type:event.eventType,p_payload:event.payload,p_payload_sha256:event.payloadHash}),
      signal:AbortSignal.timeout(5000),
    });
    if(!r.ok){
      if(r.status===409)throw new WebhookError(409,"Callback identifier conflict");
      if(r.status===400)throw new WebhookError(400,"Invalid callback evidence");
      throw new Error("Unable to store callback");
    }
  }
}));
