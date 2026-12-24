import { hashPassword, verifyPassword, issueToken, tokenDigest, makeTemporaryPassword, isNewPassword, createPepperedPasswordOps } from "./crypto.ts";
import { createTenantHandler, RequestError, type TenantDependencies } from "./handler.ts";
const equal=(actual:unknown,expected:unknown,message="")=>{if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(message||"Unexpected result");};
const ok=(value:unknown,message="assertion failed")=>{if(!value)throw Error(message);};
const owner="00000000-0000-4000-8000-000000000001";
const tenant="00000000-0000-4000-8000-000000000020";
const org="00000000-0000-4000-8000-000000000010";
const version="00000000-0000-4000-8000-000000000099";
const origin="https://tenant.example.test";
const session={tenant_id:tenant,organization_id:org,username:"james",must_change_password:true,expires_at:"2027-01-01T12:00:00Z"};
const password="Fixture correct horse battery 93!";
const stored="TEST_ONLY_HASH";
function fixture(checkoutMode:"test"|"live"|null=null,enabled=true){
  const calls:{name:string,payload:Record<string,unknown>}[]=[];
  const checks:(string|null)[]=[];
  let deny=false,notKnown=false,dispatched=0;
  const deps:TenantDependencies={
    allowedOrigins:new Set([origin]),
    ...(checkoutMode?{checkout:{mode:checkoutMode,enabled,dispatch:async (attemptId:string)=>{equal(attemptId,version);dispatched++;}}}:{}),
    passwords:{
      hash:async value=>{ok(value.length>=4);return "HASH_ONLY";},
      verify:async(value,hash)=>{checks.push(hash);return value===password&&hash===stored;}
    },
    getLandlordId:async jwt=>{if(jwt!=="valid.landlord.jwt")throw new RequestError(401,"Landlord authentication required");return owner;},
    rpc:async(name,payload)=>{
      calls.push({name,payload});
      if(name==="begin_login")return deny?{allowed:false,retry_after_seconds:900}:{allowed:true,credential:notKnown?null:{tenant_id:tenant,organization_id:org,password_hash:stored,credential_version:version}};
      if(["issue_session","session","rotate_session"].includes(name))return {...session,password_hash:"DO_NOT_LEAK",credential_version:version};
      if(name==="admin_username_available") {
        if(deny) throw new RequestError(403,"Access denied");
        return {available:payload.p_username!=="james",password_hash:"DO_NOT_LEAK"};
      }
      if(name==="admin_onboarding_access") {
        if(deny) throw new RequestError(403,"Access denied");
        return {organization_code:"fixture-10"};
      }
      if(name==="admin_onboard_tenant")return {tenant_id:tenant,lease_id:version,organization_id:org,
        organization_code:"fixture-10",username:"james",lease_status:"pending_confirmation",unit_status:"reserved",password_hash:"DO_NOT_LEAK"};
      if(name==="tenant_move_out_requests")return [];
      if(name==="tenant_submit_move_out")return {request_id:version};
      if(name==="tenant_respond_lease")return {lease_id:version,status:"active"};
      if(name==="admin_credentials")return {...session,managed_auth_enabled:true,is_active:true,password_hash:"DO_NOT_LEAK"};
      if(name==="begin_password_change")return {allowed:true,password_hash:stored,credential_version:version};
      if(name==="change_password")return {...session,must_change_password:false};
      if(name==="tenant_portal")return {tenant:{id:tenant}};
      if(name==="tenant_invoices")return [{id:tenant}];
      if(name==="tenant_invoice_detail")return {invoice:{id:tenant}};
      if(name==="palpluss_rent_summary")return {properties:[{property_id:org,property_name:"Fixture",outstanding_amount:1000,route_ready:true}]};
      if(name==="begin_palpluss_payment")return deny?{allowed:false,retry_after_seconds:900}:{allowed:true,password_hash:stored,credential_version:version};
      if(name==="reserve_palpluss_rent")return {attempt_id:version,status:"reserved",created:true};
      if(name==="palpluss_rent_status")return {attempt_id:version,property_id:org,status:"pending",amount:100,mode:checkoutMode,allocations:[]};
      if(name==="logout")return {ok:true};
      throw Error("Unexpected RPC");
    }
  };
  return {handler:createTenantHandler(deps),calls,checks,dispatched:()=>dispatched,setUnknown:(x:boolean)=>{notKnown=x;},setDenied:(x:boolean)=>{deny=x;}};
}
function req(body:Record<string,unknown>,bearer?:string,from=origin){
  return new Request("https://project.example.test/functions/v1/dwellio-tenant-auth",{method:"POST",headers:{
    "Content-Type":"application/json",Origin:from,...(bearer?{Authorization:"Bearer "+bearer}:{})
  },body:JSON.stringify(body)});
}
Deno.test("real Argon2id salts, valid and invalid passwords, unknown-account dummy",async()=>{
  const start=performance.now();
  const hash=await hashPassword(password);
  ok(hash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$"));
  ok(!hash.includes(password));
  ok(await verifyPassword(password,hash));
  ok(!(await verifyPassword("wrong",hash)));
  ok(!(await verifyPassword(password,null)));
  ok(!(await verifyPassword(password,"invalid-hash")));
  const another=await hashPassword(password);ok(hash!==another);
  console.log("Argon2id six operations ms:",Math.round(performance.now()-start));
});
Deno.test("random opaque tokens, token digest and temporary passwords",async()=>{
  const a=issueToken(),b=issueToken();
  ok(a!==b);ok(/^dwellio_t1_[0-9a-f]{64}$/.test(a));
  const digest=await tokenDigest(a);ok(/^[a-f0-9]{64}$/.test(digest));ok(digest!==a);
  equal(digest,await tokenDigest(a));ok(digest!==await tokenDigest(b));
  const temp=makeTemporaryPassword();ok(isNewPassword(temp));ok(temp!==makeTemporaryPassword());
});
Deno.test("successful login returns only safe session fields and sends only digest to DB",async()=>{
  const f=fixture();
  const r=await f.handler(req({action:"login",organization_code:"  FIXTURE-10 ",username:" James ",password}));
  equal(r.status,200);equal(r.headers.get("cache-control"),"no-store");
  const b=await r.json();ok(b.token);ok(!("password_hash"in b.session));ok(!("credential_version"in b.session));
  equal(f.calls[0].payload,{p_organization_slug:"fixture-10",p_username:"james"});
  equal(f.calls[1].payload.p_token_hash,await tokenDigest(b.token));
  ok(!JSON.stringify(f.calls).includes(password));
});
Deno.test("wrong password and missing account use indistinguishable response",async()=>{
  const f=fixture();
  const a=await f.handler(req({action:"login",organization_code:"fixture-10",username:"james",password:"wrong"}));
  f.setUnknown(true);
  const b=await f.handler(req({action:"login",organization_code:"fixture-10",username:"unknown",password}));
  equal(a.status,401);equal(b.status,401);equal(await a.json(),await b.json());equal(f.checks,[stored,null]);
});
Deno.test("rate limiting prevents password hashing work",async()=>{
  const f=fixture();f.setDenied(true);
  const r=await f.handler(req({action:"login",organization_code:"fixture-10",username:"james",password}));
  equal(r.status,429);equal(r.headers.get("retry-after"),"900");equal(f.checks.length,0);
});
Deno.test("admin provisioning obtains actor from verified JWT, returns one-time temporary password only",async()=>{
  const f=fixture();
  const r=await f.handler(req({action:"admin_provision",tenant_id:tenant,actor_id:"forged",username:"JAMES"},"valid.landlord.jwt"));
  equal(r.status,200);const b=await r.json();ok(isNewPassword(b.temporary_password));ok(!("password_hash"in b.account));
  equal(f.calls[0].payload,{p_actor_id:owner,p_tenant_id:tenant,p_action:"status"});
  equal(f.calls[1].payload,{p_actor_id:owner,p_tenant_id:tenant,p_action:"provision",p_username:"james",p_password_hash:"HASH_ONLY"});
  ok(!JSON.stringify(f.calls).includes(b.temporary_password));
});
Deno.test("tenant token cannot authorize landlord provisioning; JWT cannot authorize tenant portal",async()=>{
  const f=fixture();
  const a=await f.handler(req({action:"admin_reset",tenant_id:tenant},issueToken()));
  const b=await f.handler(req({action:"portal"},"valid.landlord.jwt"));
  equal(a.status,401);equal(b.status,401);equal(f.calls.length,0);
});
Deno.test("tenant identity inputs are ignored; only digest and invoice ID passed",async()=>{
  const f=fixture(),token=issueToken();
  const r=await f.handler(req({action:"invoice_detail",tenant_id:"forged",organization_id:"forged",invoice_id:tenant},token));
  equal(r.status,200);equal(f.calls[0],{name:"tenant_invoice_detail",payload:{p_token_hash:await tokenDigest(token),p_invoice_id:tenant}});
  const b=await f.handler(req({action:"invoices",limit:1000},token));equal(b.status,400);
});
Deno.test("password change verifies old password, forwards hash/version, and rotates token",async()=>{
  const f=fixture(),token=issueToken();
  const r=await f.handler(req({action:"change_password",current_password:password,new_password:"A new fixture password 47!"},token));
  equal(r.status,200);const b=await r.json();equal(b.session.must_change_password,false);ok(b.token!==token);
  equal(f.calls[1].payload,{p_token_hash:await tokenDigest(token),p_credential_version:version,p_new_password_hash:"HASH_ONLY",p_new_token_hash:await tokenDigest(b.token)});
  const short=await f.handler(req({action:"change_password",current_password:password,new_password:"123"},token));equal(short.status,400);
});
Deno.test("restricted CORS, unauthorized and invalid requests rejected without RPC",async()=>{
  const f=fixture();
  const a=await f.handler(req({action:"portal"},issueToken(),"https://bad.example.test"));equal(a.status,403);equal(a.headers.get("access-control-allow-origin"),null);
  const b=await f.handler(req({action:"portal"}));equal(b.status,401);
  const c=await f.handler(new Request("https://example.test",{method:"GET"}));equal(c.status,405);
  const d=await f.handler(req({action:"login",password:"x".repeat(9000)}));equal(d.status,413);
  const e=await f.handler(new Request("https://example.test",{method:"OPTIONS",headers:{Origin:origin}}));equal(e.status,204);
  equal(e.headers.get("access-control-allow-origin"),origin);equal(f.calls.length,0);
});



const onboarding={action:"admin_onboard",organization_id:org,actor_id:"forged",username:"JAMES",
  tenant:{full_name:"Fixture Tenant",phone:"0700000000",identification_type:"national_id",identification_number:"FIX123",email:"",date_of_birth:"",user_id:"forged"},
  emergency_contact:{full_name:"Fixture Contact",phone:"0700000001",relationship:"Sibling"},
  lease:{unit_id:tenant,start_date:"2026-01-01",end_date:"2027-01-01",rent_amount:15000,deposit_amount:15000,due_day:5,grace_period_days:0,billing_frequency:"monthly",notes:"",created_by:"forged"}};
Deno.test("managed onboarding authorizes then provisions one-time password and whitelisted payload",async()=>{
  const f=fixture();
  const r=await f.handler(req(onboarding,"valid.landlord.jwt"));
  equal(r.status,200);const b=await r.json();ok(isNewPassword(b.temporary_password));
  equal(b.organization_code,"fixture-10");equal(b.username,"james");ok(!("password_hash" in b));
  equal(f.calls[0],{name:"admin_onboarding_access",payload:{p_actor_id:owner,p_organization_id:org}});
  equal(f.calls[1].name,"admin_onboard_tenant");equal(f.calls[1].payload.p_actor_id,owner);
  equal(f.calls[1].payload.p_password_hash,"HASH_ONLY");
  ok(!JSON.stringify(f.calls).includes("forged"));ok(!JSON.stringify(f.calls).includes(b.temporary_password));
});
Deno.test("unauthorized onboarding never reaches mutation or returns credentials",async()=>{
  const f=fixture();f.setDenied(true);
  const r=await f.handler(req(onboarding,"valid.landlord.jwt"));
  equal(r.status,403);equal(f.calls.length,1);ok(!("temporary_password" in await r.json()));
  const t=await f.handler(req(onboarding,issueToken()));equal(t.status,401);equal(f.calls.length,1);
});
Deno.test("lease response forwards only tenant token digest, lease ID and decision",async()=>{
  const f=fixture();const token=issueToken();
  const r=await f.handler(req({action:"respond_lease",lease_id:version,decision:"accept",tenant_id:"forged",actor_id:"forged"},token));
  equal(r.status,200);equal(await r.json(),{lease:{lease_id:version,status:"active"}});
  equal(f.calls[0],{name:"tenant_respond_lease",payload:{p_token_hash:await tokenDigest(token),p_lease_id:version,p_decision:"accept"}});
  const invalid=await f.handler(req({action:"respond_lease",lease_id:version,decision:"forge"},token));equal(invalid.status,400);equal(f.calls.length,1);
});
Deno.test("new password minimum is exactly 4 characters; obvious PINs rejected",()=>{
  ok(!isNewPassword("752"));ok(isNewPassword("7529"));ok(!isNewPassword("1234"));ok(!isNewPassword("0000"));
});
Deno.test("actual server-peppered PIN hash cannot be verified without the correct secret",async()=>{
  const one=await createPepperedPasswordOps("12".repeat(32)),two=await createPepperedPasswordOps("ab".repeat(32));
  const hash=await one.hash("7529");ok(await one.verify("7529",hash));ok(!(await one.verify("7528",hash)));
  ok(!(await two.verify("7529",hash)));ok(!(await verifyPassword("7529",hash)));
});
Deno.test("a non-obvious four-digit PIN is accepted by change password endpoint",async()=>{
  const f=fixture(),token=issueToken();
  const response=await f.handler(req({action:"change_password",current_password:password,new_password:"7529"},token));
  equal(response.status,200);ok((await response.json()).token);
});
Deno.test("move-out endpoints forward only managed token digest and scoped inputs",async()=>{
  const f=fixture(),token=issueToken();
  const list=await f.handler(req({action:"move_out_requests",lease_id:version,tenant_id:"forged"},token));equal(list.status,200);
  equal(f.calls[0],{name:"tenant_move_out_requests",payload:{p_token_hash:await tokenDigest(token),p_lease_id:version}});
  const submit=await f.handler(req({action:"submit_move_out",lease_id:version,proposed_date:"2027-01-01",reason:"Fixture",tenant_id:"forged"},token));
  equal(submit.status,200);equal(f.calls[1],{name:"tenant_submit_move_out",payload:{p_token_hash:await tokenDigest(token),p_lease_id:version,p_proposed_move_out_date:"2027-01-01",p_reason:"Fixture"}});
});


const payment={action:"payment_start",property_id:org,amount:100,phone:"0712345678",password,request_key:version};
Deno.test("checkout is disabled by default; no provider or database mutation",async()=>{
  const f=fixture();const result=await f.handler(req({action:"payment_summary"},issueToken()));
  equal(await result.json(),{enabled:false,mode:null,properties:[]});
  equal((await f.handler(req(payment,issueToken()))).status,503);equal(f.calls.length,0);equal(f.dispatched(),0);
});
Deno.test("tenant checkout uses verified step-up, scoped property and server-selected test mode",async()=>{
  const f=fixture("test"),token=issueToken();
  const r=await f.handler(req({...payment,mode:"live",organization_id:"forged",tenant_id:"forged",invoice_id:"forged",channel_id:"forged"},token));equal(r.status,200);
  equal(f.calls[0],{name:"begin_palpluss_payment",payload:{p_token_hash:await tokenDigest(token)}});
  equal(f.calls[1],{name:"reserve_palpluss_rent",payload:{p_token_hash:await tokenDigest(token),p_credential_version:version,
    p_property_id:org,p_amount:100,p_phone:"254712345678",p_request_key:version,p_mode:"test"}});
  equal(f.dispatched(),1);equal(f.calls[2].name,"palpluss_rent_status");const b=await r.json();equal(b.attempt.status,"pending");ok(!JSON.stringify(b).includes(stored));
});
Deno.test("wrong password, blocked attempts, disabled dispatch, invalid phone or amount never send",async()=>{
  const token=issueToken();const f=fixture("test");
  equal((await f.handler(req({...payment,password:"wrong"},token))).status,403);equal(f.calls.length,1);
  equal((await f.handler(req({...payment,phone:"123"},token))).status,400);
  equal((await f.handler(req({...payment,amount:0.5},token))).status,400);equal(f.calls.length,1);equal(f.dispatched(),0);
  f.setDenied(true);equal((await f.handler(req(payment,token))).status,429);equal(f.dispatched(),0);
  const paused=fixture("test",false);equal((await paused.handler(req(payment,token))).status,503);equal(paused.calls.length,0);
});
Deno.test("tenant summary and status use only managed token and configured mode; no provider query",async()=>{
  const f=fixture("test"),token=issueToken();
  const r=await f.handler(req({action:"payment_summary",mode:"live",tenant_id:"forged"},token));equal(r.status,200);
  equal(f.calls[0],{name:"palpluss_rent_summary",payload:{p_token_hash:await tokenDigest(token),p_mode:"test"}});
  const status=await f.handler(req({action:"payment_status",attempt_id:version,mode:"live"},token));equal(status.status,200);
  equal(f.calls[1],{name:"palpluss_rent_status",payload:{p_token_hash:await tokenDigest(token),p_attempt_id:version,p_mode:"test"}});
  equal(f.dispatched(),0);
});


Deno.test("managed tenant statement never takes tenant identity from JSON and forwards only a token digest",async()=>{
  const calls:{name:string;payload:Record<string,unknown>}[]=[];
  const token=issueToken(),handler=createTenantHandler({
    allowedOrigins:new Set([origin]),getLandlordId:async()=>{throw Error("Landlord auth must not be used")},
    passwords:{hash:async()=>"unused",verify:async()=>false},
    rpc:async(name,payload)=>{calls.push({name,payload});if(name!=="tenant_statement")throw Error("Unexpected RPC");return {tenant_id:tenant,entries:[]}}
  });
  const body={action:"statement",month:"2026-12-01",limit:25,offset:25};
  equal((await handler(req(body,"valid.landlord.jwt"))).status,401);
  equal((await handler(req({...body,tenant_id:org},token))).status,400);
  equal((await handler(req({...body,organization_id:org},token))).status,400);
  equal((await handler(req({...body,offset:-1},token))).status,400);
  equal((await handler(req({...body,limit:51},token))).status,400);
  equal(calls.length,0);
  const r=await handler(req(body,token));equal(r.status,200);equal((await r.json()).statement.tenant_id,tenant);
  equal(calls,[{name:"tenant_statement",payload:{p_token_hash:await tokenDigest(token),p_month:"2026-12-01",p_limit:25,p_offset:25}}]);
  ok(!JSON.stringify(calls).includes(token));
});

Deno.test("username availability uses verified actor, normalises username and returns only boolean",async()=>{
  const f=fixture();
  const body={action:"admin_check_username",organization_id:org,username:" JAMES ",actor_id:"forged"};
  const r=await f.handler(req(body,"valid.landlord.jwt"));
  equal(r.status,200);equal(await r.json(),{available:false});
  equal(f.calls,[{name:"admin_username_available",payload:{p_actor_id:owner,p_organization_id:org,p_username:"james"}}]);
  const free=await f.handler(req({...body,username:"newname"},"valid.landlord.jwt"));
  equal(await free.json(),{available:true});
});
Deno.test("username availability rejects anonymous, tenant, malformed and unauthorized requests",async()=>{
  const f=fixture(),body={action:"admin_check_username",organization_id:org,username:"james"};
  equal((await f.handler(req(body))).status,401);
  equal((await f.handler(req(body,issueToken()))).status,401);
  equal((await f.handler(req({...body,username:"!bad"},"valid.landlord.jwt"))).status,400);
  equal(f.calls.length,0);
  f.setDenied(true);
  equal((await f.handler(req(body,"valid.landlord.jwt"))).status,403);
});

Deno.test("managed onboarding validates Kenyan phone and distinct emergency contact before creating",async()=>{
  const f=fixture();
  const invalid=await f.handler(req({...onboarding,tenant:{...onboarding.tenant,phone:"123"}},"valid.landlord.jwt"));
  equal(invalid.status,400);
  const duplicate=await f.handler(req({...onboarding,emergency_contact:{...onboarding.emergency_contact,phone:"+254 700 000 000"}},"valid.landlord.jwt"));
  equal(duplicate.status,400);
  ok(f.calls.every(call=>call.name==="admin_onboarding_access"));
});
