import {identifier,object} from "./palpluss_channels.ts";
import type {InboxEvent} from "./palpluss_webhook.ts";
import type {StkTransaction} from "./palpluss.ts";
type Rpc=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
export async function ingestAndSettleSubscription(rpc:Rpc,lookup:(id:string)=>Promise<StkTransaction>,event:InboxEvent){
 const stored=object(await rpc("subscription_ingest_event",{p_event_id:event.eventId,p_transaction_id:event.transactionId,p_mode:event.mode,
  p_event_type:event.eventType,p_payload:event.payload,p_payload_hash:event.payloadHash}));
 if(stored.outcome==="ignored")return;
 if(stored.outcome!=="stored")throw Error("Subscription inbox unavailable");
 const work=await rpc("subscription_event_work",{p_event_id:event.eventId});
 if(work===null)return;
 const w=object(work),id=identifier(w.transaction_id);
 if(w.event_id!==event.eventId||id!==event.transactionId)throw Error("Subscription event mismatch");
 const tx=await lookup(id);
 if(tx.mode!=="live"||tx.id!==id)throw Error("Subscription lookup mismatch");
 const result=object(await rpc("subscription_settle_event",{p_event_id:event.eventId,p_query:tx}));
 if(result.outcome==="awaiting_provider"||result.outcome==="settlement_not_configured")throw Error("Subscription settlement awaiting verification");
}
