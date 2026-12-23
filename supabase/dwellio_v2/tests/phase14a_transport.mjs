import assert from 'node:assert/strict'
import {deliver,settings,processScheduled} from '../../functions/_shared/tenant_sms.ts'
const cfg={AFRICASTALKING_USERNAME:'fixture',AFRICASTALKING_API_KEY:'fixture',AFRICASTALKING_SENDER_ID:'DWELLIO'}
assert.equal(settings(k=>cfg[k]),null)
cfg.DWELLIO_SMS_LIVE_ENABLED='true'
assert.equal(settings(k=>cfg[k]).environment,'production')
cfg.AFRICASTALKING_USERNAME='sandbox'
const config=settings(k=>cfg[k])
const work={source_id:'invoice',kind:'invoice'}
const payload={claimed:true,delivery:'delivery',phone:'+254711111111',message:'Dwellio: Invoice total KSh 100.'}
const sent=[],writes=[]
const rpc=async(name,args)=>{
 if(name==='sms_claim')return payload
 if(name==='sms_work')return [{kind:'receipt',source_id:'p'},{kind:'reminder',source_id:'i'}]
 assert.equal(name,'sms_finish');writes.push(args)
}
const sender=async(url,init)=>{
 sent.push({url,init})
 return Response.json({SMSMessageData:{Recipients:[{status:'Success',statusCode:101,messageId:'m1',cost:'KES 0.60',number:payload.phone}]}})
}
const submit=(send,db=rpc)=>deliver(config,db,work,'actor',send)
assert.equal((await submit(sender)).status,'accepted')
assert.equal(sent[0].url,'https://api.sandbox.africastalking.com/version1/messaging')
assert.equal(new URLSearchParams(sent[0].init.body).get('to'),payload.phone)
assert.equal(writes[0].p_cost,'KES 0.60')
assert.equal((await submit(sender,async()=>({claimed:false,reason:'Budget reached'}))).status,'skipped')
for(const message of ['X'.repeat(161),'Unicode 🔔']){
 assert.equal((await submit(sender,async()=>({...payload,message}))).status,'unknown')
}
assert.equal(sent.length,1)
assert.equal((await submit(async()=>Response.json({SMSMessageData:{Recipients:[{status:'Rejected',statusCode:403}]}}))).status,'failed')
assert.equal((await submit(async()=>Response.json({},{status:503}))).status,'unknown')
assert.equal((await submit(sender,async name=>{if(name==='sms_claim')return payload;throw Error('Write lost')})).status,'unknown')
let calls=0
const timeout=async()=>{calls++;throw Error('Timeout')}
assert.deepEqual(await processScheduled(config,rpc,timeout),{accepted:0,failed:0,unknown:1,skipped:0})
assert.equal(calls,1)
assert.deepEqual(await processScheduled(config,rpc,sender),{accepted:2,failed:0,unknown:0,skipped:0})
console.log('PASS SMS transport flags, number, costs, single-segment limits, skipped sends, rejection, uncertain results and scheduled events')
