import { createPaymentSettingsHandler,HttpError } from "../dwellio-payment-settings/handler.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
const actor="00000000-0000-4000-8000-000000000001",org="00000000-0000-4000-8000-000000000002",scan="00000000-0000-4000-8000-000000000003";
function fixture(operator=true,billingEnabled=true,importEnabled=true){
 const calls:{name:string;args:Record<string,unknown>}[]=[];let providerCalls=0;
 const handler=createPaymentSettingsHandler({origins:new Set(),authenticate:async jwt=>{if(jwt!=="valid")throw new HttpError(401,"Invalid");return actor;},billingEnabled,
  usage:importEnabled?{page:async cursor=>{providerCalls++;assert.equal(cursor,"stored-cursor");return {entries:[{id:scan,amount:2.5}],nextCursor:null}}}:undefined,
  rpc:async(name,args)=>{calls.push({name,args});if(name==="payment_ops_access")return operator;
   if(name==="usage_scan_work")return {page_count:3,cursor:"stored-cursor"};return {}},
 });
 return {calls,providerCalls:()=>providerCalls,request:(b:Record<string,unknown>,jwt="valid")=>handler(new Request("https://fixture.test",{method:"POST",headers:{Authorization:"Bearer "+jwt,"Content-Type":"application/json"},body:JSON.stringify(b)}))};
}
const issue={action:"usage_issue",organization_id:org,month:"2025-12-01",scan_id:scan,reconciled:true,verification_reference:"Independent review"};
const receipt={action:"usage_receipt",organization_id:org,reference:"MERIDIAN-1234",amount:4.25,received_at:"2025-12-01T10:00:00+03:00",verification_reference:"Independent payment verification",verified_meridian_receipt:true};
test("scan provider cursor is retrieved from persisted state, never browser",async()=>{
 const f=fixture();assert.equal((await f.request({action:"usage_scan_next",scan_id:scan,cursor:"spoof"})).status,400);assert.equal(f.providerCalls(),0);
 assert.equal((await f.request({action:"usage_scan_next",scan_id:scan})).status,200);assert.equal(f.providerCalls(),1);
 assert.deepEqual(f.calls.at(-1),{name:"usage_scan_record",args:{p_actor_id:actor,p_scan_id:scan,p_page_count:3,p_cursor:"stored-cursor",p_next_cursor:null,p_entries:[{id:scan,amount:2.5}]}});
});
test("non-operator or disabled import cannot request scan work",async()=>{
 for(const f of [fixture(false),fixture(true,true,false)]){
  assert.ok([403,503].includes((await f.request({action:"usage_scan_next",scan_id:scan})).status));assert.equal(f.providerCalls(),0);
 }
});
test("statement issuance and receipt recording are independently disabled by default when flag false",async()=>{
 const f=fixture(true,false);
 assert.equal((await f.request(issue)).status,503);assert.equal((await f.request(receipt)).status,503);
 const g=fixture(false);assert.equal((await g.request(issue)).status,403);assert.equal((await g.request(receipt)).status,403);
});
test("statement and receipt require independent verification and reject malformed values",async()=>{
 const f=fixture();
 assert.equal((await f.request({...issue,reconciled:false})).status,400);
 assert.equal((await f.request({...issue,month:"2025-12-02"})).status,400);
 assert.equal((await f.request({...receipt,verified_meridian_receipt:false})).status,400);
 assert.equal((await f.request({...receipt,amount:1.001})).status,400);
 assert.equal((await f.request({...receipt,received_at:"2025-12-01"})).status,400);
 assert.equal((await f.request({...issue,actor_id:org})).status,200);assert.equal(f.calls.at(-1)?.args.p_actor_id,actor);
 assert.equal((await f.request(receipt)).status,200);assert.equal(f.calls.at(-1)?.name,"record_usage_receipt");
});
test("landlord account and statement details derive actor from verified login, no operations privilege",async()=>{
 const f=fixture(false);
 assert.equal((await f.request({action:"usage_account",organization_id:org,actor_id:org})).status,200);
 assert.deepEqual(f.calls.at(-1),{name:"usage_account",args:{p_actor_id:actor,p_org:org}});
 assert.equal((await f.request({action:"usage_statement_detail",organization_id:org,statement_id:scan,offset:-1})).status,400);
 assert.equal((await f.request({action:"usage_statement_detail",organization_id:org,statement_id:scan,offset:100})).status,200);
 assert.equal((await f.request({action:"usage_ops_overview"})).status,403);
});
