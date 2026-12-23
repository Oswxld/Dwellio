import {PalPlussClient} from "../_shared/palpluss.ts";
import {createPalPlussWebhookHandler,createWebhookVerifier} from "../_shared/palpluss_webhook.ts";
import {ingestAndSettleSubscription} from "../_shared/palpluss_subscription_settlement.ts";
const url=Deno.env.get("SUPABASE_URL")?.replace(/\/$/,""),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const secrets=[Deno.env.get("MERIDIAN_PALPLUSS_WEBHOOK_SECRET"),Deno.env.get("MERIDIAN_PALPLUSS_PREVIOUS_WEBHOOK_SECRET")].filter((v):v is string=>!!v);
if(!url||!service||!secrets.length)throw Error("Subscription webhook is not configured");
const provider=new PalPlussClient(Deno.env.get("MERIDIAN_PALPLUSS_API_KEY")??"",Deno.env.get("MERIDIAN_PALPLUSS_CALLBACK_URL")??"");
if(provider.mode!=="live")throw Error("Live Meridian verification required");
const verify=await createWebhookVerifier(secrets);
const rpc=async(name:string,args:Record<string,unknown>)=>{
 const r=await fetch(url+"/rest/v1/rpc/dwellio_v2_"+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(args),signal:AbortSignal.timeout(6000)});
 if(!r.ok)throw Error("Subscription settlement RPC unavailable");
 return r.json();
};
Deno.serve(createPalPlussWebhookHandler({verify,ingest:event=>ingestAndSettleSubscription(rpc,id=>provider.getTransaction(id),event)}));
