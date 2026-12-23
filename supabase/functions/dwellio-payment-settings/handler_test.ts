import { createPaymentSettingsHandler,HttpError } from "./handler.ts";
import { ChannelClient,channelLabel,type Target } from "../_shared/palpluss_channels.ts";
const route="00000000-0000-4000-8000-000000000010",actor="00000000-0000-4000-8000-000000000001",channel="00000000-0000-4000-8000-000000000011",account="00000000-0000-4000-8000-000000000012";
const target:Target={route_id:route,type:"PAYBILL",shortcode:"123456",account_number:"RENT"};
const resultChannel={id:channel,tenantId:account,type:target.type,shortcode:target.shortcode,accountNumber:target.account_number,name:channelLabel(route)};
function check(v:unknown){if(!v)throw Error("Assertion failed")}
function fixture(opts:{admin?:boolean;disabled?:boolean;pending?:boolean;fail?:boolean;blocked?:boolean;reuse?:boolean}={}){
 const calls:{name:string;args:Record<string,unknown>}[]=[];let creates=0,gets=0,claimed=false;
 const provider={
  create:async(t:Target)=>{creates++;check(t.route_id===route);if(opts.fail)throw Error("network");return opts.pending?{approvalId:account}:{channelId:channel}},
  get:async()=>{gets++;return resultChannel}
 };
 const handler=createPaymentSettingsHandler({origins:new Set(["https://fixture.example"]),authenticate:async jwt=>{if(jwt!=="valid")throw new HttpError(401,"Invalid");return actor},
  provider:opts.disabled?undefined:provider,rpc:async(name,args)=>{
   calls.push({name,args});check(args.p_actor_id===actor);
   if(name==="payment_ops_access")return opts.admin??true;
   if(name==="begin_channel_registration"){if(claimed)throw new HttpError(409,"Already claimed");claimed=true;return {...target,...(opts.reuse?{reuse_channel_id:channel,reuse_account_id:account}:{})}}
   if(name==="channel_review_snapshot")return {...target,provider_channel_id:channel,provider_account_id:account};
   if(name==="activate_registered_channel"&&opts.blocked)throw new HttpError(409,"Pending payment");
   return {};
  }});
 return {handler,calls,creates:()=>creates,gets:()=>gets};
}
function req(action:string,args:Record<string,unknown>={},jwt="valid"){
 return new Request("https://fixture.example/api",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+jwt,Origin:"https://fixture.example"},body:JSON.stringify({action,route_id:route,...args})});
}
const approve={ownership_verified:true,verification_reference:"KYC fixture"};
Deno.test("landlord cannot approve or provide spoofed actor; no provider calls",async()=>{
 const f=fixture({admin:false});const res=await f.handler(req("approve",{...approve,actor_id:account}));check(res.status===403);check(f.creates()===0);check(f.calls.length===1);
});
Deno.test("disabled live registration sends no requests and does not claim",async()=>{
 const f=fixture({disabled:true});check((await f.handler(req("approve",approve))).status===503);check(f.calls.length===1);check(f.creates()===0);
});
Deno.test("independent ownership required; active registration exactly once",async()=>{
 const f=fixture();check((await f.handler(req("approve",{...approve,ownership_verified:false}))).status===400);
 const res=await f.handler(req("approve",approve));check((await res.json()).status==="approved");check(f.creates()===1&&f.gets()===1);
 check(f.calls.some(c=>c.name==="channel_registration_outcome"&&c.args.p_state==="registered"));
 check((await f.handler(req("approve",approve))).status===409);check(f.creates()===1);
});
Deno.test("provider pending approval and network ambiguity never activate",async()=>{
 for(const opts of [{pending:true},{fail:true}]){
  const f=fixture(opts);const r=await f.handler(req("approve",approve));const b=await r.json();
  check(b.status===(opts.pending?"provider_pending":"needs_review"));check(!f.calls.some(c=>c.name==="activate_registered_channel"));check(f.creates()===1);
 }
});
Deno.test("reuse and recovery GET existing channel without POST; blocked activation is persisted",async()=>{
 const f=fixture({reuse:true,blocked:true});check((await (await f.handler(req("approve",approve))).json()).status==="registered");
 check(f.creates()===0&&f.gets()===1);
 const g=fixture();check((await (await g.handler(req("reconcile",{channel_id:account}))).json()).status==="approved");check(g.creates()===0&&g.gets()===1);
});
Deno.test("channel transport pins endpoint, excludes default, matches get details",async()=>{
 const calls:{method:string;url:string;body:Record<string,unknown>|null}[]=[];
 const fetcher=(async(input:RequestInfo|URL,init?:RequestInit)=>{
  calls.push({method:init?.method??"GET",url:String(input),body:init?.body?JSON.parse(String(init.body)):null});
  return Response.json({success:true,data:resultChannel});
 }) as typeof fetch;
 const client=new ChannelClient("pp_live_fixture",fetcher);
 const r=await client.create(target);check("channelId" in r&&r.channelId===channel);
 const got=await client.get(channel,target);check(got.tenantId===account);
 check(calls[0].body?.isDefault===false);check(calls[0].url==="https://api.palpluss.com/v1/payment-wallet/channels");
 check(calls[0].body?.accountNumber==="RENT");
 let failed=false;try{await client.get(channel,{...target,shortcode:"999999"})}catch{failed=true}check(failed);
});


function exceptionFixture(opts:{operator?:boolean;enabled?:boolean;ownerBlocked?:boolean;providerFails?:boolean;replay?:boolean}={}){
 const calls:{name:string;args:Record<string,unknown>}[]=[];const gets:string[]=[];
 const tx={id:channel,providerAccountId:account,channelId:route,status:"SUCCESS",amount:500,currency:"KES" as const,phone:"254712345678",reference:"RENT-REFERENCE",type:"STK_PUSH",receipt:"RECEIPTABC",resultCode:"0",providerRequestId:null,providerCheckoutId:null,mode:"live" as const};
 const handler=createPaymentSettingsHandler({origins:new Set(["https://fixture.example"]),authenticate:async()=>actor,exceptionEnabled:opts.enabled??true,
  recovery:{getTransaction:async id=>{gets.push(id);if(opts.providerFails)throw Error("network");return tx}},
  rpc:async(name,args)=>{calls.push({name,args});check(args.p_actor_id===actor);
   if(name==="payment_ops_access")return opts.operator??true;
   if(name==="exception_begin")return {check_id:route,transaction_id:channel};
   if(name==="exception_owner_work"){if(opts.ownerBlocked)throw new HttpError(403,"Forbidden");return opts.replay?{check_id:route,already_recorded:true,receipt:"RECEIPTABC",payment_id:account}:{check_id:route,transaction_id:channel}}
   return {};
  }});
 const request=(action:string,args:Record<string,unknown>)=>handler(new Request("https://fixture.example/api",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer valid"},body:JSON.stringify({action,...args})}));
 return {request,calls,gets,tx};
}
const ownerEvidence={organization_id:account,check_id:route,receipt:"receiptabc",verification_reference:"Verified statement",verified_receiving_account:true};
Deno.test("exception operator permission and disabled flag block provider requests",async()=>{
 for(const opts of [{operator:false},{enabled:false}]){const f=exceptionFixture(opts);check((await f.request("exception_begin",{attempt_id:route})).status===(opts.operator===false?403:503));check(f.gets.length===0)}
});
Deno.test("exception verification only queries server-authorized candidate and records provider response",async()=>{
 const f=exceptionFixture();check((await f.request("exception_begin",{attempt_id:route,candidate_id:account,amount:500})).status===400);
 check((await f.request("exception_begin",{attempt_id:route,candidate_id:account})).status===200);
 check(f.gets.length===1&&f.gets[0]===channel);check(f.calls.at(-1)?.name==="exception_verify"&&f.calls.at(-1)?.args.p_query===f.tx);
 const g=exceptionFixture({providerFails:true});check((await g.request("exception_begin",{attempt_id:route})).status===200);check(g.calls.at(-1)?.args.p_query===null);
});
Deno.test("receiving-owner authorization and explicit evidence required before GET",async()=>{
 const f=exceptionFixture({ownerBlocked:true});check((await f.request("exception_confirm",ownerEvidence)).status===403);check(f.gets.length===0);
 const g=exceptionFixture();check((await g.request("exception_confirm",{...ownerEvidence,verified_receiving_account:false})).status===400);
 check((await g.request("exception_confirm",{...ownerEvidence,amount:500})).status===400);check(g.gets.length===0);
 check((await g.request("exception_confirm",ownerEvidence)).status===200);
 check(g.gets[0]===channel&&g.calls[0].name==="exception_owner_work"&&g.calls.at(-1)?.args.p_receipt==="RECEIPTABC"&&g.calls.at(-1)?.args.p_query===g.tx);
});
Deno.test("failed fresh GET never confirms; same evidence replay requires no GET",async()=>{
 const f=exceptionFixture({providerFails:true});check((await f.request("exception_confirm",ownerEvidence)).status===503);check(!f.calls.some(c=>c.name==="exception_confirm"));
 const g=exceptionFixture({replay:true});check((await g.request("exception_confirm",{...ownerEvidence,receipt:"OTHER123"})).status===409);
 const res=await g.request("exception_confirm",ownerEvidence);check(res.status===200&&(await res.json()).payment.already_recorded===true);check(g.gets.length===0);
});

Deno.test("financial report derives actor from verified JWT, accepts only org and month, performs no provider operations",async()=>{
 const calls:{name:string;args:Record<string,unknown>}[]=[];
 const report={organization_id:account,period_start:"2026-12-01",expected:100};
 const handler=createPaymentSettingsHandler({origins:new Set(["https://fixture.example"]),
  authenticate:async jwt=>{if(jwt!=="valid")throw new HttpError(401,"Invalid");return actor},
  rpc:async(name,args)=>{calls.push({name,args});if(args.p_org!==account)throw new HttpError(403,"Forbidden");return report}});
 const request=(args:Record<string,unknown>,jwt="valid")=>handler(new Request("https://fixture.example/api",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+jwt},body:JSON.stringify({action:"financial_dashboard",...args})}));
 const valid={organization_id:account,month:"2026-12-01"};
 check((await request(valid,"not-valid")).status===401);
 check((await request({...valid,p_actor_id:account})).status===400);
 check((await request({...valid,month:"2026-13-01"})).status===400);
 check((await request({...valid,organization_id:"bad"})).status===400);
 check(calls.length===0);
 const res=await request(valid);check(res.status===200&&(await res.json()).financials.expected===100);
 check(calls.length===1&&calls[0].name==="financial_dashboard"&&calls[0].args.p_actor_id===actor&&calls[0].args.p_month==="2026-12-01");
 check((await request({...valid,organization_id:channel})).status===403);
});

Deno.test("landlord statement accepts only verified actor, scoped tenant, period and pagination",async()=>{
 const calls:{name:string;args:Record<string,unknown>}[]=[];
 const handler=createPaymentSettingsHandler({origins:new Set(),authenticate:async jwt=>{if(jwt!=="valid")throw new HttpError(401,"Invalid");return actor},
  rpc:async(name,args)=>{calls.push({name,args});if(args.p_org!==account)throw new HttpError(403,"Forbidden");return {tenant_id:route}}});
 const send=(args:Record<string,unknown>,jwt="valid")=>handler(new Request("https://fixture.example/api",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+jwt},body:JSON.stringify({action:"landlord_tenant_statement",...args})}));
 const valid={organization_id:account,tenant_id:route,month:null,limit:25,offset:0};
 check((await send(valid,"bad")).status===401);check((await send({...valid,p_actor_id:account})).status===400);
 check((await send({...valid,limit:51})).status===400);check((await send({...valid,month:"2026-13-01"})).status===400);
 check(calls.length===0);
 const r=await send(valid);check(r.status===200&&(await r.json()).statement.tenant_id===route);
 check(calls[0].name==="landlord_tenant_statement"&&calls[0].args.p_actor_id===actor&&calls[0].args.p_tenant_id===route);
 check((await send({...valid,organization_id:channel})).status===403);
});

Deno.test("paged usage reporting uses verified actor, rejects spoofing and invalid offsets",async()=>{
 const f=exceptionFixture({operator:false});
 const r=await f.request("usage_account_page",{organization_id:account,statement_offset:20,receipt_offset:40});
 check(r.status===200);check(f.calls.length===1);
 check(f.calls[0].name==="usage_account_page");
 check(f.calls[0].args.p_actor_id===actor&&f.calls[0].args.p_org===account);
 check(f.calls[0].args.p_statement_offset===20&&f.calls[0].args.p_receipt_offset===40);
 for(const invalid of [{actor_id:route},{receipt_offset:-1},{statement_offset:1.5},{receipt_offset:1000001},{statement_offset:"20"}]){
  check((await f.request("usage_account_page",{organization_id:account,...invalid})).status===400)
 }
 check(f.calls.length===1);check(f.gets.length===0)
});

Deno.test("subscription summary is read-only, verified actor scoped and rejects client identity/price/coverage claims",async()=>{
 const f=exceptionFixture({operator:false});
 const res=await f.request("subscription_account",{organization_id:account});
 check(res.status===200);check(f.calls.length===1&&f.calls[0].name==="subscription_account");
 check(f.calls[0].args.p_actor_id===actor&&f.calls[0].args.p_org===account);
 for(const bad of [{actor_id:route},{plan_id:channel},{amount:1},{has_paid_current_period:true},{customer_id:route}]){
  check((await f.request("subscription_account",{organization_id:account,...bad})).status===400);
 }
 check(f.calls.length===1&&f.gets.length===0)
});

Deno.test("subscription catalogue and initial invoice enforce both gates, verified actor and exact plan/date fields",async()=>{
 const calls:{name:string;args:Record<string,unknown>}[]=[]
 const create=(enabled:boolean,dbEnabled:boolean)=>createPaymentSettingsHandler({origins:new Set(["https://fixture.example"]),
  authenticate:async jwt=>{if(jwt!=="valid")throw new HttpError(401,"Invalid token");return actor},
  subscriptionInvoiceEnabled:enabled,rpc:async(name,args)=>{calls.push({name,args});
   if(name==="subscription_catalog")return {invoice_enabled:dbEnabled,can_issue_initial_invoice:dbEnabled,plans:[]};
   return {invoice_id:route,already_issued:false}
  }})
 const request=(handler:ReturnType<typeof create>,action:string,args:Record<string,unknown>,jwt="valid")=>handler(new Request("https://fixture.example/api",{
  method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+jwt},body:JSON.stringify({action,...args})}))
 const base={organization_id:account,plan_version_id:channel,expected_start:"2026-12-23",confirmed:true}
 const off=create(false,true)
 const cat=await (await request(off,"subscription_catalog",{organization_id:account})).json()
 check(cat.catalog.invoice_enabled===false&&cat.catalog.can_issue_initial_invoice===false)
 check((await request(off,"subscription_issue_initial",base)).status===503);check(calls.length===1)
 const on=create(true,true)
 const ok=await request(on,"subscription_issue_initial",base);check(ok.status===200)
 check(calls[1].name==="subscription_issue_initial");check(calls[1].args.p_actor_id===actor&&calls[1].args.p_org===account&&calls[1].args.p_plan===channel&&calls[1].args.p_expected_start==="2026-12-23")
 for(const bad of [{expected_tenants:0},{expected_tenants:1.1},{expected_tenants:"5"},{amount:1},{actor_id:route},{period_end:"2099-01-01"},{confirmed:false},{expected_start:"2026-02-31"}]){
  check((await request(on,"subscription_issue_initial",{...base,...bad})).status===400)
 }
 check((await request(on,"subscription_issue_initial",base,"invalid")).status===401)
 check(calls.length===2)
 check((await request(on,"subscription_issue_initial",{...base,expected_tenants:5})).status===200)
 check(calls[2].args.p_expected_tenants===5)
 const dbOff=await (await request(create(true,false),"subscription_catalog",{organization_id:account})).json()
 check(dbOff.catalog.invoice_enabled===false&&dbOff.catalog.can_issue_initial_invoice===false)
});

function subscriptionCheckoutFixture(options:{disabled?:boolean;timeout?:boolean;saveFails?:boolean}={}){
 const seen:string[]=[];let sent=0,claimed=false,state="ready";
 const handler=createPaymentSettingsHandler({
  origins:new Set(),authenticate:async jwt=>{if(jwt!=="valid")throw new HttpError(401,"Unauthorized");return actor},
  subscriptionInvoiceEnabled:true,
  subscriptionTransport:options.disabled?undefined:{mode:"live",initiateSubscription:async intent=>{
   sent++;check(intent.phone==="254712345678"&&intent.route.channelId===channel&&intent.amount===500)
   if(options.timeout)throw Error("Provider outcome unknown");
   return {id:route,providerAccountId:account,channelId:channel,status:"PENDING",amount:500,currency:"KES",phone:intent.phone,reference:intent.reference,type:"STK",receipt:null,resultCode:null,providerRequestId:null,providerCheckoutId:null,mode:"live"}
  }},
  rpc:async(name,args)=>{
   seen.push(name);
   if(name==="subscription_finish_payment"){
    check(args.p_attempt_id===route&&!args.p_definite_rejection);
    if(options.saveFails)throw Error("Write failed")
    state=args.p_transaction?"pending":"review";return {status:state}
   }
   check(args.p_actor_id===actor&&args.p_org===account);
   if(name==="subscription_checkout_view")return {organization_id:account,checkout:{invoice_id:channel,state,outstanding:500}};
   check(name==="subscription_start_checkout"&&args.p_invoice===channel&&args.p_phone==="254712345678"&&args.p_expected_due===500);
   const attempt={attempt_id:route,invoice_id:channel,amount:500};
   if(claimed)return {attempt,claim:null};
   claimed=true;state="pending";
   return {attempt,claim:{id:route,organization_id:account,invoice_id:channel,requested_by:actor,status:"submitting",mode:"live",currency:"KES",amount:500,phone_number:args.p_phone,account_reference:"MS123456789A",destination_type:"PAYBILL",shortcode:"123456",destination_account_number:"PRIVATE",provider_channel_id:channel,provider_account_id:account}}
  }
 });
 const request=(action:string,args:Record<string,unknown>,jwt="valid")=>handler(new Request("https://fixture.example/api",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+jwt},body:JSON.stringify({action,organization_id:account,...args})}));
 const pay=(extra:Record<string,unknown>={},jwt="valid")=>request("subscription_pay",{invoice_id:channel,request_key:route,phone:"0712345678",expected_due:500,confirmed:true,...extra},jwt);
 return {pay,view:()=>request("subscription_checkout_view",{}),seen,sent:()=>sent}
}
Deno.test("checkout requires explicit confirmation and authenticated identity, rejects private fields and invalid phones",async()=>{
 const f=subscriptionCheckoutFixture()
 for(const extra of [{confirmed:false},{actor_id:route},{provider_channel_id:route},{amount:1},{expected_due:1.5},{phone:"abc"},{request_key:"invalid"}]){
  check((await f.pay(extra)).status===400)
 }
 check((await f.pay({},"invalid")).status===401&&f.seen.length===0&&f.sent()===0)
 const off=subscriptionCheckoutFixture({disabled:true})
 check((await off.pay()).status===503&&off.seen.length===0)
 check((await (await off.view()).json()).catalog.checkout.state==="disabled")
});
Deno.test("checkout retry and status refresh never send a duplicate, private dispatch data stays on server",async()=>{
 const f=subscriptionCheckoutFixture()
 const res=await f.pay(),text=await res.text()
 check(res.status===200&&JSON.parse(text).catalog.checkout.state==="pending")
 check(!text.includes("PRIVATE")&&!text.includes("254712345678")&&!text.includes("provider_channel"))
 await f.pay();await f.view();check(f.sent()===1&&f.seen.filter(x=>x==="subscription_finish_payment").length===1)
});
Deno.test("uncertain transport and lost outcome write retain blocking payment status",async()=>{
 const f=subscriptionCheckoutFixture({timeout:true})
 check((await (await f.pay()).json()).catalog.checkout.state==="review")
 const g=subscriptionCheckoutFixture({saveFails:true})
 check((await g.pay()).status===503);check((await (await g.view()).json()).catalog.checkout.state==="pending")
 await g.pay();check(g.sent()===1)
});

function periodFixture(opts:{disabled?:boolean;noWork?:boolean;mismatch?:boolean}={}){
 const calls:string[]=[]
 const handler=createPaymentSettingsHandler({
  origins:new Set(),authenticate:async()=>actor,subscriptionInvoiceEnabled:!opts.disabled,
  subscriptionLookup:opts.disabled?undefined:async id=>{
   calls.push("lookup");check(id===channel)
   return {id:opts.mismatch?account:id,providerAccountId:account,channelId:channel,status:"SUCCESS",amount:500,
    currency:"KES",phone:"254712345678",reference:"MS123456789A",type:"STK",receipt:"PRIVATE",resultCode:"0",
    providerRequestId:null,providerCheckoutId:null,mode:"live"}
  },
  rpc:async(name,args)=>{
   calls.push(name)
   if(name==="subscription_settle_event"){
    check(args.p_event_id==="evt-signed"&&Object.keys(args).length===2)
    return {outcome:"confirmed"}
   }
   check(args.p_actor_id===actor&&args.p_org===account)
   if(name==="subscription_recheck_work"){
    check(args.p_attempt===route)
    return opts.noWork?null:{event_id:"evt-signed",transaction_id:channel}
   }
   if(name==="subscription_checkout_view")return {organization_id:account,can_renew:true,can_recheck:true,checkout:null}
   check(name==="subscription_renew"&&args.p_previous===route&&args.p_plan===channel&&args.p_expected_start==="2026-12-23")
   return {invoice_id:actor,already_issued:false}
  }
 })
 const send=(action:string,body:Record<string,unknown>)=>handler(new Request("https://fixture.example/api",{
  method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer fixture"},
  body:JSON.stringify({action,organization_id:account,...body})}))
 return {calls,send}
}
Deno.test("renewal requires confirmation, prior invoice and exact date and excludes price overrides",async()=>{
 const f=periodFixture(),base={plan_version_id:channel,expected_start:"2026-12-23",previous_invoice_id:route,confirmed:true}
 for(const extra of [{confirmed:false},{previous_invoice_id:undefined},{expected_start:"2026-02-30"},{amount:1},{actor_id:account}]){
  check((await f.send("subscription_renew",{...base,...extra})).status===400)
 }
 check((await f.send("subscription_issue_initial",base)).status===400)
 check((await f.send("subscription_renew",base)).status===200&&f.calls.join()==="subscription_renew")
 const off=periodFixture({disabled:true})
 check((await off.send("subscription_renew",base)).status===503)
 check((await off.send("subscription_recheck",{attempt_id:route})).status===503)
 const v=await (await off.send("subscription_checkout_view",{})).json()
 check(!v.catalog.can_renew&&!v.catalog.can_recheck)
})
Deno.test("manual recovery uses only the signed inbox reference, never a client transaction or STK POST",async()=>{
 const f=periodFixture(),b={attempt_id:route}
 for(const extra of [{transaction_id:channel},{event_id:"fake"},{phone:"0712345678"},{receipt:"fake"}]){
  check((await f.send("subscription_recheck",{...b,...extra})).status===400)
 }
 const res=await f.send("subscription_recheck",b)
 check(res.status===200&&!/PRIVATE|evt-signed|254712345678/.test(await res.text()))
 check(f.calls.join()==="subscription_recheck_work,lookup,subscription_settle_event,subscription_checkout_view")
})
Deno.test("a missing signed event skips lookup and a mismatched response cannot settle",async()=>{
 const f=periodFixture({noWork:true}),b={attempt_id:route}
 check((await f.send("subscription_recheck",b)).status===200&&f.calls.join()==="subscription_recheck_work,subscription_checkout_view")
 const bad=periodFixture({mismatch:true})
 check((await bad.send("subscription_recheck",b)).status===503&&bad.calls.join()==="subscription_recheck_work,lookup")
})
