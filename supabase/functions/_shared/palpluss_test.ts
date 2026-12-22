import { PalPlussClient, ProviderError, normalizeKenyanPhone, type StkIntent, type VerifiedRoute } from "./palpluss.ts";
import { createPalPlussWebhookHandler, createWebhookVerifier } from "./palpluss_webhook.ts";
function assert(condition:unknown,message="Assertion failed"){if(!condition)throw new Error(message)}
function equal(actual:unknown,expected:unknown){assert(JSON.stringify(actual)===JSON.stringify(expected),"Unexpected result")}
async function rejects(fn:()=>Promise<unknown>, code?:string){
  try{await fn()}catch(e){if(code)assert(e instanceof ProviderError&&e.code===code);return}
  throw new Error("Expected operation to fail")
}
const channelId="00000000-0000-4000-8000-000000000010";
const accountId="00000000-0000-4000-8000-000000000011";
const txId="00000000-0000-4000-8000-000000000020";
const attemptId="00000000-0000-4000-8000-000000000030";
const callback="https://fixture.example.test/functions/v1/dwellio-palpluss-webhook";
const route:VerifiedRoute={mode:"live",channelId,providerAccountId:accountId,destinationType:"PAYBILL",shortcode:"123456",accountNumber:"FIXTURE001"};
const intent:StkIntent={attemptId,mode:"live",amount:1500,phone:"0712345678",reference:"DW123456789A",route};
const channel={id:channelId,tenantId:accountId,type:"PAYBILL",shortcode:"123456",accountNumber:"FIXTURE001",isDefault:false};
const tx={transactionId:txId,tenantId:accountId,channelId,type:"STK",status:"PENDING",amount:1500,currency:"KES",phone:"254712345678",accountReference:"DW123456789A"};
const ok=(data:unknown,livemode?:boolean)=>Response.json({success:true,data,...(livemode===undefined?{}:{livemode})});
function provider(options:{changeChannel?:boolean; wrongAmount?:boolean; wrongChannel?:boolean; modeMismatch?:boolean; networkFail?:boolean}={}){
  const calls:{url:string;method:string;headers:Headers;body:Record<string,unknown>|null}[]=[];
  const transport=(async (input:RequestInfo|URL, init?:RequestInit)=>{
    const url=String(input),method=init?.method??"GET",headers=new Headers(init?.headers);
    const body=init?.body?JSON.parse(String(init.body)):null;calls.push({url,method,headers,body});
    if(url.endsWith("/payment-wallet/channels/"+channelId))return ok({...channel,...(options.changeChannel?{shortcode:"999999"}:{})});
    if(url.endsWith("/payments/stk")){
      if(options.networkFail)throw Error("network");
      return ok({...tx,...(options.wrongAmount?{amount:1501}:{}),...(options.wrongChannel?{channelId:attemptId}:{})},options.modeMismatch?false:undefined);
    }
    if(url.endsWith("/transactions/"+txId))return ok({transaction_id:txId,tenant_id:accountId,channel_id:channelId,type:"STK",
      status:"SUCCESS",amount:1500,currency:"KES",phone_number:"254712345678",external_reference:intent.reference,
      result_code:"0",mpesa_receipt:"FIXTURE123"});
    throw Error("Unexpected URL");
  }) as typeof fetch;
  return {calls,client:new PalPlussClient("pp_live_fixture_only",callback,transport)};
}
Deno.test("live STK routes exclusively through exact verified landlord channel; persistent idempotency key",async()=>{
  const f=provider();const result=await f.client.initiate(intent);
  equal(result.id,txId);equal(f.calls.length,2);equal(f.calls[0].method,"GET");equal(f.calls[1].method,"POST");
  equal(f.calls[1].headers.get("Authorization"),"Basic "+btoa("pp_live_fixture_only:"));
  equal(f.calls[1].headers.get("Idempotency-Key"),attemptId);
  equal(f.calls[1].body,{amount:1500,phone:"254712345678",accountReference:intent.reference,transactionDesc:"Dwellio rent",callbackUrl:callback,channelId});
});
Deno.test("changed destination, missing channel or mismatched mode prevents any live POST",async()=>{
  const f=provider({changeChannel:true});await rejects(()=>f.client.initiate(intent),"DESTINATION_CHANGED");equal(f.calls.length,1);
  const g=provider();await rejects(()=>g.client.initiate({...intent,route:{...route,channelId:null}}));equal(g.calls.length,0);
  await rejects(()=>g.client.initiate({...intent,mode:"test"}));equal(g.calls.length,0);
});
Deno.test("mismatching provider amount/channel and simulated live responses fail closed",async()=>{
  for(const options of [{wrongAmount:true},{wrongChannel:true},{modeMismatch:true}]){
    const f=provider(options);await rejects(()=>f.client.initiate(intent),options.modeMismatch?"MODE_MISMATCH":"TRANSACTION_MISMATCH");equal(f.calls.length,2);
  }
});
Deno.test("test STK explicitly omits channel and requires livemode false",async()=>{
  const calls:Record<string,unknown>[]=[];
  const transport=(async (_:RequestInfo|URL,init?:RequestInit)=>{
    calls.push(JSON.parse(String(init?.body)));return ok({...tx,tenantId:null,channelId:null},false);
  }) as typeof fetch;
  const client=new PalPlussClient("pp_test_fixture_only",callback,transport);
  const simulated:StkIntent={...intent,mode:"test",route:{...route,mode:"test",channelId:null,providerAccountId:null}};
  equal((await client.initiate(simulated)).mode,"test");assert(!("channelId" in calls[0]));
  await rejects(()=>client.initiate({...simulated,route:{...simulated.route,channelId}}));
});
Deno.test("GET reconciliation normalizes documented snake case and preserves receipt",async()=>{
  const f=provider();const result=await f.client.getTransaction(txId);equal(result.status,"SUCCESS");equal(result.receipt,"FIXTURE123");
});
Deno.test("uncertain network outcome sends no automatic duplicate POST",async()=>{
  const f=provider({networkFail:true});
  try{await f.client.initiate(intent);throw Error("Expected rejection")}catch(e){assert(e instanceof ProviderError&&e.uncertain&&e.code==="NETWORK_OUTCOME_UNKNOWN")}
  equal(f.calls.filter(x=>x.method==="POST").length,1);
});
Deno.test("normalizes accepted Kenya phone formats, rejects invalid numbers",()=>{
  for(const p of ["0712345678","+254712345678","254712345678"])equal(normalizeKenyanPhone(p),"254712345678");
  let rejected=false;try{normalizeKenyanPhone("12345")}catch{rejected=true}assert(rejected)
});
const encoder=new TextEncoder();
const key=new Uint8Array(32).fill(7);
const secret="whsec_"+btoa(String.fromCharCode(...key));
const previousKey=new Uint8Array(32).fill(9);
const previousSecret="whsec_"+btoa(String.fromCharCode(...previousKey));
const event={event:"transaction.updated",event_type:"transaction.success",transaction:{id:txId,type:"STK",status:"SUCCESS",amount:1500,currency:"KES",phone_number:"254712345678",external_reference:intent.reference,mpesa_receipt:"FIXTURE123"}};
async function sign(body:string,id="evt_fixture",timestamp=Math.floor(Date.now()/1000),bytes=key){
  const imported=await crypto.subtle.importKey("raw",bytes,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=new Uint8Array(await crypto.subtle.sign("HMAC",imported,encoder.encode(id+"."+timestamp+"."+body)));
  return new Headers({"content-type":"application/json","webhook-id":id,"webhook-timestamp":String(timestamp),"webhook-signature":"v1,"+btoa(String.fromCharCode(...signature))});
}
function request(body:string,headers:Headers){return new Request("https://fixture.example.test/webhook",{method:"POST",headers,body})}
Deno.test("only valid signed callbacks reach durable inbox; duplicate deliveries safe",async()=>{
  const verify=await createWebhookVerifier([secret]);const inbox=new Map();
  const handler=createPalPlussWebhookHandler({verify,ingest:async e=>{inbox.set(e.eventId,e)}});
  const body=JSON.stringify(event),headers=await sign(body);
  equal((await handler(request(body,headers))).status,200);
  equal((await handler(request(body,headers))).status,200);
  equal(inbox.size,1);equal(inbox.get("evt_fixture").transactionId,txId);equal(inbox.get("evt_fixture").mode,"live");
  equal((await handler(request(body.replace("1500","2500"),headers))).status,400);
  equal((await handler(request(body,new Headers({"content-type":"application/json"})))).status,400);
  equal(inbox.size,1);
});
Deno.test("stale/future signatures and invalid timestamp rejected; previous secret can rotate",async()=>{
  const verify=await createWebhookVerifier([secret,previousSecret]);let stored=0;
  const handler=createPalPlussWebhookHandler({verify,ingest:async()=>{stored++}});
  const body=JSON.stringify(event);
  equal((await handler(request(body,await sign(body,"old",Math.floor(Date.now()/1000)-301)))).status,400);
  equal((await handler(request(body,await sign(body,"future",Math.floor(Date.now()/1000)+301)))).status,400);
  const bad=await sign(body);bad.set("webhook-timestamp","NaN");equal((await handler(request(body,bad))).status,400);
  equal((await handler(request(body,await sign(body,"rotated",Math.floor(Date.now()/1000),previousKey)))).status,200);equal(stored,1);
});
Deno.test("test callback tagged separately and mismatched mode rejected; no payouts",async()=>{
  const verify=await createWebhookVerifier([secret]);const modes:string[]=[];
  const handler=createPalPlussWebhookHandler({verify,ingest:async e=>{modes.push(e.mode)}});
  const body=JSON.stringify({...event,livemode:false});const headers=await sign(body);headers.set("X-PalPluss-Livemode","false");
  equal((await handler(request(body,headers))).status,200);equal(modes,["test"]);
  headers.set("X-PalPluss-Livemode","true");equal((await handler(request(body,headers))).status,400);
  const payout=JSON.stringify({...event,transaction:{...event.transaction,type:"B2C"}});
  equal((await handler(request(payout,await sign(payout)))).status,200);equal(modes,["test"]);
});
Deno.test("inbox failure returns retryable status instead of falsely acknowledging",async()=>{
  const verify=await createWebhookVerifier([secret]);
  const handler=createPalPlussWebhookHandler({verify,ingest:async()=>{throw Error("DB unavailable")}});
  const body=JSON.stringify(event);equal((await handler(request(body,await sign(body)))).status,503);
});
Deno.test("verified landlord Till does not require Paybill account number",async()=>{
  const till:VerifiedRoute={...route,destinationType:"TILL_NUMBER",shortcode:"543210",accountNumber:null};
  let posts=0;
  const transport=(async(input:RequestInfo|URL)=>String(input).endsWith("/payment-wallet/channels/"+channelId)
    ?ok({...channel,type:"TILL_NUMBER",shortcode:"543210",accountNumber:null})
    :(posts++,ok(tx))) as typeof fetch;
  const client=new PalPlussClient("pp_live_fixture_only",callback,transport);
  equal((await client.initiate({...intent,route:till})).id,txId);equal(posts,1)
});
Deno.test("signed console webhook test acknowledges without creating payment evidence",async()=>{
  const verify=await createWebhookVerifier([secret]);let stored=0;
  const handler=createPalPlussWebhookHandler({verify,ingest:async()=>{stored++}});
  const body=JSON.stringify({event:"webhook.test",event_type:"webhook.test"});
  equal((await handler(request(body,await sign(body)))).status,200);equal(stored,0);
});
