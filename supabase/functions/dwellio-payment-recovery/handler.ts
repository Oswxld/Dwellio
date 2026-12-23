import type {StkTransaction} from "../_shared/palpluss.ts";
import {identifier,object} from "../_shared/palpluss_channels.ts";
type Json=Record<string,unknown>;
type Dependencies={enabled:boolean;secret:string;rpc:(name:string,args:Json)=>Promise<unknown>;getTransaction:(id:string)=>Promise<StkTransaction>};
const MAX_PER_RUN=3;
async function equalSecret(a:string,b:string){
 if(a.length>256||b.length<32||b.length>256)return false;
 const enc=new TextEncoder();
 const digest=async(s:string)=>new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s)));
 const [x,y]=await Promise.all([digest(a),digest(b)]);
 let diff=0;for(let i=0;i<x.length;i++)diff|=x[i]^y[i];return diff===0;
}
export function createRecoveryWorker(deps:Dependencies){
 return async(req:Request)=>{
  const reply=(status:number,data:Json)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
  if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
  if(!await equalSecret(req.headers.get("x-dwellio-recovery-secret")??"",deps.secret))return reply(403,{error:"Forbidden"});
  if(!deps.enabled)return reply(503,{error:"Scheduled recovery disabled"});
  let processed=0,queries=0;
  const started=Date.now();
  try{
   for(let i=0;i<MAX_PER_RUN&&Date.now()-started<35000;i++){
    const raw=await deps.rpc("recovery_auto_claim",{});if(raw==null)break;
    const work=object(raw);processed++;
    if(work.outcome!=="checking")continue;
    const check=identifier(work.check_id),txId=identifier(work.transaction_id);
    let query:StkTransaction|null=null;
    try{queries++;const tx=await deps.getTransaction(txId);if(tx.id===txId&&tx.mode==="live")query=tx}catch{/* retry later, no dispatch */}
    await deps.rpc("recovery_auto_finish",{p_check_id:check,p_query:query});
   }
   return reply(200,{processed,queries});
  }catch{console.error("Dwellio scheduled recovery stopped; unfinished claims expire");return reply(503,{error:"Recovery interrupted",processed,queries})}
 };
}
