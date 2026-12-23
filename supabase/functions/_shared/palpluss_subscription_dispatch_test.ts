import {PalPlussClient,ProviderError,type StkIntent,type StkTransaction} from "./palpluss.ts";
import {dispatchSubscriptionAttempt} from "./palpluss_subscription_dispatch.ts";
const id=(n:number)=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const actor=id(1),attempt=id(2),channel=id(3),account=id(4),txId=id(5);
const check=(v:unknown)=>{if(!v)throw Error("Assertion failed")};
const snapshot={id:attempt,status:"submitting",mode:"live",amount:500,phone_number:"254712345678",account_reference:"MS123456789A",destination_type:"PAYBILL",shortcode:"123456",destination_account_number:"MER-FIXTURE",provider_channel_id:channel,provider_account_id:account};
const tx={id:txId,providerAccountId:account,channelId:channel,status:"PENDING",amount:500,currency:"KES",phone:snapshot.phone_number,reference:snapshot.account_reference,type:"STK",receipt:null,resultCode:null,providerRequestId:null,providerCheckoutId:null,mode:"live"} satisfies StkTransaction;
function fixture(opts:{claim?:object|null;fail?:boolean;definite?:boolean;persistFail?:boolean}={}){
 const calls:{name:string;args:Record<string,unknown>}[]=[];const sent:StkIntent[]=[];let claimed=false;
 const rpc=async(name:string,args:Record<string,unknown>)=>{calls.push({name,args});
  if(name==="subscription_claim_payment"){if(claimed)return null;claimed=true;return opts.claim===undefined?snapshot:opts.claim}
  if(opts.persistFail)throw Error("DB unavailable");
  return {status:"pending"}
 };
 const transport={mode:"live" as const,initiateSubscription:async(i:StkIntent)=>{sent.push(i);if(opts.fail)throw new ProviderError(503,"FIXTURE_FAILURE",!opts.definite);return tx}};
 return {rpc,transport,calls,sent};
}
Deno.test("subscription dispatch uses only verified snapshot and a single claim; POST success is not settlement",async()=>{
 const f=fixture();await dispatchSubscriptionAttempt(f.rpc,f.transport,actor,attempt);await dispatchSubscriptionAttempt(f.rpc,f.transport,actor,attempt)
 check(f.sent.length===1&&f.sent[0].route.channelId===channel&&f.sent[0].reference===snapshot.account_reference)
 check(f.calls[0].name==="subscription_claim_payment"&&f.calls[0].args.p_actor_id===actor)
 check(f.calls[1].name==="subscription_finish_payment"&&f.calls[1].args.p_transaction===tx)
});
Deno.test("rent reference or wrong mode cannot dispatch subscription",async()=>{
 for(const claim of [{...snapshot,account_reference:"DW123456789A"},{...snapshot,mode:"test"},{...snapshot,provider_channel_id:null}]){
  const f=fixture({claim});let failed=false;try{await dispatchSubscriptionAttempt(f.rpc,f.transport,actor,attempt)}catch{failed=true}
  check(failed&&f.sent.length===0)
 }
});
Deno.test("uncertain submission remains unresolved; failed outcome persistence never re-sends",async()=>{
 for(const definite of [false,true]){
  const f=fixture({fail:true,definite});await dispatchSubscriptionAttempt(f.rpc,f.transport,actor,attempt)
  check(f.sent.length===1&&f.calls[1].args.p_definite_rejection===definite)
 }
 const f=fixture({persistFail:true});let failed=false;try{await dispatchSubscriptionAttempt(f.rpc,f.transport,actor,attempt)}catch{failed=true}
 await dispatchSubscriptionAttempt(f.rpc,f.transport,actor,attempt);check(failed&&f.sent.length===1&&f.calls.filter(c=>c.name==="subscription_finish_payment").length===1)
});
Deno.test("shared transport verifies dedicated channel and labels subscription, with distinct idempotency reference",async()=>{
 const calls:{method:string;body:Record<string,unknown>|null;headers:Headers}[]=[];
 const fetcher=(async (_:RequestInfo|URL,init?:RequestInit)=>{
  const method=init?.method??"GET";calls.push({method,body:init?.body?JSON.parse(String(init.body)):null,headers:new Headers(init?.headers)});
  return Response.json({success:true,data:method==="GET"?{id:channel,tenantId:account,type:"PAYBILL",shortcode:"123456",accountNumber:"MER-FIXTURE"}:{transactionId:txId,tenantId:account,channelId:channel,type:"STK",status:"PENDING",amount:500,currency:"KES",phone:snapshot.phone_number,accountReference:snapshot.account_reference}})
 }) as typeof fetch;
 const client=new PalPlussClient("pp_live_fixture","https://fixture.example/subscription-webhook",fetcher)
 const intent:StkIntent={attemptId:attempt,mode:"live",amount:500,reference:snapshot.account_reference,phone:snapshot.phone_number,route:{mode:"live",channelId:channel,providerAccountId:account,destinationType:"PAYBILL",shortcode:"123456",accountNumber:"MER-FIXTURE"}};
 await client.initiateSubscription(intent);
 check(calls.length===2&&calls[0].method==="GET"&&calls[1].method==="POST"&&calls[1].body?.transactionDesc==="Dwellio subscription"&&calls[1].body?.channelId===channel)
 check(calls[1].headers.get("Idempotency-Key")===attempt);
 let failed=false;try{await client.initiate(intent)}catch{failed=true}check(failed&&calls.length===2)
});
