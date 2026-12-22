import {dispatchReservedAttempt,reconcileStoredEvent,type Rpc,type Transport} from "./palpluss_settlement.ts";
import {ProviderError,type StkTransaction} from "./palpluss.ts";
const attemptId="00000000-0000-4000-8000-000000000030";
const txId="00000000-0000-4000-8000-000000000020";
const channel="00000000-0000-4000-8000-000000000010";
const account="00000000-0000-4000-8000-000000000011";
const claim={id:attemptId,mode:"live",status:"submitting",amount:500,phone_number:"254712345678",account_reference:"DW123456789A",
  destination_type:"PAYBILL",shortcode:"123456",destination_account_number:"RENT",provider_channel_id:channel,provider_account_id:account};
const tx:StkTransaction={id:txId,providerAccountId:account,channelId:channel,type:"STK",mode:"live",amount:500,phone:claim.phone_number,
  reference:claim.account_reference,currency:"KES",status:"SUCCESS",receipt:null,resultCode:"0",providerRequestId:null,providerCheckoutId:null};
function check(v:unknown,message="Assertion failed"){if(!v)throw new Error(message)}
function mock(options:{noClaim?:boolean;error?:Error;finishFailure?:boolean;noWork?:boolean;lookupError?:boolean;badClaim?:boolean;badLookup?:boolean}={}){
  const calls:{name:string,args:Record<string,unknown>}[]=[];let sent=0,queried=0,claimed=false;
  const rpc:Rpc=async(name,args)=>{
    calls.push({name,args});
    if(name==="claim_palpluss_attempt"){if(claimed||options.noClaim)return null;claimed=true;return options.badClaim?{...claim,provider_channel_id:null}:claim}
    if(name==="finish_palpluss_dispatch"){if(options.finishFailure)throw Error("DB failure");return {status:args.p_transaction?"pending":args.p_definite_rejection?"failed":"needs_review"}}
    if(name==="palpluss_event_work")return options.noWork?null:{event_id:args.p_event_id,transaction_id:txId,attempt_id:attemptId};
    if(name==="settle_palpluss_event")return {outcome:"confirmed"};
    throw Error("Unexpected RPC");
  };
  const transport:Transport={mode:"live",
    initiate:async intent=>{sent++;check(intent.route.channelId===channel);check(intent.attemptId===attemptId);if(options.error)throw options.error;return tx},
    getTransaction:async id=>{queried++;check(id===txId);if(options.lookupError)throw Error("network");return options.badLookup?{...tx,id:attemptId}:tx}};
  return {rpc,transport,calls,sent:()=>sent,queried:()=>queried};
}
Deno.test("only one claimant dispatches even with concurrent attempts",async()=>{
  const f=mock();await Promise.all([dispatchReservedAttempt(f.rpc,f.transport,attemptId),dispatchReservedAttempt(f.rpc,f.transport,attemptId)]);
  check(f.sent()===1);check(f.calls.filter(c=>c.name==="finish_palpluss_dispatch").length===1);
});
Deno.test("wrong claim snapshot makes no provider request",async()=>{
  const f=mock({badClaim:true});const result=await dispatchReservedAttempt(f.rpc,f.transport,attemptId);
  check(f.sent()===0);check(result.status==="needs_review");
});
Deno.test("uncertain dispatch remains held, never retried",async()=>{
  const f=mock({error:new ProviderError(503,"NETWORK_OUTCOME_UNKNOWN",true)});
  check((await dispatchReservedAttempt(f.rpc,f.transport,attemptId)).status==="needs_review");
  await dispatchReservedAttempt(f.rpc,f.transport,attemptId);check(f.sent()===1);
});
Deno.test("explicit definite rejection allows failure",async()=>{
  const f=mock({error:new ProviderError(409,"DESTINATION_CHANGED",false)});
  check((await dispatchReservedAttempt(f.rpc,f.transport,attemptId)).status==="failed");
});
Deno.test("failed persistence after provider success does not falsely record provider failure or resubmit",async()=>{
  const f=mock({finishFailure:true});try{await dispatchReservedAttempt(f.rpc,f.transport,attemptId);throw Error("expected failure")}catch(e){check(e instanceof Error&&e.message==="DB failure")}
  await dispatchReservedAttempt(f.rpc,f.transport,attemptId);
  check(f.sent()===1);check(f.calls.filter(c=>c.name==="finish_palpluss_dispatch").length===1);
});
Deno.test("reconcile only queries provider for durable event and passes authenticated lookup to settlement",async()=>{
  const f=mock();check((await reconcileStoredEvent(f.rpc,f.transport,"signed-evt")).outcome==="confirmed");
  check(f.queried()===1);check(f.calls[1].name==="settle_palpluss_event");check(f.calls[1].args.p_query===tx);
});
Deno.test("missing work, failed lookup or mismatched ID never posts",async()=>{
  const f=mock({noWork:true});check((await reconcileStoredEvent(f.rpc,f.transport,"signed-evt")).outcome==="no_work");check(f.queried()===0);
  for(const options of [{lookupError:true},{badLookup:true}]){
    const g=mock(options);let err=false;try{await reconcileStoredEvent(g.rpc,g.transport,"signed-evt")}catch{err=true}
    check(err);check(g.calls.length===1);
  }
});
