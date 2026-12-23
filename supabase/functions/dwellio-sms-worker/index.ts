import { processScheduled,settings,type Rpc } from "../_shared/tenant_sms.ts";

// Server scheduler only. No recipient, amount, template or actor from the request.
const env=(key:string)=>Deno.env.get(key);
Deno.serve(async(req:Request)=>{
  const secret=env("DWELLIO_SMS_WORKER_SECRET");
  if(req.method!=="POST"||!secret||secret.length<32||req.headers.get("x-dwellio-worker")!==secret)
    return new Response(null,{status:403});
  const url=env("SUPABASE_URL"),key=env("SUPABASE_SERVICE_ROLE_KEY"),config=settings(env);
  if(env("DWELLIO_SMS_WORKER_ENABLED")!=="true"||!url||!key||!config)return new Response(null,{status:503});
  const rpc:Rpc=async(name,args)=>{
    const response=await fetch(url+"/rest/v1/rpc/dwellio_v2_"+name,{method:"POST",headers:{apikey:key,
      Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify(args),signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error("SMS work unavailable");
    return name==="sms_finish"?null:response.json();
  };
  try{return Response.json(await processScheduled(config,rpc))}
  catch{return Response.json({error:"Unable to process SMS"},{status:503})}
});
