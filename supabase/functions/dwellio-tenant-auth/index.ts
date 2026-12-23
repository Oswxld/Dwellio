import { createTenantHandler, RequestError } from "./handler.ts";
import { createPepperedPasswordOps } from "./crypto.ts";
import { PalPlussClient } from "../_shared/palpluss.ts";
import { dispatchReservedAttempt } from "../_shared/palpluss_settlement.ts";

const supabaseUrl=Deno.env.get("SUPABASE_URL")?.replace(/\/$/,"");
const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const anonKey=Deno.env.get("SUPABASE_ANON_KEY");
const configuredOrigins=(Deno.env.get("DWELLIO_ALLOWED_ORIGINS")??"").split(",").map(x=>x.trim()).filter(Boolean);
if(!supabaseUrl||!serviceKey||!anonKey) throw new Error("Dwellio tenant auth requires standard server credentials");
const allowedOrigins=new Set(configuredOrigins);
const safeErrors:Record<string,{status:number;message:string}>={
  PT400:{status:400,message:"Invalid request"},
  PT401:{status:401,message:"Invalid credentials or expired session"},
  PT402:{status:402,message:"New records are paused. Check the Dwellio subscription."},
  PT403:{status:403,message:"Access denied or password change required"},
  PT404:{status:404,message:"Record not found"},
  PT409:{status:409,message:"Record or payment unavailable. Refresh your balance or contact management if a payment is still being verified."},
  "23505":{status:409,message:"Username, email or unit reservation already exists"},
  "23514":{status:400,message:"Details violate a record constraint"},
  "22P02":{status:400,message:"Invalid request details"},
  "22003":{status:400,message:"Invalid numeric amount"},
  "22007":{status:400,message:"Invalid date"},
  "22008":{status:400,message:"Invalid date"},
};
async function rpc(name: string,payload: Record<string,unknown>):Promise<unknown>{
  const response=await fetch(supabaseUrl+"/rest/v1/rpc/dwellio_v2_"+name,{
    method:"POST",headers:{"apikey":serviceKey!,"Authorization":"Bearer "+serviceKey!,"Content-Type":"application/json","Accept":"application/json"},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)
  });
  if(!response.ok){
    let code:string|undefined;
    try{code=(await response.json())?.code;}catch{/* generic failure */}
    const safe=code?safeErrors[code]:undefined;
    if(safe) throw new RequestError(safe.status,safe.message);
    throw new RequestError(503,"Authentication temporarily unavailable");
  }
  return await response.json();
}
async function getLandlordId(jwt:string):Promise<string>{
  if(jwt.length<20 || jwt.split(".").length!==3) throw new RequestError(401,"Landlord authentication required");
  // GET /auth/v1/user validates the supplied access token with Supabase Auth.
  const response=await fetch(supabaseUrl+"/auth/v1/user",{
    headers:{apikey:anonKey!,Authorization:"Bearer "+jwt},signal:AbortSignal.timeout(10000)
  });
  if(!response.ok) {
    if(response.status===400||response.status===401||response.status===403) throw new RequestError(401,"Landlord authentication required");
    throw new RequestError(503,"Authentication temporarily unavailable");
  }
  const user=await response.json();
  if(typeof user?.id!=="string") throw new RequestError(401,"Landlord authentication required");
  return user.id;
}
const passwords=await createPepperedPasswordOps(Deno.env.get("DWELLIO_PASSWORD_PEPPER")??"");
// Never enable prompts merely because an API key exists. A live deployment
// requires explicit settings, verified channels, and settlement enabled.
const mode=Deno.env.get("PALPLUSS_CHECKOUT_MODE")??"disabled";
let checkout: import("./handler.ts").TenantDependencies["checkout"];
if(mode==="test"||mode==="live"){
  const enabling=Deno.env.get("PALPLUSS_CHECKOUT_ENABLED")==="true";
  const enabled=enabling && Deno.env.get("PALPLUSS_RECONCILIATION_ENABLED")==="true" &&
    (mode==="test"||(Deno.env.get("PALPLUSS_LIVE_PROMPTS_ENABLED")==="true"&&Deno.env.get("PALPLUSS_LIVE_SETTLEMENT_ENABLED")==="true"));
  let provider:PalPlussClient|null=null;
  if(enabled){
    provider=new PalPlussClient(Deno.env.get("PALPLUSS_API_KEY")??"",Deno.env.get("PALPLUSS_CALLBACK_URL")??"");
    if(provider.mode!==mode)throw new Error("PalPluss checkout mode and key mismatch");
  }
  checkout={mode,enabled,dispatch:async attemptId=>{
    if(!provider)throw new Error("PalPluss checkout disabled");
    return dispatchReservedAttempt(rpc,provider,attemptId);
  }};
}
Deno.serve(createTenantHandler({rpc,getLandlordId,allowedOrigins,passwords,checkout}));


