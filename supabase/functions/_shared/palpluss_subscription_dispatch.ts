// Server-only STK transport. The checkout endpoint combines reserve and claim in one RPC.
import {ProviderError,type StkIntent,type StkTransaction} from "./palpluss.ts";
import {object,identifier} from "./palpluss_channels.ts";
type Rpc=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type Transport={mode:"live"|"test";initiateSubscription:(intent:StkIntent)=>Promise<StkTransaction>};

export async function dispatchSubscriptionAttempt(rpc:Rpc,transport:Transport,actorId:string,attemptId:string){
 if(transport.mode!=="live")throw Error("Subscription dispatch requires live channel semantics");
 const actor=identifier(actorId),attempt=identifier(attemptId);
 const claim=await rpc("subscription_claim_payment",{p_actor_id:actor,p_attempt_id:attempt});
 if(claim===null)return {outcome:"not_claimed"};
 return dispatchClaimedSubscription(rpc,transport,attempt,claim);
}
export async function dispatchClaimedSubscription(rpc:Rpc,transport:Transport,attemptId:string,claim:unknown){
 if(transport.mode!=="live")throw Error("Live subscription transport required");
 const attempt=identifier(attemptId);
 const a=object(claim);
 if(a.id!==attempt||a.mode!=="live"||a.status!=="submitting"||!Number.isInteger(a.amount)||Number(a.amount)<1||Number(a.amount)>150000
  ||typeof a.phone_number!=="string"||!/^254[17][0-9]{8}$/.test(a.phone_number)
  ||typeof a.account_reference!=="string"||!/^MS[0-9A-F]{10}$/.test(a.account_reference)
  ||typeof a.shortcode!=="string"||!/^\d{5,10}$/.test(a.shortcode)
  ||(a.destination_type!=="PAYBILL"&&a.destination_type!=="TILL_NUMBER")
  ||(a.destination_type==="PAYBILL"&&(typeof a.destination_account_number!=="string"||!a.destination_account_number||a.destination_account_number.length>64))
  ||(a.destination_type==="TILL_NUMBER"&&a.destination_account_number!==null))throw Error("Invalid Meridian subscription payment snapshot");
 const intent:StkIntent={attemptId:attempt,mode:"live",amount:Number(a.amount),phone:a.phone_number,reference:a.account_reference,
  route:{mode:"live",channelId:identifier(a.provider_channel_id),providerAccountId:identifier(a.provider_account_id),
   destinationType:a.destination_type,shortcode:a.shortcode,accountNumber:a.destination_account_number as string|null}};
 let tx:StkTransaction;
 try{tx=await transport.initiateSubscription(intent)}
 catch(e){
  // Never send a second POST after ambiguity, including an unknown error.
  return rpc("subscription_finish_payment",{p_attempt_id:attempt,p_transaction:null,
    p_error:e instanceof ProviderError?e.code:"SUBMISSION_UNVERIFIED",
    p_definite_rejection:e instanceof ProviderError&&!e.uncertain});
 }
 // If this write fails the state remains unresolved. Do not misclassify the
 // provider submission as a definite failure or retry. No ledger posting here.
 return rpc("subscription_finish_payment",{p_attempt_id:attempt,p_transaction:tx,p_error:null,p_definite_rejection:false});
}
