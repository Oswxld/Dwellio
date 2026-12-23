import { test } from "node:test";
import assert from "node:assert/strict";
import { createPaymentSettingsHandler,HttpError } from "../dwellio-payment-settings/handler.ts";
const actor="00000000-0000-4000-8000-000000000001",org="00000000-0000-4000-8000-000000000002",payment="00000000-0000-4000-8000-000000000003";
const input={action:"rent_reversal_record",organization_id:org,payment_id:payment,reversal_reference:"REV12345",reversed_at:"2025-12-01T09:10:11+03:00",verification_reference:"Verified account statement",verified_full_reversal:true};
function fixture(enabled=true,authorized=true){
 const calls:{name:string;args:Record<string,unknown>}[]=[];
 const handler=createPaymentSettingsHandler({origins:new Set(),rentReversalsEnabled:enabled,
 authenticate:async jwt=>{if(jwt!=="valid")throw new HttpError(401,"Invalid");return actor},
 rpc:async(name,args)=>{calls.push({name,args});if(!authorized)throw new HttpError(403,"Only owner/admin");return {}}
 });
 return {calls,request:(body:Record<string,unknown>,jwt="valid")=>handler(new Request("https://fixture.test",{method:"POST",headers:{Authorization:"Bearer "+jwt,"Content-Type":"application/json"},body:JSON.stringify(body)}))};
}
test("landlord lookup is scoped through verified actor, not operator or supplied actor",async()=>{
 const f=fixture();assert.equal((await f.request({action:"rent_reversal_lookup",organization_id:org,reference:"abc123xyz0",actor_id:payment})).status,200);
 assert.deepEqual(f.calls,[{name:"rent_reversal_lookup",args:{p_actor_id:actor,p_org:org,p_reference:"ABC123XYZ0"}}]);
});
test("reversal disabled by default and requires verified login and external confirmation",async()=>{
 const f=fixture(false);assert.equal((await f.request(input)).status,503);assert.equal(f.calls.length,0);
 const g=fixture();assert.equal((await g.request(input,"invalid")).status,401);
 assert.equal((await g.request({...input,verified_full_reversal:false})).status,400);assert.equal(g.calls.length,0);
});
test("no amount, allocations or provider action can be supplied by a browser",async()=>{
 const f=fixture();
 for(const extra of [{amount:1},{allocations:[]},{actor_id:payment},{provider_action:"refund"}])assert.equal((await f.request({...input,...extra})).status,400);
 assert.equal((await f.request({...input,reversed_at:"2025-12-01"})).status,400);
 assert.equal(f.calls.length,0);
});
test("record uses scoped SQL only; no Meridian operator bypass",async()=>{
 const f=fixture();assert.equal((await f.request(input)).status,200);
 assert.deepEqual(f.calls,[{name:"record_rent_reversal",args:{p_actor_id:actor,p_org:org,p_payment_id:payment,p_reversal_reference:"REV12345",p_reversed_at:input.reversed_at,p_verification_reference:input.verification_reference}}]);
 const g=fixture(true,false);assert.equal((await g.request(input)).status,403);assert.equal(g.calls[0].name,"record_rent_reversal");
});
