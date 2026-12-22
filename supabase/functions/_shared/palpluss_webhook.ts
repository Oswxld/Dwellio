// PalPluss Standard Webhooks scheme. Verify exact raw bytes before JSON parsing.
const encoder=new TextEncoder();
const allowedEvents=new Map([
  ["transaction.success","SUCCESS"],["transaction.failed","FAILED"],["transaction.cancelled","CANCELLED"],
  ["transaction.expired","EXPIRED"],["transaction.reversed","REVERSED"],
]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Json=Record<string,unknown>;
export interface InboxEvent {
  eventId:string;transactionId:string;mode:"test"|"live";eventType:string;payload:Json;payloadHash:string;
}
export class WebhookError extends Error {constructor(public status:number,message:string){super(message)}}
function decode64(value:string):Uint8Array<ArrayBuffer> {
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw new Error("Invalid base64");
  return Uint8Array.from(atob(value),c=>c.charCodeAt(0));
}
function secretBytes(secret:string) {
  if(!secret.startsWith("whsec_"))throw new Error("Invalid PalPluss signing secret");
  const bytes=decode64(secret.slice(6));
  if(bytes.length<16)throw new Error("Invalid PalPluss signing secret");
  return bytes;
}
export async function createWebhookVerifier(secrets:string[]) {
  if(!secrets.length)throw new Error("PalPluss signing secret required");
  const keys=await Promise.all(secrets.map(s=>crypto.subtle.importKey("raw",secretBytes(s),{name:"HMAC",hash:"SHA-256"},false,["verify"])));
  return async (raw:Uint8Array<ArrayBuffer>, headers:Headers, now:number=Date.now()):Promise<boolean>=>{
    const id=headers.get("webhook-id"),timestamp=headers.get("webhook-timestamp"),signatures=headers.get("webhook-signature");
    if(!id||!/^[A-Za-z0-9._:-]{1,160}$/.test(id)||!timestamp||!/^\d{1,12}$/.test(timestamp)||!signatures||signatures.length>4096||
      Math.abs(now/1000-Number(timestamp))>300)return false;
    const prefix=encoder.encode(id+"."+timestamp+".");
    const message=new Uint8Array(prefix.byteLength+raw.byteLength);message.set(prefix);message.set(raw,prefix.byteLength);
    for(const part of signatures.split(/\s+/)) {
      const [version,signature,...extra]=part.split(",");
      if(version!=="v1"||!signature||extra.length)continue;
      let supplied:Uint8Array<ArrayBuffer>;try{supplied=decode64(signature)}catch{continue;}
      if(supplied.length!==32)continue;
      for(const key of keys)if(await crypto.subtle.verify("HMAC",key,supplied,message))return true;
    }
    return false;
  };
}
async function readRaw(req:Request):Promise<Uint8Array<ArrayBuffer>> {
  const max=65536;
  if(Number(req.headers.get("content-length")??0)>max)throw new WebhookError(413,"Callback too large");
  if(!req.body)throw new WebhookError(400,"Callback missing");
  const reader=req.body.getReader(), chunks:Uint8Array[]=[];let size=0;
  try{
    for(;;){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;
      if(size>max){await reader.cancel();throw new WebhookError(413,"Callback too large")}chunks.push(next.value);}
  }finally{reader.releaseLock()}
  const raw=new Uint8Array(size);let offset=0;for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.byteLength;}
  return raw;
}
function record(value:unknown):Json {
  if(!value||typeof value!=="object"||Array.isArray(value))throw new WebhookError(400,"Invalid callback");
  return value as Json;
}
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
export function createPalPlussWebhookHandler(deps:{
  verify:(raw:Uint8Array<ArrayBuffer>,headers:Headers)=>Promise<boolean>;
  ingest:(event:InboxEvent)=>Promise<void>;
}) {
  const response=(status:number,data:Json)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
  return async (req:Request):Promise<Response>=>{
    try{
      if(req.method!=="POST")return response(405,{error:"Method not allowed"});
      if(!(req.headers.get("content-type")??"").toLowerCase().startsWith("application/json"))return response(415,{error:"Expected JSON"});
      const raw=await readRaw(req);
      if(!await deps.verify(raw,req.headers))return response(400,{error:"Invalid callback signature"});
      let payload:Json;try{payload=record(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)))}catch{throw new WebhookError(400,"Invalid callback JSON")}
      // A signed console test is acknowledged but cannot create a payment.
      if(payload.event==="webhook.test"&&payload.event_type==="webhook.test")return response(200,{received:true});
      if(payload.event!=="transaction.updated"||typeof payload.event_type!=="string"||!allowedEvents.has(payload.event_type))throw new WebhookError(400,"Unsupported event");
      const tx=record(payload.transaction);
      // Ignore authentic unrelated B2C events; this gateway never performs payouts.
      if(tx.type==="B2C")return response(200,{received:true});
      if(tx.type!=="STK"||typeof tx.id!=="string"||!uuid.test(tx.id)||tx.status!==allowedEvents.get(payload.event_type)||
        tx.currency!=="KES"||typeof tx.amount!=="number"||!Number.isFinite(tx.amount)||tx.amount<=0)
        throw new WebhookError(400,"Invalid transaction event");
      const modeMarkers=[payload.livemode,tx.livemode].filter(x=>x!==undefined);
      if(modeMarkers.some(x=>typeof x!=="boolean")||(modeMarkers.includes(true)&&modeMarkers.includes(false)))
        throw new WebhookError(400,"Conflicting callback mode");
      const headerMode=req.headers.get("x-palpluss-livemode");
      const mode=modeMarkers.includes(false)?"test":"live";
      if(headerMode!==null&&headerMode!==(mode==="live"?"true":"false"))throw new WebhookError(400,"Conflicting callback mode");
      const hash=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)));
      await deps.ingest({eventId:req.headers.get("webhook-id")!,transactionId:tx.id.toLowerCase(),mode,
        eventType:payload.event_type,payload,payloadHash:hash});
      // Durable inbox first, then acknowledge. Duplicate callbacks are idempotent.
      return response(200,{received:true});
    }catch(error){
      if(error instanceof WebhookError)return response(error.status,{error:error.message});
      // Never print callback body, payer phone, M-Pesa receipt or secrets.
      console.error("Dwellio PalPluss webhook: inbox unavailable");
      return response(503,{error:"Callback could not be stored; retry"});
    }
  };
}
