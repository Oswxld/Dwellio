import { useEffect, useState } from 'react'
import { fetchPropertyStructure } from '../../properties/data/propertyStructureRepository'
import type { UnitOption } from '../../../lib/tenantLeases'
import { availableAlternative, unitStatusDisplay } from '../data/tenantOnboardingFinal'
import { Icon, money } from './tenantUi'

export type UnitConflict = {id:string;name:string;location:string;status?:string}
export function UnitStatusPill({label,icon,tone}:{label:string;icon:string;tone:string}){
  return <span className={`to-status to-status-${tone}`}><Icon name={icon}/>{label}</span>
}
export function UnitCards({propertyId,propertyName,buildingName,floorId,floorName,items,selectedId,conflict,onSelect,onAlternative,onRefresh}:{
  propertyId:string;propertyName:string;buildingName:string;floorId:string;floorName:string;items:UnitOption[];selectedId:string;
  conflict:UnitConflict|null;onSelect:(unit:UnitOption)=>void;onAlternative:(buildingId:string,floorId:string)=>void;onRefresh:()=>void
}){
  const visible=items.map(u=>conflict?.id===u.id && u.status==='vacant'?{...u,status:conflict.status&&conflict.status!=='vacant'?conflict.status:'unavailable'}:u)
  const vacancies=visible.filter(u=>u.status==='vacant').length
  const [alternative,setAlternative]=useState<ReturnType<typeof availableAlternative>>(null)
  useEffect(()=>{
    setAlternative(null)
    if(!propertyId||!floorId||vacancies>0)return
    let active=true
    fetchPropertyStructure(propertyId).then(s=>{if(active)setAlternative(availableAlternative(s,floorId,conflict?.id))}).catch(()=>{/* another floor remains selectable */})
    return()=>{active=false}
  },[propertyId,floorId,vacancies,conflict?.id])
  return <fieldset className="to-unit-group">
    <legend className="to-unit-title">Units on {floorName||'this floor'} <span>{propertyName} → {buildingName}</span></legend>
    <div className="to-unit-count"><strong>{vacancies} vacant of {visible.length}</strong><button className="to-link" type="button" onClick={onRefresh}><Icon name="refresh"/> Refresh</button></div>
    {conflict&&<div role="alert" className="to-error"><Icon name="error"/><div><strong>Unit {conflict.name} {conflict.status==='reserved'?'was just reserved':'is no longer available'}</strong><p>Select another vacant unit to continue. Your entries are preserved.</p></div></div>}
    {!vacancies&&<div className="to-warning" role="status"><Icon name="info"/><div><strong>No vacant units on {floorName} ({buildingName})</strong><p>{visible.length? `All ${visible.length} units on this floor are currently unavailable for a new tenancy.`:'No units have been added to this floor.'} Select another floor or add a vacant unit in Properties.</p>
      {alternative&&<button type="button" className="to-secondary to-alt" onClick={()=>onAlternative(alternative.buildingId,alternative.floorId)}>Switch to {alternative.buildingName} · {alternative.floorName} ({alternative.count} vacant)</button>}
    </div></div>}
    <div className="to-unit-list">{[...visible].sort((a,b)=>Number(b.status==='vacant')-Number(a.status==='vacant')).map(u=>{
      const selected=u.id===selectedId&&u.status==='vacant', display=unitStatusDisplay(u.status)
      return <label key={u.id} className={`to-unit-row to-unit-${display.tone}${selected?' selected':''}`}>
        <input type="radio" name="tenant-unit" value={u.id} checked={selected} disabled={u.status!=='vacant'} onChange={()=>onSelect(u)} />
        <div className="to-unit-info"><div className="to-unit-line"><strong>Unit {u.name}</strong><UnitStatusPill label={selected?'Vacant · Selected':display.label} icon={selected?'check_circle':display.icon} tone={selected?'selected':display.tone}/></div>
          <p>{u.status==='vacant'?(u.default_rent_amount===null?'Default rent not set':`Default rent ${money(Number(u.default_rent_amount))} / month`):display.description}</p></div>
      </label>
    })}</div>
  </fieldset>
}
