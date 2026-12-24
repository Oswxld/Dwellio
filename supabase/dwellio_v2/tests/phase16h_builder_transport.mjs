// Exercises the actual Supabase client and repository with an in-process fetch mock.
import assert from 'node:assert/strict'
import {createServer} from 'vite'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-public-key'
const calls=[]
let response={status:200,body:{property_id:'p',building_id:'b',floor_id:'f',units_created:1}}
const original=globalThis.fetch
globalThis.fetch=async (input,init)=>{
  const url=typeof input==='string'?input:input.url??input.toString()
  assert.match(url,/^https:\/\/fixture\.supabase\.example\/rest\/v1\/rpc\/dashboard_add_/)
  calls.push({url,body:JSON.parse(init.body)})
  return new Response(JSON.stringify(response.body),{status:response.status,headers:{'Content-Type':'application/json'}})
}
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
  const repo=await server.ssrLoadModule('/src/features/properties/data/propertyQuickAddRepository.ts')
  const units=[{name:' C01 ',defaultRent:18500}]
  assert.equal((await repo.createBuildingFloorUnits({propertyId:'p',buildingName:'C',floorName:'Ground',floorNumber:0,units})).units_created,1)
  assert.equal((await repo.createFloorUnits({propertyId:'p',buildingId:'b',floorName:'Ground',floorNumber:0,units})).floor_id,'f')
  const add=()=>repo.createUnits({propertyId:'p',buildingId:'b',floorId:'f',units})
  assert.equal((await add()).floor_id,'f')
  assert(calls[0].url.endsWith('dashboard_add_building_with_floor_units'))
  assert(calls[1].url.endsWith('dashboard_add_floor_with_units'))
  assert(calls[2].url.endsWith('dashboard_add_units'))
  assert.deepEqual(calls[2].body,{p_property_id:'p',p_building_id:'b',p_floor_id:'f',p_units:[{name:'C01',default_rent_amount:18500}]})
  response={status:400,body:{code:'P0001',message:'Rejected'}}
  await assert.rejects(add,e=>e instanceof repo.PropertyCreationError&&e.confirmedRejected===true)
  response={status:504,body:{message:'Timeout'}}
  await assert.rejects(add,e=>e instanceof repo.PropertyCreationError&&e.confirmedRejected===false)
  response={status:200,body:{property_id:'p',building_id:'b',floor_id:'f',units_created:2}}
  await assert.rejects(add,e=>e instanceof repo.PropertyCreationError&&e.confirmedRejected===false)
  response={status:200,body:{property_id:'p',building_id:'b',floor_id:'wrong',units_created:1}}
  await assert.rejects(add,e=>e instanceof repo.PropertyCreationError&&e.confirmedRejected===false)
  assert.equal(calls.length,7,'No automatic replays of creation RPC calls')
  console.log('PASS builder transport: all three atomic RPC payloads, rejection classification, timeout without replay, invalid count and destination confirmation')
}finally{await server.close();globalThis.fetch=original}
