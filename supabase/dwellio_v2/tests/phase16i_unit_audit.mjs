// Real repository and component rendering, backed exclusively by in-process HTTP fixtures.
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {MemoryRouter} from 'react-router-dom'

process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-public-key'
const cycles=[
  {id:'dec',period_start:'2026-12-01',period_end:'2026-12-31',status:'invoiced'},
  {id:'nov',period_start:'2026-11-01',period_end:'2026-11-30',status:'draft'},
]
const services=[
  {id:'garbage',name:'Garbage',billing_method:'fixed',applicability:'all',is_active:true},
  {id:'water',name:'Water',billing_method:'usage',applicability:'all',is_active:true}
]
const meter={id:'meter',serial_number:'W-A12',service_id:'water',status:'active',installed_at:null,retired_at:null}
function reading(id,cycle,type,date,value){
  return {id,meter_id:meter.id,billing_cycle_id:cycle,reading_type:type,reading_date:date,value,recorded_at:date+'T00:00:00Z',status:'active'}
}
const readings=[
  reading('old',null,'opening','2026-10-01','112'),
  reading('current','dec','periodic','2026-12-23','134'),
  reading('prev','nov','periodic','2026-11-23','126')
]
let mode='billed',fail='',calls=[]
const original=globalThis.fetch
globalThis.fetch=async (input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url??input.toString())
  assert.equal(url.hostname,'fixture.supabase.example')
  assert.equal(init?.method??'GET','GET','Audit must never mutate billing records')
  const table=url.pathname.split('/').pop(),q=url.searchParams
  calls.push({table,query:q})
  let body
  switch(table){
    case 'units':assert.equal(q.get('id'),'eq.unit');body=[{floor_id:'floor'}];break
    case 'floors':assert.equal(q.get('id'),'eq.floor');body=[{building_id:'building'}];break
    case 'buildings':assert.equal(q.get('property_id'),'eq.property');body=[{id:'building'}];break
    case 'billing_cycles':assert.equal(q.get('property_id'),'eq.property');body=mode==='no-cycles'?[]:cycles;break
    case 'billing_services':assert.equal(q.get('property_id'),'eq.property');body=mode==='no-services'?[]:services;break
    case 'meters':assert.equal(q.get('unit_id'),'eq.unit');body=mode==='no-services'?[]:[meter];break
    case 'billing_service_rates':assert.match(q.get('service_id'),/garbage,water/);body=[{service_id:'garbage',rate:200,effective_from:'2026-01-01',effective_to:null},{service_id:'water',rate:75,effective_from:'2026-01-01',effective_to:null}];break
    case 'meter_readings':
      assert.equal(q.get('status'),'eq.active');assert.equal(q.get('meter_id'),'in.(meter)')
      body=['empty','no-cycles'].includes(mode)?[]:mode==='missing'?readings.filter(r=>r.id!=='current'):mode==='zero'?[reading('old',null,'opening','2026-10-01',0),reading('current','dec','periodic','2026-12-23',0)]:readings;break
    case 'bill_drafts':
      assert.equal(q.get('unit_id'),'eq.unit');assert.equal(q.get('status'),'neq.cancelled')
      if(q.has('billing_cycle_id'))assert.match(q.get('billing_cycle_id'),/^eq\.(dec|nov)$/)
      body=['billed','draft'].includes(mode)?[{id:'draft'}]:[];break
    case 'bill_charges':assert.equal(q.get('bill_draft_id'),'in.(draft)');body=[{id:'charge-water',service_id:'water',amount:600},{id:'charge-garbage',service_id:'garbage',amount:200}];break
    case 'invoices':assert.equal(q.get('bill_draft_id'),'in.(draft)');body=mode==='billed'?[{invoice_number:'INV-1'}]:[];break
    case 'bill_charge_details':body=[{bill_charge_id:'charge-water',meter_id:'meter',previous_reading:126,current_reading:134,consumption:8,rate:75}];break
    default:throw Error('Unexpected table '+table)
  }
  return new Response(JSON.stringify(table===fail?{message:'Fixture connection failed'}:body),{status:table===fail?503:200,headers:{'Content-Type':'application/json'}})
}
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
  const {fetchUnitBillingCycles,fetchUnitBillingBreakdown}=await server.ssrLoadModule('/src/features/properties/data/unitBillingRepository.ts')
  const {MeterCard,MeterHistory,FixedService}=await server.ssrLoadModule('/src/features/properties/components/UnitBillingPanel.tsx')
  const render=(Component,props)=>renderToStaticMarkup(React.createElement(MemoryRouter,null,React.createElement(Component,props)))
  const get=(id='dec')=>fetchUnitBillingBreakdown('property','unit',cycles,id)
  assert.deepEqual(await fetchUnitBillingCycles('property','unit'),cycles)
  let data=await get(), water=data.services[1], usage=water.meters[0]
  assert.equal(data.invoiceNumber,'INV-1');assert.equal(data.hasUnitBillingRecords,true)
  assert.equal(usage.amountKind,'billed');assert.equal(usage.previous,126);assert.equal(usage.current,134);assert.equal(usage.consumption,8);assert.equal(usage.amount,600)
  assert.deepEqual(usage.history.map(r=>r.id),['current','prev','old'])
  const billingTo='/billing?property=property&month=2026-12'
  let html=render(MeterCard,{meter:usage,service:water,cycle:cycles[0],billingTo,onHistory:()=>{}})
  assert.match(html,/Billed/);assert.match(html,/KSh 600\.00/);assert.match(html,/8 units/);assert.match(html,/How this is calculated/)
  html=render(FixedService,{service:data.services[0]})
  assert.match(html,/Fixed/);assert.match(html,/KSh 200\.00/);assert.doesNotMatch(html,/Consumption/)
  const hist=(meter,cycle=cycles[0])=>render(MeterHistory,{meter,serviceName:'Water',cycle,unitName:'A12',location:'SKL Plaza → Block A → Second floor',billingTo,onBack:()=>{}})
  html=hist(usage)
  assert.match(html,/Current reading/);assert.match(html,/Previous reading/);assert.match(html,/Opening reading/)
  assert(html.indexOf('December 2026')<html.indexOf('November 2026'))
  assert.match(html,/property=property&amp;month=2026-12/);assert.doesNotMatch(html,/<input/)
  html=hist(usage,cycles[1]);assert.match(html,/Periodic reading/);assert.match(html,/Current reading/)
  mode='draft';assert.equal((await get()).services[1].meters[0].amountKind,'draft')
  mode='estimate';data=await get();usage=data.services[1].meters[0];assert.equal(usage.amountKind,'estimate')
  assert.match(render(MeterCard,{meter:usage,service:data.services[1],cycle:cycles[0],billingTo,onHistory:()=>{}}),/Estimated from readings/)
  const november=(await get('nov')).services[1].meters[0];assert.equal(november.previous,112);assert.equal(november.current,126);assert.equal(november.amount,1050)
  mode='missing';data=await get();usage=data.services[1].meters[0]
  assert.equal(usage.current,null);assert.equal(usage.consumption,null);assert.equal(usage.amount,null);assert.equal(usage.amountKind,'none')
  html=render(MeterCard,{meter:usage,service:data.services[1],cycle:cycles[0],billingTo,onHistory:()=>{}})
  assert.match(html,/Missing reading for December 2026/);assert.doesNotMatch(html,/KSh 0\.00/)
  mode='zero';usage=(await get()).services[1].meters[0];assert.equal(usage.current,0);assert.equal(usage.consumption,0);assert.equal(usage.amount,0)
  mode='empty';data=await get();assert.equal(data.hasUnitBillingRecords,false);assert.match(hist(data.services[1].meters[0]),/No recorded history/)
  mode='no-cycles';assert.deepEqual(await fetchUnitBillingCycles('property','unit'),[])
  data=await fetchUnitBillingBreakdown('property','unit',[],null);assert.equal(data.selectedCycle,null);assert.equal(data.hasUnitBillingRecords,false)
  mode='no-services';assert.equal((await get()).services.length,0)
  mode='billed';fail='meter_readings';await assert.rejects(()=>get(),e=>e.message.includes('Fixture connection failed'));fail='';assert.equal((await get()).services[1].meters[0].amount,600)
  console.log('PASS unit audit: scoped read-only queries, billed/draft/estimated charges, history order and labels, prior month, missing vs zero, empty services/history/cycles, error and retry, and UI rendering')
}finally{await server.close();globalThis.fetch=original}
