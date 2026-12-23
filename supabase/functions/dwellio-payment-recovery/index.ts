import {createRecoveryWorker} from "./handler.ts";
import {PalPlussClient} from "../_shared/palpluss.ts";
const enabled=Deno.env.get("PALPLUSS_RECOVERY_ENABLED")==="true"&&Deno.env.get("PALPLUSS_AUTO_RECOVERY_ENABLED")==="true";
const url=Deno.env.get("SUPABASE_URL")?.replace(/\/$/,""),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const secret=Deno.env.get("DWELLIO_RECOVERY_CRON_SECRET")??"";
if(!url||!service||secret.length<32||secret.length>256)throw Error("Recovery worker configuration missing");
const client=enabled?new PalPlussClient(Deno.env.get("PALPLUSS_API_KEY")??"",Deno.env.get("PALPLUSS_CALLBACK_URL")??""):null;
if(client&&client.mode!=="live")throw Error("Recovery requires a live key");
Deno.serve(createRecoveryWorker({enabled,secret,getTransaction:id=>{if(!client)throw Error("Recovery disabled");return client.getTransaction(id)},
 rpc:async(name,args)=>{
  const res=await fetch(url+"/rest/v1/rpc/dwellio_v2_"+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(args),signal:AbortSignal.timeout(6000)});
  if(!res.ok)throw Error("Recovery RPC failed");return res.json();
 }
}));
