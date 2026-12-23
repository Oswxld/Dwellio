import { createPaymentSettingsHandler,HttpError } from "./handler.ts";
import { ChannelClient } from "../_shared/palpluss_channels.ts";
import { UsageHistoryClient } from "../_shared/palpluss_usage.ts";
import { PalPlussClient } from "../_shared/palpluss.ts";
const url=Deno.env.get("SUPABASE_URL")?.replace(/\/$/,""),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if(!url||!anon||!service)throw Error("Supabase configuration missing");
const allowed=new Set((Deno.env.get("DWELLIO_ALLOWED_ORIGINS")??"").split(",").map(v=>v.trim()).filter(Boolean));
const enabled=Deno.env.get("PALPLUSS_CHANNEL_REGISTRATION_ENABLED")==="true";
const usageEnabled=Deno.env.get("PALPLUSS_USAGE_IMPORT_ENABLED")==="true";
const recoveryEnabled=Deno.env.get("PALPLUSS_RECOVERY_ENABLED")==="true";
const recoveryClient=recoveryEnabled?new PalPlussClient(Deno.env.get("PALPLUSS_API_KEY")??"",Deno.env.get("PALPLUSS_CALLBACK_URL")??""):undefined;
if(recoveryClient&&recoveryClient.mode!=="live")throw Error("Recovery requires a live PalPluss key");
// A broken subscription configuration must never interrupt rent operations.
function subscriptionTransport(){
 if(Deno.env.get("DWELLIO_SUBSCRIPTION_PAYMENT_ENABLED")!=="true"&&Deno.env.get("DWELLIO_SUBSCRIPTION_RECOVERY_ENABLED")!=="true")return;
 const callback=Deno.env.get("MERIDIAN_PALPLUSS_CALLBACK_URL");
 if(!callback||callback!==url+"/functions/v1/dwellio-subscription-webhook"||!Deno.env.get("MERIDIAN_PALPLUSS_WEBHOOK_SECRET"))return;
 try{
  const client=new PalPlussClient(Deno.env.get("MERIDIAN_PALPLUSS_API_KEY")??"",callback);
  if(client.mode==="live")return client;
 }catch{console.error("Meridian subscription checkout configuration unavailable")}
}
const meridian=subscriptionTransport();
Deno.serve(createPaymentSettingsHandler({
 subscriptionTransport:Deno.env.get("DWELLIO_SUBSCRIPTION_PAYMENT_ENABLED")==="true"?meridian:undefined,
 subscriptionLookup:meridian&&Deno.env.get("DWELLIO_SUBSCRIPTION_RECOVERY_ENABLED")==="true"?id=>meridian.getTransaction(id):undefined,
 exceptionEnabled:Deno.env.get("PALPLUSS_EXCEPTION_RECOVERY_ENABLED")==="true",
 recovery:recoveryClient?{getTransaction:id=>recoveryClient.getTransaction(id)}:undefined,
 origins:allowed,provider:enabled?new ChannelClient(Deno.env.get("PALPLUSS_API_KEY")??""):undefined,
 billingEnabled:Deno.env.get("PALPLUSS_USAGE_BILLING_ENABLED")==="true",
 subscriptionInvoiceEnabled:Deno.env.get("DWELLIO_SUBSCRIPTION_INVOICE_ENABLED")==="true",
 rentReversalsEnabled:Deno.env.get("DWELLIO_RENT_REVERSALS_ENABLED")==="true",
 usage:usageEnabled?new UsageHistoryClient(Deno.env.get("PALPLUSS_API_KEY")??""):undefined,
 authenticate:async jwt=>{
  const r=await fetch(url+"/auth/v1/user",{headers:{apikey:anon,Authorization:"Bearer "+jwt},signal:AbortSignal.timeout(5000)});
  if(!r.ok)throw new HttpError(r.status>=500?503:401,"Unable to verify signed-in user");
  const user=await r.json();if(typeof user.id!=="string"||!user.email_confirmed_at)throw new HttpError(403,"Verified email account required");return user.id;
 },
 rpc:async(name,args)=>{
  const r=await fetch(url+"/rest/v1/rpc/dwellio_v2_"+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},
   body:JSON.stringify(args),signal:AbortSignal.timeout(6000)});
  if(!r.ok){const err=await r.json().catch(()=>({}));const status=Number(String(err.code??"").replace(/^PT/,""));
   if(name==="landlord_tenant_statement"&&[400,401,403,404].includes(status))throw new HttpError(status,status===400?"Invalid statement period or page":status===404?"Tenant not found":"Statement access denied");
   if(name==="subscription_recheck_work"&&status===429)throw new HttpError(429,"Wait a minute before checking this payment again.");
   if(name==="subscription_start_checkout"&&[400,401,403,404,409,429,503].includes(status))
    throw new HttpError(status,status===429?"Too many payment requests. Wait ten minutes.":status===409?"Payment details changed. Refresh to check the invoice.":status===503?"M-Pesa checkout is unavailable.":"Unable to start payment for this invoice.");
   if(name.startsWith("subscription_")&&[400,401,403,404,409,503].includes(status))throw new HttpError(status,status===409?"Subscription plan or billing period changed. Refresh your account.":status===503?"Subscription invoicing is disabled":status===400?"Invalid subscription request":"Subscription account access denied");
   if(name==="financial_dashboard"&&[400,401,403,404].includes(status))throw new HttpError(status,status===400?"Select a valid billing month":"Financial dashboard access denied");
   if([400,401,403,404,409].includes(status)&&(/exception/.test(name)))throw new HttpError(status,status===409?"Exceptional confirmation blocked: check signed callback, provider evidence, receipt uniqueness and current property balance.":status===403?"Access denied":status===404?"Verified evidence unavailable":"Invalid receiving account evidence");
   if([400,401,403,404,409].includes(status)&&(/recovery/.test(name)))throw new HttpError(status,status===409?"Wait before checking again or refresh the recovery queue.":status===403?"Operations access required":status===404?"Recovery attempt unavailable":"Invalid recovery request");
   if([400,401,403,404,409].includes(status)&&(/rent_reversal/.test(name)))throw new HttpError(status,status===409?"Reversal already recorded, reference in use, or original invoice balance requires reconciliation.":status===403?"Only this organisation’s owner or admin may record a reversal.":status===404?"Verified rent receipt not found":"Invalid reversal request");
   if([400,401,403,404,409].includes(status)&&(/usage/.test(name)))throw new HttpError(status,status===409?"Usage operation blocked. Check scan coverage, unresolved evidence, chronological statements or duplicate receipt.":status===403?"Access denied":status===404?"Usage record not found":"Invalid usage request");
   if([400,401,403,404,409].includes(status))throw new HttpError(status,status===409?(name==="import_usage_page"?"Wallet entry conflicts with existing evidence; review required":"Destination is unavailable or has unresolved registration/payment activity"):status===403?"Access denied":status===404?"Destination not found":"Invalid request");
   throw Error("Destination RPC unavailable")}
  return r.json();
 }
}));

