import { parseUsageHistory,UsageHistoryClient } from "./palpluss_usage.ts";
import { createPaymentSettingsHandler,HttpError } from "../dwellio-payment-settings/handler.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
const id="00000000-0000-4000-8000-000000000001",tx="00000000-0000-4000-8000-000000000002";
const charge={id,wallet:"service",direction:"DEBIT",amount:2.75,currency:"KES",entryType:"STK_FEE",category:"charge",transactionId:tx,createdAt:"2025-12-01T00:00:00Z"};
const page=(items:unknown[],nextCursor:unknown=null)=>({success:true,data:{items,nextCursor}});
test("only service charges/refunds, actual amounts and exact transaction ID",()=>{
 const parsed=parseUsageHistory(page([charge,{...charge,category:"topup",direction:"CREDIT"},{...charge,category:"refund",direction:"CREDIT",amount:1.25}],"next"));
 assert.equal(parsed.entries.length,2);assert.equal(parsed.entries[0].amount,2.75);assert.equal(parsed.entries[1].amount,1.25);assert.equal(parsed.nextCursor,"next");
 assert.equal(parsed.entries[0].transactionId,tx);
});
test("malformed evidence, wrong directions, currency, wallet and test mode fail closed",()=>{
 for(const e of [{...charge,direction:"CREDIT"},{...charge,amount:0},{...charge,amount:1.001},{...charge,currency:"USD"},{...charge,wallet:"b2c"},{...charge,transactionId:"invalid"},{...charge,livemode:false},{...charge,createdAt:"2025-12-01"},{...charge,category:"unknown"}])assert.throws(()=>parseUsageHistory(page([e])));
 assert.throws(()=>parseUsageHistory({...page([charge]),livemode:false}));
 assert.equal(parseUsageHistory(page([{...charge,transactionId:null}])).entries[0].transactionId,null);
});
test("live credential only, fixed read-only URL, encoded page cursor",async()=>{
 assert.throws(()=>new UsageHistoryClient("pp_test_fixture"));
 const fetcher=(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=new URL(String(input));assert.equal(url.origin,"https://api.palpluss.com");assert.equal(url.pathname,"/v1/wallets/history");
  assert.equal(url.searchParams.get("wallet"),"service");assert.equal(url.searchParams.get("cursor"),"opaque&wallet=b2c");
  assert.equal(init?.method,"GET");assert.equal(init?.redirect,"error");assert.equal(new Headers(init?.headers).get("Authorization"),"Basic "+btoa("pp_live_fixture:"));
  return Response.json(page([charge]));
 }) as typeof fetch;
 assert.equal((await new UsageHistoryClient("pp_live_fixture",fetcher).page("opaque&wallet=b2c")).entries.length,1);
});
function fixture(operator:boolean,enabled=true){
 const calls:{name:string;args:Record<string,unknown>}[]=[];let pages=0;
 const handler=createPaymentSettingsHandler({origins:new Set(),authenticate:async jwt=>{if(jwt!=="valid")throw new HttpError(401,"Invalid");return id;},
  rpc:async(name,args)=>{calls.push({name,args});return name==="payment_ops_access"?operator:{}},
  usage:enabled?{page:async()=>{pages++;return parseUsageHistory(page([charge],"next"))}}:undefined});
 const request=(body:unknown,token="valid")=>handler(new Request("https://example.test",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)}));
 return {calls,request,pages:()=>pages};
}
test("landlord and unauthenticated requests cannot import, disabled flag prevents reads",async()=>{
 for(const f of [fixture(false),fixture(true,false)]){const r=await f.request({action:"usage_import"});assert.ok([403,503].includes(r.status));assert.equal(f.pages(),0)}
 const f=fixture(true);assert.equal((await f.request({action:"usage_import"},"invalid")).status,401);assert.equal(f.pages(),0);
});
test("operator cannot submit invented wallet evidence; server only imports GET result",async()=>{
 const f=fixture(true);
 assert.equal((await f.request({action:"usage_import",entries:[charge]})).status,400);assert.equal(f.pages(),0);
 const r=await f.request({action:"usage_import",cursor:null});assert.equal(r.status,200);assert.equal((await r.json()).next_cursor,"next");
 assert.equal(f.pages(),1);assert.equal(f.calls.at(-1)?.name,"import_usage_page");assert.deepEqual(f.calls.at(-1)?.args.p_entries,[charge]);
});
test("owner preview uses verified actor, not browser actor",async()=>{
 const f=fixture(false);assert.equal((await f.request({action:"usage_preview",month:"2025-12-01",organization_id:tx,actor_id:tx})).status,200);
 assert.deepEqual(f.calls[0],{name:"usage_preview",args:{p_actor_id:id,p_org:tx,p_month:"2025-12-01"}});
 assert.equal((await f.request({action:"usage_review"})).status,403);
});
