import {createRecoveryWorker} from "./handler.ts";
import type {StkTransaction} from "../_shared/palpluss.ts";
const id="00000000-0000-4000-8000-000000000001",txid="00000000-0000-4000-8000-000000000002",secret="fixture-secret-only-1234567890-abcdef";
function check(ok:unknown){if(!ok)throw Error("Assertion failed")}
function fixture(opts:{enabled?:boolean;fail?:boolean;wrong?:boolean;empty?:boolean;rpcFail?:boolean}={}){
 const calls:{name:string;args:Record<string,unknown>}[]=[];const gets:string[]=[];
 const tx:StkTransaction={id:txid,providerAccountId:id,channelId:id,status:"SUCCESS",amount:500,currency:"KES",phone:"254712345678",reference:"DW0000000000",type:"STK",receipt:null,resultCode:"0",providerRequestId:null,providerCheckoutId:null,mode:"live"};
 const handler=createRecoveryWorker({enabled:opts.enabled??true,secret,rpc:async(name,args)=>{
  calls.push({name,args});if(opts.rpcFail)throw Error("offline");
  return name==="recovery_auto_claim"?(opts.empty?null:{check_id:id,transaction_id:txid,outcome:"checking"}):{outcome:"confirmed"};
 },getTransaction:async x=>{gets.push(x);if(opts.fail)throw Error("offline");return opts.wrong?{...tx,mode:"test"}:tx}});
 const req=(key=secret,method="POST")=>handler(new Request("https://fixture.example/worker",{method,headers:{"x-dwellio-recovery-secret":key}}));
 return {req,calls,gets,tx};
}
Deno.test("scheduler rejects wrong secret, wrong method, disabled mode without calls",async()=>{
 const f=fixture();check((await f.req("bad")).status===403);check((await f.req(secret,"GET")).status===405);check(f.calls.length===0);
 const g=fixture({enabled:false});check((await g.req()).status===503);check(g.calls.length===0);
});
Deno.test("worker uses only claimed identifiers, limits each invocation and never dispatches",async()=>{
 const f=fixture();const r=await f.req();check(r.status===200);check(f.gets.length===3&&f.gets.every(x=>x===txid));
 check(f.calls.length===6&&f.calls.every(c=>["recovery_auto_claim","recovery_auto_finish"].includes(c.name)));
 check(f.calls[1].args.p_query===f.tx&&f.calls[1].args.p_check_id===id);
});
Deno.test("network failures and test-mode response do not produce settlement evidence",async()=>{
 for(const opts of [{fail:true},{wrong:true}]){const f=fixture(opts);check((await f.req()).status===200);check(f.calls.filter(c=>c.name==="recovery_auto_finish").every(c=>c.args.p_query===null));}
});
Deno.test("empty queue and database failure stop safely",async()=>{
 const f=fixture({empty:true});check((await f.req()).status===200);check(f.calls.length===1&&f.gets.length===0);
 const g=fixture({rpcFail:true});check((await g.req()).status===503);check(g.calls.length===1&&g.gets.length===0);
});
