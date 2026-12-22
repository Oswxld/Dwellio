import { createPalPlussWebhookHandler, createWebhookVerifier, WebhookError } from "../_shared/palpluss_webhook.ts";
import { PalPlussClient } from "../_shared/palpluss.ts";
import { reconcileStoredEvent, type Rpc } from "../_shared/palpluss_settlement.ts";
const projectUrl=Deno.env.get("SUPABASE_URL")?.replace(/\/$/,"");
const serviceRole=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const secret=Deno.env.get("PALPLUSS_WEBHOOK_SECRET");
const previous=Deno.env.get("PALPLUSS_WEBHOOK_PREVIOUS_SECRET");
if(!projectUrl||!serviceRole||!secret)throw new Error("PalPluss signed webhook configuration missing");
const verify=await createWebhookVerifier([secret,...(previous?[previous]:[])]);
const rpc:Rpc=async(name,args)=>{
  const r=await fetch(projectUrl+"/rest/v1/rpc/dwellio_v2_"+name,{
    method:"POST",headers:{apikey:serviceRole,Authorization:"Bearer "+serviceRole,"Content-Type":"application/json"},
    body:JSON.stringify(args),signal:AbortSignal.timeout(5000),
  });
  if(!r.ok){
    if(name==="ingest_palpluss_webhook"&&r.status===409)throw new WebhookError(409,"Callback identifier conflict");
    if(name==="ingest_palpluss_webhook"&&r.status===400)throw new WebhookError(400,"Invalid callback evidence");
    throw new Error("Payment evidence RPC unavailable");
  }
  return r.json();
};
// Ingress can be used with only its signing secret; by default no provider
// requests or ledger postings occur. Explicit release flags and key required.
let client:PalPlussClient|null=null;
if(Deno.env.get("PALPLUSS_RECONCILIATION_ENABLED")==="true"){
  client=new PalPlussClient(Deno.env.get("PALPLUSS_API_KEY")??"",Deno.env.get("PALPLUSS_CALLBACK_URL")??"");
  if(client.mode==="live"&&Deno.env.get("PALPLUSS_LIVE_SETTLEMENT_ENABLED")!=="true")
    throw new Error("Live settlement is not enabled");
}
Deno.serve(createPalPlussWebhookHandler({
  verify,
  ingest:async event=>{
    await rpc("ingest_palpluss_webhook",{p_event_id:event.eventId,p_transaction_id:event.transactionId,p_mode:event.mode,
      p_event_type:event.eventType,p_payload:event.payload,p_payload_sha256:event.payloadHash});
    // Durable inbox is written first, then independently checked. Temporary
    // provider outages/pending queries return 503 to request webhook retry.
    // Different modes are retained separately and never queried using this key.
    if(client&&client.mode===event.mode){
      const result=await reconcileStoredEvent(rpc,client,event.eventId);
      if(result.outcome==="awaiting_provider")throw new Error("Awaiting provider confirmation");
    }
  }
}));
