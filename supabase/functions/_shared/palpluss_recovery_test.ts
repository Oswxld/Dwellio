import {test} from "node:test";
import assert from "node:assert/strict";
import {createPaymentSettingsHandler,HttpError} from "../dwellio-payment-settings/handler.ts";
import type {StkTransaction} from "./palpluss.ts";
const actor="00000000-0000-4000-8000-000000000001",attempt="00000000-0000-4000-8000-000000000002",check="00000000-0000-4000-8000-000000000003",txid="00000000-0000-4000-8000-000000000004";
const tx={id:txid,mode:"live",status:"SUCCESS",amount:500,type:"STK",currency:"KES"} as StkTransaction;
function fixture(opts:{operator?:boolean;enabled?:boolean;noId?:boolean;fails?:boolean}={}){
 const calls:{name:string;args:Record<string,unknown>}[]=[];const queries:string[]=[];
 const handler=createPaymentSettingsHandler({origins:new Set(),authenticate:async jwt=>{if(jwt!=="valid")throw new HttpError(401,"Invalid");return actor},
 recovery:opts.enabled===false?undefined:{getTransaction:async id=>{queries.push(id);if(opts.fails)throw Error("Network");return tx}},
 rpc:async(name,args)=>{calls.push({name,args});if(name==="payment_ops_access")return opts.operator!==false;
 if(name==="recovery_claim")return {attempt_id:attempt,check_id:check,transaction_id:opts.noId?null:txid,outcome:opts.noId?"missing_provider_id":"checking"};return {outcome:"confirmed"}}});
 return {calls,queries,request:(body:Record<string,unknown>,jwt="valid")=>handler(new Request("https://example.test",{method:"POST",headers:{Authorization:"Bearer "+jwt,"Content-Type":"application/json"},body:JSON.stringify(body)}))};
}
const input={action:"recovery_check",attempt_id:attempt};
test("authorization and flag block any provider read",async()=>{
 for(const f of [fixture({operator:false}),fixture({enabled:false})]){assert.ok([403,503].includes((await f.request(input)).status));assert.equal(f.queries.length,0)}
 const f=fixture();assert.equal((await f.request(input,"invalid")).status,401);assert.equal(f.queries.length,0);
});
test("only database-selected provider ID is queried; browser data cannot manufacture evidence",async()=>{
 const f=fixture();
 assert.equal((await f.request({...input,transaction_id:txid})).status,400);assert.equal((await f.request({...input,p_query:tx})).status,400);assert.equal(f.queries.length,0);
 assert.equal((await f.request(input)).status,200);assert.deepEqual(f.queries,[txid]);assert.deepEqual(f.calls.at(-1),{name:"recovery_finish",args:{p_actor_id:actor,p_check_id:check,p_query:tx}});
});
test("missing provider ID results in no query; failed lookup sends null evidence",async()=>{
 const f=fixture({noId:true});assert.equal((await (await f.request(input)).json()).result.outcome,"missing_provider_id");assert.equal(f.queries.length,0);
 const g=fixture({fails:true});assert.equal((await g.request(input)).status,200);assert.equal(g.calls.at(-1)?.args.p_query,null);assert.equal(g.queries.length,1);
});
