// Single-recipient transport shared by landlord-confirmed invoices and scheduled events.
type Env = (key:string)=>string|undefined
export type Settings = {username:string;key:string;sender?:string;environment:'sandbox'|'production'}
export type Rpc = (name:string,args:Record<string,unknown>)=>Promise<unknown>
type Outcome = {status:'accepted'|'failed'|'unknown'|'skipped';reason?:string}
type Work = {kind:'receipt'|'reminder'|'invoice';source_id:string}
export function settings(env:Env):Settings|null {
  const username=env('AFRICASTALKING_USERNAME'),key=env('AFRICASTALKING_API_KEY'),sender=env('AFRICASTALKING_SENDER_ID')
  if(!username||!key)return null
  if(username==='sandbox')return {username,key,environment:'sandbox'}
  if(!sender?.trim()||env('DWELLIO_SMS_LIVE_ENABLED')!=='true')return null
  return {username,key,sender,environment:'production'}
}
export async function deliver(config:Settings,rpc:Rpc,work:Work,actor:string|null,send:typeof fetch=fetch):Promise<Outcome>{
  let claim
  try{
    claim=await rpc('sms_claim',{p_env:config.environment,p_kind:work.kind,p_source:work.source_id,p_actor:actor}) as
      {claimed:boolean;delivery:string;message:string;phone:string;reason?:string}
  }catch{
    return {status:'skipped',reason:'Could not verify this message. Check the invoice, phone and delivery status.'}
  }
  if(!claim?.claimed)return {status:'skipped',reason:claim?.reason??'Unavailable'}
  if(!claim.delivery||typeof claim.phone!=='string'||!/^\+254[17]\d{8}$/.test(claim.phone)
    ||typeof claim.message!=='string'||!/^[A-Za-z0-9 ./,:_-]{1,160}$/.test(claim.message))
    return {status:'unknown',reason:'SMS details require review'}
  const live=config.environment==='production'
  const url=live?'https://api.africastalking.com/version1/messaging':'https://api.sandbox.africastalking.com/version1/messaging'
  const body=new URLSearchParams({username:config.username,to:claim.phone,message:claim.message})
  if(live&&config.sender)body.set('from',config.sender)
  let state:'accepted'|'failed'|'unknown'='unknown',providerId:string|null=null,cost:string|null=null
  try{
    const res=await send(url,{method:'POST',headers:{apiKey:config.key,Accept:'application/json',
      'Content-Type':'application/x-www-form-urlencoded'},body:body.toString(),redirect:'error',signal:AbortSignal.timeout(8000)})
    const recipients=(await res.json())?.SMSMessageData?.Recipients
    const r=Array.isArray(recipients)&&recipients.length===1?recipients[0]:null
    if(res.ok&&r&&(!r.number||r.number===claim.phone)){
      providerId=typeof r.messageId==='string'?r.messageId:null
      cost=typeof r.cost==='string'?r.cost:null
      if(r.status==='Success'&&Number(r.statusCode)===101)state='accepted'
      else if(r.status!=='Success'&&Number(r.statusCode)>=400&&!providerId)state='failed'
    }
  }catch{ /* Unknown outcome stays reserved. No network retries. */ }
  try{
    await rpc('sms_finish',{p_delivery:claim.delivery,p_state:state,p_provider_id:providerId,p_cost:cost})
  }catch{state='unknown'}
  return state==='accepted'?{status:state}:{status:state,reason:state==='failed'?'SMS rejected':'Check provider before retrying'}
}
export async function processScheduled(config:Settings,rpc:Rpc,send:typeof fetch=fetch){
  const work=await rpc('sms_work',{p_env:config.environment}) as Work[]
  const totals={accepted:0,failed:0,skipped:0,unknown:0}
  for(const item of work.slice(0,10)){
    if(!['receipt','reminder'].includes(item.kind))throw Error('Invalid scheduled event')
    const result=await deliver(config,rpc,item,null,send)
    totals[result.status]++
    if(result.status==='unknown')break
  }
  return totals
}
