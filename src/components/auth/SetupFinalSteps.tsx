import { useEffect, useLayoutEffect, useState } from 'react'
import type { BuildingSetup, FloorDraft } from '../../types/domain'
import { DwellioBrand } from './MeridianAuth'
import { SetupIcon } from './OnboardingFrame'

export const buildingUnits = (b:BuildingSetup) => b.floors.reduce((sum,f)=>sum+f.unitCount,0)
export const totalUnits = (buildings:BuildingSetup[])=>buildings.reduce((sum,b)=>sum+buildingUnits(b),0)
export const boundedInteger = (value:string,max:number)=>value.trim()!==''&&Number.isInteger(Number(value))&&Number(value)>=1&&Number(value)<=max?Number(value):null
export type UnitIssue = {buildingIndex:number;floorIndex:number;position:number;id:string;kind:'missing'|'duplicate'|'length';message:string;name:string}
export function unitIssues(buildings:BuildingSetup[]):UnitIssue[] {
  return buildings.flatMap((b,buildingIndex)=>b.floors.flatMap((f,floorIndex)=>{
    const seen=new Map<string,number>()
    return f.units.flatMap((u,position):UnitIssue[]=>{
      const name=u.name.trim()
      const base={buildingIndex,floorIndex,position,id:u.id,name}
      const previous=seen.get(name)
      if(!name)return [{...base,kind:'missing' as const,message:'Name required'}]
      if([...name].length>100)return [{...base,kind:'length' as const,message:'Use at most 100 characters'}]
      if(previous!==undefined)return [{...base,kind:'duplicate' as const,message:`Duplicate of ${f.name} #${previous+1}`}]
      seen.set(name,position)
      return []
    })
  }))
}

export function FloorConfigurator({buildings,expanded,onExpand,floorCounts,onFloorCount,regenerate,onFloorPatch,onUnitCount}:{
  buildings:BuildingSetup[];expanded:number|null;onExpand:(value:number|null)=>void;floorCounts:Record<string,string>;onFloorCount:(id:string,value:string)=>void;
  regenerate:(bi:number)=>void;onFloorPatch:(bi:number,fi:number,patch:Partial<FloorDraft>)=>void;onUnitCount:(bi:number,fi:number,count:number)=>void
}) {
  return <div className="setup-building-configs">{buildings.map((b,bi)=>{
    const open=expanded===bi
    const draft=floorCounts[b.id]??String(b.floors.length)
    const valid=boundedInteger(draft,100)
    const pending=valid!==b.floors.length
    return <section className={`setup-config-card ${open?'is-open':''}`} key={b.id} aria-label={`${b.name} configuration`}>
      <header className="setup-config-header">
        <button className="setup-config-toggle" type="button" aria-expanded={open} aria-controls={`setup-floors-${b.id}`} onClick={()=>onExpand(open?null:bi)}>
          <SetupIcon name={open?'down':'chevron'}/><strong>{b.name}</strong>
        </button>
        <span className="setup-config-subtotal">{b.floors.length} floor{b.floors.length===1?'':'s'} · {buildingUnits(b)} units</span>
        {open&&<button className="setup-secondary setup-regenerate" type="button" disabled={valid===null} onClick={()=>regenerate(bi)}><SetupIcon name="refresh"/>Regenerate floors</button>}
      </header>
      {open&&<div className="setup-config-body" id={`setup-floors-${b.id}`}>
        <div className="setup-floor-count-row">
          <label className="setup-field setup-floor-count">Number of floors<input type="number" min={1} max={100} step={1} value={draft} aria-invalid={valid===null} onChange={e=>onFloorCount(b.id,e.target.value)}/></label>
          <small>{pending?(valid===null?'Enter a whole number from 1 to 100.':'Regenerate floors to apply the new count.'):'Ordered top to bottom below'}</small>
        </div>
        <div className="setup-floor-list">{[...b.floors].reverse().map(f=>{
          const fi=b.floors.findIndex(floor=>floor.id===f.id)
          return <div className="setup-floor-row" key={f.id}>
            <label className="setup-field"><span>Floor {fi+1} name</span><input value={f.name} maxLength={100} onChange={e=>onFloorPatch(bi,fi,{name:e.target.value})}/></label>
            <UnitCountInput floor={f} onChange={n=>onUnitCount(bi,fi,n)}/>
          </div>
        })}</div>
      </div>}
    </section>
  })}</div>
}
function UnitCountInput({floor,onChange}:{floor:FloorDraft;onChange:(n:number)=>void}) {
  const [draft,setDraft]=useState(String(floor.unitCount))
  const valid=boundedInteger(draft,500)
  useEffect(()=>{setDraft(String(floor.unitCount))},[floor.unitCount])
  return <label className="setup-field">Units<input aria-label={`Units on ${floor.name}`} type="number" min={1} max={500} step={1} value={draft} aria-invalid={valid===null} onChange={e=>{
    const value=e.target.value;setDraft(value);const n=boundedInteger(value,500)
    if(n!==null&&n!==floor.unitCount&&!floor.units.slice(n).some(u=>u.name.trim()))onChange(n)
  }} onBlur={()=>{
    if(valid===null){setDraft(String(floor.unitCount));return}
    if(valid!==floor.unitCount){
      if(floor.units.slice(valid).some(u=>u.name.trim())&&!window.confirm('Reducing this count will remove the extra named units. Continue?')){setDraft(String(floor.unitCount));return}
      onChange(valid)
    }
  }}/>{valid===null&&<small className="setup-field-error">Use 1–500.</small>}</label>
}

export function FloorStackPreview({buildings,active}:{buildings:BuildingSetup[];active:number|null}) {
  const selected=buildings[active??0]??buildings[0]
  if(!selected)return null
  return <div className="setup-stack-preview">
    <div className="setup-stack-illustration" aria-hidden="true">
      {buildings.slice(0,4).map((b,i)=><div className={`setup-stack-building ${b.id===selected.id?'active':''}`} key={b.id}>
        {Array.from({length:Math.min(b.floors.length,6)},(_,j)=><div className="setup-stack-storey" key={j}><i/><i/></div>)}
      </div>)}
    </div>
    <div className="setup-stack-summary"><strong>{selected.name} ({buildingUnits(selected)} units)</strong>
      {[...selected.floors].reverse().map(f=><div key={f.id}><span>{f.name||'Unnamed floor'}</span><span>{f.unitCount} units</span></div>)}
      {buildings.filter(b=>b.id!==selected.id).map(b=><div key={b.id}><strong>{b.name}</strong><span>{buildingUnits(b)} units</span></div>)}
    </div>
  </div>
}

export function UnitNaming({buildings,propertyName,showErrors,onName,onBack}:{
  buildings:BuildingSetup[];propertyName:string;showErrors:boolean;onName:(bi:number,fi:number,position:number,name:string)=>void;onBack:()=>void
}) {
  const [selected,setSelected]=useState(0)
  const [activeFloor,setActiveFloor]=useState(0)
  const [focusId,setFocusId]=useState<string|null>(null)
  const issues=unitIssues(buildings)
  const issueMap=new Map((showErrors?issues:[]).map(i=>[i.id,i]))
  const total=totalUnits(buildings)
  const named=buildings.reduce((sum,b)=>sum+b.floors.reduce((s,f)=>s+f.units.filter(u=>u.name.trim()).length,0),0)
  const building=buildings[selected]
  const floor=building?.floors[activeFloor]??building?.floors[0]
  useLayoutEffect(()=>{
    if(!focusId)return
    const input=document.getElementById('setup-unit-'+focusId)
    if(input){input.focus();input.scrollIntoView({block:'nearest',inline:'nearest'})}
    setFocusId(null)
  },[focusId,selected,activeFloor])
  if(!building||!floor)return null
  function selectBuilding(i:number){setSelected(i);setActiveFloor(0)}
  function jump(issue:UnitIssue){setSelected(issue.buildingIndex);setActiveFloor(issue.floorIndex);setFocusId(issue.id)}
  function enter(fi:number,pos:number) {
    const next=building.floors[fi].units[pos+1]??building.floors[fi+1]?.units[0]
    if(!next)return
    if(pos+1>=building.floors[fi].units.length)setActiveFloor(fi+1)
    setFocusId(next.id)
  }
  const progress=showErrors&&issues.length?`${total-issues.length} of ${total} valid`:`${named} of ${total} named`
  return <>
    <div className="setup-unit-heading">
      <div><h1>Name your units</h1><p>Press Enter to move left to right across a floor, then one floor up.</p></div>
      <div className="setup-unit-controls">
        <div className="setup-building-switch" role="group" aria-label="Select building">
          {buildings.map((b,i)=><button key={b.id} type="button" aria-pressed={selected===i} onClick={()=>selectBuilding(i)}>{b.name} ({buildingUnits(b)})</button>)}
        </div>
        <span className="setup-total setup-named-desktop" role="status">{progress}</span>
      </div>
    </div>
    {showErrors&&issues.length>0&&<div className="setup-unit-error-banner" role="alert">
      <SetupIcon name="error"/><div><strong>Fix {issues.length} unit name{issues.length===1?'':'s'} before finishing setup.</strong>
      <p>{issues.filter(i=>i.kind==='duplicate').length} duplicate, {issues.filter(i=>i.kind==='missing').length} missing{issues.some(i=>i.kind==='length')?', and overlong names':''}.</p>
      <div className="setup-error-jumps">{issues.slice(0,8).map(i=><button type="button" key={i.id} onClick={()=>jump(i)}>Jump to {i.kind} ({buildings[i.buildingIndex].name} · {buildings[i.buildingIndex].floors[i.floorIndex].name} #{i.position+1})<SetupIcon name="down"/></button>)}{issues.length>8&&<small>Fix these names to reveal the remaining {issues.length-8} issues.</small>}</div>
      </div>
    </div>}
    <div className="setup-mobile-floor-stack" role="group" aria-label="Select floor">
      {[...building.floors].reverse().map(f=>{const fi=building.floors.findIndex(x=>x.id===f.id);return <button type="button" key={f.id} aria-pressed={fi===activeFloor} onClick={()=>setActiveFloor(fi)}><span>{f.name}{fi===activeFloor?' · Editing':''}</span><span>{f.unitCount} units</span></button>})}
    </div>
    <section className="setup-elevation" aria-label={`${building.name} elevation`}>
      <header><strong><SetupIcon name="building"/><span className="setup-elevation-desktop">{propertyName} · {building.name}</span><span className="setup-elevation-mobile">{building.name} · {floor.name}</span></strong><small className="setup-elevation-desktop">Enter moves left → right, then up</small><small className="setup-elevation-mobile">{floor.unitCount} units</small></header>
      {[...building.floors].reverse().map(f=>{
        const fi=building.floors.findIndex(x=>x.id===f.id)
        return <div className={`setup-elevation-row ${fi===activeFloor?'active-floor':''}`} key={f.id}>
          <div className={`setup-elevation-label ${fi===0?'ground':''}`}>{f.name}</div>
          <div className="setup-unit-cells">{f.units.map((u,pos)=>{
            const issue=issueMap.get(u.id)
            return <div className="setup-unit-cell" key={u.id}><label className="setup-unit-mobile-label" htmlFor={'setup-unit-'+u.id}>Unit {pos+1}</label><input id={'setup-unit-'+u.id} value={u.name} placeholder="Unit name" maxLength={100} aria-label={`${f.name} floor unit ${pos+1}`} aria-invalid={!!issue} aria-describedby={issue?'setup-unit-error-'+u.id:undefined} onChange={e=>onName(selected,fi,pos,e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();enter(fi,pos)}}}/>{issue&&<small id={'setup-unit-error-'+u.id}>{issue.message}</small>}</div>
          })}</div>
        </div>
      })}
      <div className="setup-mobile-floor-nav">
        <button className="setup-secondary" type="button" disabled={activeFloor===0} onClick={()=>setActiveFloor(i=>i-1)}><SetupIcon name="down"/>{building.floors[activeFloor-1]?.name??'Lower floor'}</button>
        <button className="setup-secondary" type="button" disabled={activeFloor===building.floors.length-1} onClick={()=>setActiveFloor(i=>i+1)}>{building.floors[activeFloor+1]?.name??'Higher floor'}<SetupIcon name="up"/></button>
      </div>
    </section>
    <div className="setup-unit-footer">
      <button type="button" className="setup-secondary setup-unit-back" onClick={onBack}><SetupIcon name="back"/>Back</button>
      <span className="setup-named-mobile" role="status">{progress}</span>
      <button type="submit" className="setup-primary setup-unit-finish">Finish setup<SetupIcon name="check"/></button>
    </div>
  </>
}

export type SaveState = 'editing'|'saving'|'failed'|'complete'
export function SetupResult({state,orgName,propertyName,address,buildings,error,retained,retry,review,openWorkspace}:{
  state:Exclude<SaveState,'editing'>;orgName:string;propertyName:string;address:string;buildings:BuildingSetup[];error:string;retained:boolean;retry:()=>void;review:()=>void;openWorkspace:()=>void
}) {
  const n=totalUnits(buildings)
  const names=buildings.map(b=>b.name.trim())
  const ready=state==='complete'
  const saving=state==='saving'
  return <main className="meridian-setup setup-result">
    <header className="setup-brand-header"><DwellioBrand/>{ready&&<span className="setup-total"><SetupIcon name="check"/>Setup complete</span>}</header>
    <div className="setup-result-center"><section className="setup-result-card" aria-label={saving?'Saving property setup':ready?'Completed property summary':'Save failed'}>
      {saving?<><span className="setup-result-icon"><span className="meridian-auth-progress" aria-hidden="true"/></span><div><h1>Saving {propertyName}…</h1><p>Creating your organisation, {buildings.length} building{buildings.length===1?'':'s'}, and {n} units.</p></div></>:ready?<div className="setup-result-heading"><div><h1>{propertyName} is ready.</h1><p>Your organisation and {n} vacant units are set up under {orgName}.</p></div><span className="setup-result-icon"><SetupIcon name="building"/></span></div>:
      <div className="setup-unit-error-banner" role="alert"><SetupIcon name="error"/><div><strong>Could not save setup</strong><p>All {n} unit names and your building layout are {retained?'saved in this browser tab':'retained in this open setup'}. Try saving again.</p>{error&&<p>{error}</p>}</div></div>}
      <dl className="setup-result-summary"><div><dt>Organisation</dt><dd>{orgName}</dd></div><div><dt>Property</dt><dd>{propertyName}{ready&&address.trim()?` · ${address.trim()}`:''}</dd></div>
      {ready?<><div><dt>Buildings</dt><dd>{buildings.map(b=>`${b.name.trim()} (${buildingUnits(b)})`).join(' · ')}</dd></div><div><dt>Occupancy</dt><dd>0 of {n} units occupied · No tenants added yet</dd></div></>:<div><dt>{saving?'Units':'Retained'}</dt><dd>{n} units · {names.join(' · ')}</dd></div>}</dl>
      {saving?<button type="button" disabled className="setup-primary" aria-busy="true"><span className="meridian-auth-progress" aria-hidden="true"/>Saving setup…</button>:ready?<button type="button" className="setup-primary setup-open-workspace" onClick={openWorkspace}>Open landlord workspace<SetupIcon name="forward"/></button>:<div className="setup-result-actions"><button type="button" className="setup-primary" onClick={retry}>Retry save</button><button type="button" className="setup-secondary" onClick={review}>Review unit names</button></div>}
    </section></div>
    <footer className="setup-credit">By Meridian Software and Innovations</footer>
  </main>
}
