import {ingestAndSettleSubscription} from "./palpluss_subscription_settlement.ts";
import type {InboxEvent} from "./palpluss_webhook.ts";
import type {StkTransaction} from "./palpluss.ts";
const id="00000000-0000-4000-8000-000000000123";
const event:InboxEvent={eventId:"fixture",transactionId:id,mode:"live",eventType:"transaction.success",payload:{fixture:true},payloadHash:"a".repeat(64)};
const tx={id,mode:"live",status:"SUCCESS"} as StkTransaction;
const check=(v:unknown)=>{if(!v)throw Error("Assertion failed")};
Deno.test("subscription settlement persists signed callback before fresh provider GET and posts only query response",async()=>{
 const calls:string[]=[];
 await ingestAndSettleSubscription(async(name,args)=>{calls.push(name);
  if(name==="subscription_ingest_event")return {outcome:"stored"};
  if(name==="subscription_event_work")return {event_id:event.eventId,transaction_id:id};
  check(args.p_query===tx);return {outcome:"confirmed"}
 },async requested=>{calls.push("provider_get");check(requested===id);return tx},event);
 check(calls.join(",")==="subscription_ingest_event,subscription_event_work,provider_get,subscription_settle_event");
});
Deno.test("ignored callbacks skip queries; unavailable settlement remains retryable",async()=>{
 await ingestAndSettleSubscription(async()=>({outcome:"ignored"}),async()=>{throw Error("unexpected lookup")},event);
 let failed=false;
 try{await ingestAndSettleSubscription(async name=>name==="subscription_ingest_event"?{outcome:"stored"}:name==="subscription_event_work"?{event_id:event.eventId,transaction_id:id}:{outcome:"awaiting_provider"},async()=>tx,event)}catch{failed=true}
 check(failed);
});
