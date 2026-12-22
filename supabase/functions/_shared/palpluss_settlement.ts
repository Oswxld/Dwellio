// Server-side only: one sender, then independent provider lookup of durable,
// signed evidence. Neither function is an HTTP endpoint or browser API.
import { ProviderError, type Mode, type StkIntent, type StkTransaction } from "./palpluss.ts";
type Json=Record<string,unknown>;
export type Rpc=(name:string,args:Json)=>Promise<unknown>;
export type Transport={
  mode:Mode;
  initiate(intent:StkIntent):Promise<StkTransaction>;
  getTransaction(id:string):Promise<StkTransaction>;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function record(value:unknown):Json {
  if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Invalid PalPluss database response");
  return value as Json;
}
function intentFromClaim(value:unknown,attemptId:string,mode:Mode):StkIntent {
  const a=record(value);
  if(a.id!==attemptId||a.mode!==mode||a.status!=="submitting"||
    !Number.isInteger(a.amount)||Number(a.amount)<1||Number(a.amount)>150000||
    typeof a.phone_number!=="string"||!/^254[17][0-9]{8}$/.test(a.phone_number)||
    typeof a.account_reference!=="string"||!/^DW[0-9A-F]{10}$/.test(a.account_reference)||
    typeof a.shortcode!=="string"||!/^[0-9]{5,10}$/.test(a.shortcode)||
    (a.destination_type!=="PAYBILL"&&a.destination_type!=="TILL_NUMBER")||
    (a.destination_account_number!==null&&typeof a.destination_account_number!=="string")||
    (mode==="live"&&(typeof a.provider_channel_id!=="string"||!uuid.test(a.provider_channel_id)||
      typeof a.provider_account_id!=="string"||!uuid.test(a.provider_account_id)))||
    (mode==="test"&&(a.provider_channel_id!==null||a.provider_account_id!==null)))
    throw new Error("Invalid dispatch snapshot");
  return {attemptId,mode,amount:Number(a.amount),phone:a.phone_number,reference:a.account_reference,
    route:{mode,channelId:a.provider_channel_id as string|null,providerAccountId:a.provider_account_id as string|null,
      destinationType:a.destination_type,shortcode:a.shortcode,accountNumber:a.destination_account_number as string|null}};
}
export async function dispatchReservedAttempt(rpc:Rpc,transport:Transport,attemptId:string) {
  if(!uuid.test(attemptId))throw new Error("Invalid attempt ID");
  const mode=transport.mode;
  const claim=await rpc("claim_palpluss_attempt",{p_attempt_id:attemptId,p_mode:mode});
  if(claim===null)return {attempt_id:attemptId,status:"already_claimed"};
  let tx:StkTransaction;
  try {
    tx=await transport.initiate(intentFromClaim(claim,attemptId,mode));
  } catch(error) {
    // Unknown transport outcome must remain locked. No retry of a POST.
    // Only a provider error explicitly classified by the adapter as a
    // pre-dispatch rejection can release the outstanding reservation.
    return record(await rpc("finish_palpluss_dispatch",{p_attempt_id:attemptId,p_mode:mode,p_transaction:null,
      p_error:error instanceof ProviderError?error.code:"SUBMISSION_UNVERIFIED",
      p_definite_rejection:error instanceof ProviderError&&!error.uncertain}));
  }
  // Deliberately outside the catch. If this final DB write fails, we MUST NOT
  // record a failed provider request or retry it; it may have charged already.
  return record(await rpc("finish_palpluss_dispatch",{p_attempt_id:attemptId,p_mode:mode,p_transaction:tx,
    p_error:null,p_definite_rejection:false}));
}
export async function reconcileStoredEvent(rpc:Rpc,transport:Transport,eventId:string) {
  if(!/^[A-Za-z0-9._:-]{1,160}$/.test(eventId))throw new Error("Invalid event ID");
  const work=await rpc("palpluss_event_work",{p_event_id:eventId,p_mode:transport.mode});
  if(work===null)return {outcome:"no_work"};
  const w=record(work);
  if(w.event_id!==eventId||typeof w.transaction_id!=="string"||!uuid.test(w.transaction_id))
    throw new Error("Invalid stored event work");
  // The browser never supplies a transaction object. It is queried from the
  // provider by the transaction UUID from the HMAC-verified stored inbox.
  const tx=await transport.getTransaction(w.transaction_id);
  if(tx.id!==w.transaction_id||tx.mode!==transport.mode)throw new Error("Mismatched provider lookup");
  return record(await rpc("settle_palpluss_event",{p_event_id:eventId,p_mode:transport.mode,p_query:tx}));
}
