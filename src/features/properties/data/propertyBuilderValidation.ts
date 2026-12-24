import type { PropertyStructure } from './propertyStructureRepository'
import type { QuickAddKind } from './propertyQuickAddRepository'

export type Draft={key:number;name:string;rent:string}
export type RowError={name?:string;rent?:string}
export const normalize=(s:string)=>s.trim().toLowerCase()
export function parseRent(raw:string):number|null{
  const v=raw.trim()
  if(!v)return null
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(v))return NaN
  const amount=Number(v.replaceAll(',',''))
  return amount<=9999999999.99?amount:NaN
}
export function validateBuilderLocation(inventory:PropertyStructure,input:{kind:QuickAddKind;buildingName:string;buildingId:string;floorName:string;floorNumber:string;floorId:string}){
  const {kind,buildingName,buildingId,floorName,floorNumber,floorId}=input
  const issues:Record<string,string>={}
  if(kind==='building'){
    if(!buildingName.trim()||buildingName.trim().length>100)issues.buildingName='Enter a building name (up to 100 characters).'
    else if(inventory.buildings.some(b=>normalize(b.name)===normalize(buildingName)))issues.buildingName='A building with this name already exists.'
  }else if(!inventory.buildings.some(b=>b.id===buildingId))issues.buildingId='Select an existing building.'
  if(kind==='units'){
    if(!inventory.floors.some(f=>f.id===floorId&&f.building_id===buildingId))issues.floorId='Select an existing floor.'
  }else{
    if(!floorName.trim()||floorName.trim().length>100)issues.floorName='Enter a floor name (up to 100 characters).'
    if(!/^-?\d+$/.test(floorNumber.trim())||!Number.isInteger(Number(floorNumber))||Number(floorNumber)<-2147483648||Number(floorNumber)>2147483647)issues.floorNumber='Enter a whole number (0 for ground floor).'
    else if(kind==='floor'&&inventory.floors.some(f=>f.building_id===buildingId&&f.floor_number===Number(floorNumber)))issues.floorNumber='A floor with this number already exists in this building.'
  }
  return issues
}
export function validateBuilderUnits(inventory:PropertyStructure,kind:QuickAddKind,floorId:string,drafts:Draft[]){
  const issues:Record<number,RowError>={}
  const used=kind==='units'?new Set(inventory.units.filter(u=>u.floor_id===floorId).map(u=>normalize(u.name))):new Set<string>()
  const floor=inventory.floors.find(f=>f.id===floorId)
  const duplicateCounts=new Map<string,number>()
  for(const d of drafts)duplicateCounts.set(normalize(d.name),(duplicateCounts.get(normalize(d.name))??0)+1)
  const values=drafts.map(d=>{
    const name=d.name.trim(),rent=parseRent(d.rent),row:RowError={}
    if(!name||name.length>100)row.name='Enter a unit name (up to 100 characters).'
    else if(used.has(normalize(name)))row.name=name+' already exists on '+(floor?.name??'this floor')+'.'
    else if((duplicateCounts.get(normalize(name))??0)>1)row.name='This name is listed more than once.'
    if(rent!==null&&!Number.isFinite(rent))row.rent='Enter KSh 0 or more, up to two decimal places.'
    if(Object.keys(row).length)issues[d.key]=row
    return {name,defaultRent:rent}
  })
  return {issues,values}
}
