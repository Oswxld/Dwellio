// In-process Supabase fixtures only: no external writes or live billing mutations.
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-public-key'
const calls=[]
let fail='',mismatch=false,hasConcurrent=false
const oldFetch=globalThis.fetch
const property='property',water='water',date='2027-01-01'
const units=[{id:'a11',floor_id:'floor-a',name:'A11',position:1,status:'vacant',default_rent_amount:12000},{id:'a12',floor_id:'floor-a',name:'A12',position:2,status:'occupied',default_rent_amount:12000},{id:'c01',floor_id:'floor-c',name:'C01',position:1,status:'vacant',default_rent_amount:18500}]
const serviceRows=[{id:water,name:'Water',billing_method:'usage',applicability:'mandatory',is_active:true},{id:'garbage',name:'Garbage',billing_method:'fixed',applicability:'mandatory',is_active:true}]
const existing=[
  {id:'m-a12',unit_id:'a12',service_id:water,serial_number:'W-A12',status:'active',meter_readings:[{id:'r1',value:126,reading_date:'2026-11-23',recorded_at:'2026-11-23T06:00:00Z'}]},
  {id:'m-deleted',unit_id:'deleted',service_id:water,serial_number:'OLD',status:'active',meter_readings:[]}
]
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url??input.toString())
  assert.equal(url.hostname,'fixture.supabase.example')
  const table=url.pathname.split('/').pop(),q=url.searchParams,method=init?.method??'GET'
  const payload=init?.body?JSON.parse(init.body):null
  calls.push({table,method,q,payload})
  let body,status=200
  if(fail===table&&method!=='GET'){body={message:'Fixture write failed'};status=503}
  else if(method==='GET')switch(table){
    case 'buildings':assert.equal(q.get('property_id'),'eq.property');body=[{id:'ba',name:'Block A',property_id:property,sort_order:0},{id:'bc',name:'Block C',property_id:property,sort_order:1}];break
    case 'floors':body=[{id:'floor-a',building_id:'ba',name:'Second floor',floor_number:2,sort_order:2},{id:'floor-c',building_id:'bc',name:'Ground',floor_number:0,sort_order:0}];break
    case 'units':assert.equal(q.get('status'),'neq.deleted');body=units;break
    case 'billing_services':assert.equal(q.get('property_id'),'eq.property');body=serviceRows;break
    case 'billing_service_rates':
      body=q.has('effective_from')?[]:[{service_id:water,rate:60,effective_from:'2026-01-01',effective_to:'2026-12-31'},{service_id:water,rate:75,effective_from:date,effective_to:null},{service_id:'garbage',rate:200,effective_from:date,effective_to:null}];break
    case 'meters':
      assert.equal(q.get('status'),'eq.active')
      if(q.has('unit_id'))body=hasConcurrent?[{id:'new-a11',unit_id:'a11'}]:[]
      else{assert.equal(q.get('meter_readings.status'),'eq.active');assert.equal(q.get('meter_readings.limit'),'1');assert.match(q.get('meter_readings.order'),/reading_date.desc/);body=existing}
      break
    default:throw Error('Unexpected read '+table)
  }
  else if(method==='POST'&&table==='billing_services'){assert.equal(payload.property_id,property);body={id:'new-service'};status=201}
  else if(method==='PATCH'&&table==='billing_services'){assert.equal(q.get('property_id'),'eq.property');body=null;status=204}
  else if(method==='POST'&&table==='billing_service_rates'){body=null;status=201}
  else if(method==='POST'&&table==='meters'){body=payload.slice(0,mismatch?0:payload.length).map(u=>({id:'new-'+u.unit_id,unit_id:u.unit_id}));status=201}
  else if(method==='POST'&&table==='meter_readings'){body=null;status=201}
  else throw Error('Unexpected write '+method+' '+table)
  return new Response(status===204||body===null?null:JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}})
}
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
  const repo=await server.ssrLoadModule('/src/features/billing/data/billingServicesRepository.ts')
  const {supabase}=await server.ssrLoadModule('/src/lib/supabase.ts')
  supabase.auth.getUser=async()=>({data:{user:{id:'fixture-user'}},error:null})
  const editor=await server.ssrLoadModule('/src/features/billing/data/serviceEditorDraft.ts')
  const {ServiceCard,MeterSetup,ServiceReview}=await server.ssrLoadModule('/src/features/billing/components/BillingServicesPanel.tsx')
  const render=(Component,props)=>renderToStaticMarkup(React.createElement(Component,props))
  let data=await repo.fetchBillingServicesManagerData(property,date)
  let service=data.services.find(s=>s.id==='water')
  assert.equal(service.currentRate,75);assert.equal(service.rateEffectiveFrom,date);assert.equal(service.meterCount,1);assert.equal(service.unitCount,3)
  assert.deepEqual(service.meteredUnitIds,['a12']);assert.equal(service.meters[0].latestReading,126)
  assert.equal(data.units[0].buildingName,'Block A');assert.equal(data.units[0].floorName,'Second floor')
  assert.equal((await repo.fetchBillingServicesManagerData(property,'2026-12-01')).services[0].currentRate,60)
  const draft={name:'Water',billingMethod:'usage',applicability:'mandatory',isActive:true,rate:'75.00',effectiveFrom:date}
  assert.equal(editor.validateService(draft),'')
  for(const rate of ['', '-1','NaN','12.345','10000000000'])assert.notEqual(editor.validateService({...draft,rate}),'')
  assert.notEqual(editor.validateService({...draft,effectiveFrom:'2027-02-31'}),'')
  const values=editor.initialOpenings(data.units,service)
  assert.deepEqual(values,{a11:'0',c01:'0'})
  values.c01='42';values.a12='99999'
  assert.deepEqual(editor.openingPayload(draft,data.units,service,values),[{unitId:'a11',value:0},{unitId:'c01',value:42}])
  assert.deepEqual(editor.openingPayload({...draft,billingMethod:'fixed'},data.units,service,values),[])
  assert.notEqual(editor.validateOpenings(data.units,service,{...values,c01:''}),'')
  assert.equal(editor.validateOpenings(data.units,service,{...values,c01:'0.123'}),'')
  let html=render(ServiceCard,{service,onDetail:()=>{},onEdit:()=>{}})
  assert.match(html,/KSh 75\.00/);assert.match(html,/01 Jan 2027/);assert.match(html,/1 of 3 meters configured/);assert.match(html,/2 missing/)
  html=render(MeterSetup,{units:data.units,service,openingReadings:values,search:'',onSearch:()=>{},onReading:()=>{},onReset:()=>{}})
  assert.match(html,/A11 opening reading/);assert.match(html,/C01 opening reading/);assert.doesNotMatch(html,/A12 opening reading/);assert.match(html,/126/);assert.match(html,/History preserved/)
  html=render(MeterSetup,{units:data.units,service,openingReadings:values,search:'Block C',onSearch:()=>{},onReading:()=>{},onReset:()=>{}})
  assert.match(html,/C01 opening reading/);assert.doesNotMatch(html,/A11 opening reading/)
  html=render(ServiceReview,{form:draft,propertyName:'SKL Plaza',units:data.units,service,openingReadings:values})
  assert.match(html,/2 meters to create/);assert.match(html,/C01 → 42/);assert.doesNotMatch(html,/99999/)
  const input={propertyId:property,name:'Water',billingMethod:'usage',applicability:'mandatory',isActive:true,rate:75,effectiveFrom:date,openingReadings:editor.openingPayload(draft,data.units,service,values)}
  calls.length=0
  let result=await repo.updateBillingServiceConfiguration({...input,serviceId:water})
  assert.deepEqual(result,{serviceId:water,metersCreated:2,nonZeroOpenings:1})
  let inserts=calls.find(c=>c.table==='meter_readings'&&c.method==='POST').payload
  assert.deepEqual(inserts.map(r=>[r.meter_id,r.value,r.reading_date]),[['new-a11',0,date],['new-c01',42,date]])
  assert(!calls.some(c=>c.table==='meter_readings'&&c.method!=='POST'))
  // A concurrently configured meter is not recreated and its readings stay untouched.
  calls.length=0;hasConcurrent=true
  result=await repo.updateBillingServiceConfiguration({...input,serviceId:water})
  assert.equal(result.metersCreated,1)
  inserts=calls.find(c=>c.table==='meter_readings'&&c.method==='POST').payload
  assert.deepEqual(inserts.map(r=>r.meter_id),['new-c01'])
  calls.length=0;hasConcurrent=false
  result=await repo.createBillingServiceConfiguration({...input,billingMethod:'fixed',openingReadings:[]})
  assert.equal(result.metersCreated,0);assert(!calls.some(c=>c.table==='meters'||c.table==='meter_readings'))
  calls.length=0;mismatch=true
  await assert.rejects(()=>repo.updateBillingServiceConfiguration({...input,serviceId:water}),/Could not confirm/)
  assert(!calls.some(c=>c.table==='meter_readings'))
  mismatch=false;fail='meter_readings';calls.length=0
  await assert.rejects(()=>repo.updateBillingServiceConfiguration({...input,serviceId:water}),e=>e.message==='Fixture write failed')
  assert.equal(calls.filter(c=>c.table==='meter_readings'&&c.method==='POST').length,1)
  console.log('PASS Stitch 09: scoped rate dates and meter inventory, real latest reading, validation, fixed/usage paths, search/review rendering, existing meter preservation, exact new-meter inserts and no replay on failed writes')
}finally{await server.close();globalThis.fetch=oldFetch}
