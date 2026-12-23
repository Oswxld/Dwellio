import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "jsr:@supabase/server@^1";
import { deliver,settings,type Rpc } from "../_shared/tenant_sms.ts";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export default {
  fetch:withSupabase({auth:"user"},async(req,ctx)=>{
    if(req.method!=="POST")return Response.json({error:"POST required"},{status:405});
    const actor=ctx.userClaims?.id;
    if(!actor||!uuid.test(actor))return Response.json({error:"Sign in required"},{status:401});
    const body=await req.json().catch(()=>null);
    const ids=body?.invoice_ids;
    if(!Array.isArray(ids)||ids.length<1||ids.length>10||Object.keys(body).length!==1||
      ids.some(id=>typeof id!=="string"||!uuid.test(id)))
      return Response.json({error:"Choose 1 to 10 invoices"},{status:400});
    const config=settings(k=>Deno.env.get(k));
    if(!config)return Response.json({error:"SMS delivery is disabled"},{status:503});
    const rpc:Rpc=async(name,args)=>{
      const {data,error}=await ctx.supabaseAdmin.rpc("dwellio_v2_"+name,args);
      if(error)throw Error("Delivery unavailable");
      return data;
    };
    const results=[];
    for(const invoice_id of new Set<string>(ids)){
      const result=await deliver(config,rpc,{kind:"invoice",source_id:invoice_id},actor);
      results.push({invoice_id,...result});
    }
    return Response.json({environment:config.environment,results});
  }),
};
