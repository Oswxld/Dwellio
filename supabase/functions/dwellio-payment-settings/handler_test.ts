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
