import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../../../components/WorkspaceIcon'
import { useWorkspaceAccess } from '../../../lib/WorkspaceAccess'
import { getDashboardInventory } from '../../../lib/dashboard'
import type { DashboardInventory } from '../../../types/dashboard'
import { fetchOrganizationProperties, fetchOrganizationProperty, type OrganizationProperty } from '../data/propertiesRepository'
import { fetchPropertyStructure, type PropertyStructure } from '../data/propertyStructureRepository'
import { createBuildingFloorUnits, createFloorUnits, createUnits, PropertyCreationError, type CreationResult, type QuickAddKind, type NewUnit } from '../data/propertyQuickAddRepository'
import { PropertyMiniature, PropertyLoading, SearchField, UnitStatus, propertyLocation } from './propertyUi'
import '../properties-stitch.css'
import '../property-builder.css'
import { normalize, parseRent, validateBuilderLocation, validateBuilderUnits, type Draft, type RowError } from '../data/propertyBuilderValidation'

type Step='path'|'details'|'location'|'units'|'review'
type Context={property:OrganizationProperty;structure:PropertyStructure;buildingId?:string;floorId?:string}
type Props={kind:QuickAddKind;organizationId:string;context?:Context;onClose:()=>void;onCreated:(result:CreationResult)=>void|Promise<void>}
const paths=[
  {kind:'building',name:'Add building + floor + units',description:'New block, first floor, and units',icon:'domain_add'},
  {kind:'floor',name:'Add floor + units',description:'Select a building, name its new floor, and add units',icon:'layers'},
  {kind:'units',name:'Add units',description:'Select an existing building and floor',icon:'door_open'},
] as const
const money=(v:number|null)=>v===null?'Not set':'KSh '+v.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})
let nextKey=1
const newDraft=():Draft=>({key:nextKey++,name:'',rent:''})
const emptyStructure:PropertyStructure={buildings:[],floors:[],units:[]}

export default function DashboardQuickAddFlow({kind:initialKind,organizationId,context,onClose,onCreated}:Props){
  const navigate=useNavigate()
  const {canCreate}=useWorkspaceAccess()
  const [kind,setKind]=useState(initialKind)
  const [step,setStep]=useState<Step>(context?(initialKind==='units'?(context.floorId?'units':'location'):'details'):'path')
  const [properties,setProperties]=useState<OrganizationProperty[]>(context?[context.property]:[])
  const [counts,setCounts]=useState<Record<string,DashboardInventory|null>>({})
  const [propertyId,setPropertyId]=useState(context?.property.id??'')
  const [structure,setStructure]=useState(context?.structure??emptyStructure)
  const [buildingId,setBuildingId]=useState(context?.buildingId??context?.structure.buildings[0]?.id??'')
  const [floorId,setFloorId]=useState(context?.floorId??'')
  const [buildingName,setBuildingName]=useState('')
  const [floorName,setFloorName]=useState('')
  const [floorNumber,setFloorNumber]=useState('')
  const [drafts,setDrafts]=useState<Draft[]>([newDraft()])
  const [rowErrors,setRowErrors]=useState<Record<number,RowError>>({})
  const [detailsError,setDetailsError]=useState<Record<string,string>>({})
  const [search,setSearch]=useState('')
  const [loading,setLoading]=useState(!context)
  const [loadError,setLoadError]=useState(false)
  const [revision,setRevision]=useState(0)
  const [busy,setBusy]=useState(false)
  const submitLock=useRef(false)
  const [error,setError]=useState('')
  const [uncertain,setUncertain]=useState(false)
  const [created,setCreated]=useState<CreationResult|null>(null)
  const [createdDrafts,setCreatedDrafts]=useState<NewUnit[]>([])
  const [createdIds,setCreatedIds]=useState<Record<string,string>>({})
  const [refreshError,setRefreshError]=useState(false)
  const [refreshing,setRefreshing]=useState(false)
  const scrollRef=useRef<HTMLDivElement>(null)
  const dialogRef=useRef<HTMLElement>(null)
  const property=properties.find(p=>p.id===propertyId)
  const building=structure.buildings.find(b=>b.id===buildingId)
  const floor=structure.floors.find(f=>f.id===floorId&&f.building_id===buildingId)
  const title=created?created.units_created+' '+(created.units_created===1?'unit created':'units created'):step==='path'?'Add to property structure':step==='details'?(kind==='building'?'Building & first floor details':'Select building & name new floor'):step==='location'?'Select building & floor':step==='units'?(context?.floorId&&drafts.length===1?'New unit':'Add units'):'Review & create'
  const sequence:Step[]=context?(kind==='units'?['location','units','review']:['details','units','review']):['path',kind==='units'?'location':'details','units','review']
  const stepNumber=sequence.indexOf(step)+1
  const pathLabel=paths.find(p=>p.kind===kind)!.name
  const location=[property?.name,kind==='building'?buildingName.trim():building?.name,kind==='units'?floor?.name:floorName.trim()].filter(Boolean).join(' → ')
  const filtered=properties.filter(p=>[p.name,p.address,p.city,p.county].some(v=>normalize(v??'').includes(normalize(search))))
  useEffect(()=>{
    if(context)return
    let alive=true
    setLoading(true);setLoadError(false);setCounts({})
    void fetchOrganizationProperties(organizationId).then(async rows=>{
      if(!alive)return
      const active=rows.filter(p=>p.status==='active')
      setProperties(active);setLoading(false)
      for(let i=0;i<active.length&&alive;i+=4)await Promise.all(active.slice(i,i+4).map(async p=>{
        let result:DashboardInventory|null=null
        try{result=await getDashboardInventory(p.id)}catch{}
        if(alive)setCounts(old=>({...old,[p.id]:result}))
      }))
    }).catch(()=>{if(alive){setLoadError(true);setLoading(false)}})
    return()=>{alive=false}
  },[context?.property.id,organizationId,revision])
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null
    const overflow=document.body.style.overflow
    document.body.style.overflow='hidden'
    dialogRef.current?.focus()
    return()=>{document.body.style.overflow=overflow;previous?.focus()}
  },[])
  useEffect(()=>{scrollRef.current?.scrollTo({top:0})},[step,created])
  useEffect(()=>{
    const handler=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!busy){e.preventDefault();onClose()}
      if(e.key==='Tab'&&dialogRef.current){
        const controls=Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')).filter(el=>el.getClientRects().length>0)
        if(!controls.length)return
        const first=controls[0],last=controls[controls.length-1]
        if(e.shiftKey&&(document.activeElement===first||document.activeElement===dialogRef.current)){e.preventDefault();last.focus()}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
      }
    }
    document.addEventListener('keydown',handler)
    return()=>document.removeEventListener('keydown',handler)
  },[busy,onClose])
  function chooseKind(next:QuickAddKind){
    if(next===kind)return
    setKind(next);setDetailsError({});setRowErrors({});setError('')
    if(step!=='path')setStep(next==='units'?'location':'details')
  }
  function changeBuilding(id:string){setBuildingId(id);setFloorId(structure.floors.find(f=>f.building_id===id)?.id??'');setDetailsError({})}
  async function selectProperty(){
    if(!propertyId||loading||!property)return
    setLoading(true);setError('')
    try{
      const latest=await fetchPropertyStructure(propertyId)
      setStructure(latest);const b=latest.buildings[0];setBuildingId(b?.id??'');setFloorId(latest.floors.find(f=>f.building_id===b?.id)?.id??'')
      setStep(kind==='units'?'location':'details')
    }catch{setError('Could not load this property’s structure. Try again.')}
    finally{setLoading(false)}
  }
  function validateLocation(inventory:PropertyStructure){
    return validateBuilderLocation(inventory,{kind,buildingName,buildingId,floorName,floorNumber,floorId})
  }
  function validateUnits(inventory:PropertyStructure){
    return validateBuilderUnits(inventory,kind,floorId,drafts)
  }
  function updateDraft(key:number,field:'name'|'rent',value:string){
    setDrafts(prev=>prev.map(d=>d.key===key?{...d,[field]:value}:d))
    setRowErrors(prev=>({...prev,[key]:{...prev[key],[field]:undefined}}))
  }
  function back(){
    setError('');setDetailsError({});setRowErrors({})
    const index=sequence.indexOf(step)
    if(index<=0)onClose();else setStep(sequence[index-1])
  }
  async function loadCreated(result:CreationResult,values:NewUnit[]){
    setRefreshing(true);setRefreshError(false)
    try{
      const latest=await fetchPropertyStructure(result.property_id)
      setStructure(latest)
      const ids:Record<string,string>={}
      for(const v of values){
        const unit=latest.units.find(u=>u.floor_id===result.floor_id&&u.name===v.name)
        if(unit)ids[v.name]=unit.id
      }
      setCreatedIds(ids)
      if(Object.keys(ids).length!==values.length)setRefreshError(true)
    }catch{setRefreshError(true)}
    finally{setRefreshing(false)}
  }
  async function submit(e:FormEvent){
    e.preventDefault()
    if(busy||loading||uncertain||created||!canCreate||submitLock.current)return
    setError('')
    if(step==='path'){await selectProperty();return}
    if(step==='details'||step==='location'){
      const issues=validateLocation(structure);setDetailsError(issues)
      if(!Object.keys(issues).length)setStep('units')
      return
    }
    if(step==='units'){
      const {issues}=validateUnits(structure);setRowErrors(issues)
      if(!Object.keys(issues).length)setStep('review')
      return
    }
    submitLock.current=true;setBusy(true)
    let mutationStarted=false
    try{
      // Fresh scope and duplicate checks before a single atomic mutation.
      const active=await fetchOrganizationProperty(organizationId,propertyId)
      if(!active||active.status!=='active')throw new Error('This property is no longer active. No changes were submitted.')
      const latest=await fetchPropertyStructure(propertyId)
      setStructure(latest)
      const locationIssues=validateLocation(latest)
      if(Object.keys(locationIssues).length){setDetailsError(locationIssues);setStep(kind==='units'?'location':'details');return}
      const {issues,values}=validateUnits(latest)
      if(Object.keys(issues).length){setRowErrors(issues);setStep('units');return}
      mutationStarted=true
      const result=kind==='building'?await createBuildingFloorUnits({propertyId,buildingName:buildingName.trim(),floorName:floorName.trim(),floorNumber:Number(floorNumber),units:values}):kind==='floor'?await createFloorUnits({propertyId,buildingId,floorName:floorName.trim(),floorNumber:Number(floorNumber),units:values}):await createUnits({propertyId,buildingId,floorId,units:values})
      setCreated(result);setCreatedDrafts(values);setCreatedIds({})
      // A refresh failure cannot turn a confirmed creation into a retryable write.
      void loadCreated(result,values)
      try{await onCreated(result)}catch{setRefreshError(true)}
    }catch(e){
      if(mutationStarted&&!(e instanceof PropertyCreationError&&e.confirmedRejected)){
        setUncertain(true);setError('We could not confirm whether your changes were saved. Your entries are preserved. Check the property inventory before attempting another creation.')
      }else setError(e instanceof Error?e.message:'Could not save changes. Your entries are preserved.')
    }finally{submitLock.current=false;setBusy(false)}
  }
  function viewProperty(unitId?:string){
    onClose()
    navigate('/properties/'+propertyId+(unitId?'?unit='+encodeURIComponent(unitId):''))
  }
  function addMore(){
    if(!created||refreshing||refreshError||!canCreate)return
    setKind('units');setBuildingId(created.building_id);setFloorId(created.floor_id);setDrafts([newDraft()]);setRowErrors({});setDetailsError({});setCreated(null);setError('');setStep('units')
  }
  const errorCount=Object.values(rowErrors).reduce((n,row)=>n+Number(!!row.name)+Number(!!row.rent),0)
  const reviewUnits=created?createdDrafts:drafts.map(d=>({name:d.name.trim(),defaultRent:parseRent(d.rent)}))
  const displayBuilding=created?structure.buildings.find(b=>b.id===created.building_id)?.name??(kind==='building'?buildingName:building?.name):kind==='building'?buildingName:building?.name
  const displayFloor=created?structure.floors.find(f=>f.id===created.floor_id)?.name??(kind==='units'?floor?.name:floorName):kind==='units'?floor?.name:floorName
  const displayFloorNumber=kind==='units'?floor?.floor_number:Number(floorNumber)
  const fieldError=(key:string)=>detailsError[key]&&<p className="pb-field-error" role="alert"><Icon name="warning"/>{detailsError[key]}</p>
  const buildingSelect=<label>Existing building<select aria-label="Existing building" value={buildingId} onChange={e=>changeBuilding(e.target.value)} aria-invalid={!!detailsError.buildingId}>
    <option value="">Choose a building</option>{structure.buildings.map(b=>{const fs=structure.floors.filter(f=>f.building_id===b.id);return <option key={b.id} value={b.id}>{b.name} ({fs.length} floors · {structure.units.filter(u=>fs.some(f=>f.id===u.floor_id)).length} units)</option>})}</select>{fieldError('buildingId')}</label>
  return <div className="pb-backdrop"><section className="pb-sheet" role="dialog" aria-modal="true" aria-label={created?'Creation complete':pathLabel} tabIndex={-1} ref={dialogRef}>
    <header className="pb-header">
      <div className="pb-topline"><span>{created?'Property builder':pathLabel+' · Step '+stepNumber+' of '+sequence.length}</span><button type="button" className="ps-icon-button pb-close" aria-label="Close" onClick={onClose} disabled={busy}><Icon name="close"/></button></div>
      <h2>{title}</h2>{location&&<p className="pb-location">{location}</p>}
      {!created&&<div className="pb-progress" role="progressbar" aria-valuenow={stepNumber} aria-valuemin={1} aria-valuemax={sequence.length} aria-label="Builder progress">{sequence.map((s,i)=><span key={s} className={i<stepNumber?'current':''}/>)}</div>}
    </header>
    <form className="pb-form" noValidate onSubmit={e=>void submit(e)}>
      <div className="pb-body" ref={scrollRef}>
        {error&&<div className="pb-alert" role="alert"><Icon name="warning"/><div><strong>{uncertain?'Save result unknown':'Could not continue'}</strong><p>{error}</p></div></div>}
        {step==='path'&&!created&&<>
          <div className="pb-path-grid" role="group" aria-label="What to add">{paths.map(p=><button key={p.kind} type="button" aria-pressed={kind===p.kind} className={'pb-choice '+(p.kind===kind?'chosen':'')} onClick={()=>chooseKind(p.kind)}><span className="pb-choice-icon"><Icon name={p.icon}/></span><strong>{p.name}</strong><small>{p.description}</small>{kind===p.kind&&<Icon className="pb-check" name="check_circle"/>}</button>)}</div>
          <div><h3>Select property</h3><p>Choose which active property will receive the new structure.</p></div>
          <SearchField label="Search properties" value={search} onChange={setSearch} placeholder="Search properties"/>
          {loadError?<div className="pb-alert" role="alert">Could not load properties.<button className="ps-button ps-secondary" type="button" onClick={()=>setRevision(r=>r+1)}>Retry</button></div>:loading?<PropertyLoading label="Loading properties…"/>:!filtered.length?<div className="pb-note">{properties.length?'No properties match your search.':'No active properties. Add a property before creating its structure.'}</div>:<div className="pb-property-list" role="group" aria-label="Select property">{filtered.map(p=><button type="button" key={p.id} aria-pressed={propertyId===p.id} className={'pb-property '+(propertyId===p.id?'chosen':'')} onClick={()=>{setPropertyId(p.id);setError('')}}><PropertyMiniature/><span><strong>{p.name}</strong><small>{propertyLocation(p)}{counts[p.id]?' · '+counts[p.id]!.buildings+' buildings · '+counts[p.id]!.units+' units':''}</small></span><Icon name={propertyId===p.id?'check_circle':'chevron_right'}/></button>)}</div>}
        </>}
        {step==='details'&&!created&&<>
          {kind==='building'?<label>New building name<input autoComplete="off" maxLength={100} placeholder="e.g. Block C" value={buildingName} onChange={e=>setBuildingName(e.target.value)} aria-invalid={!!detailsError.buildingName}/>{fieldError('buildingName')}</label>:buildingSelect}
          <label>{kind==='building'?'First floor name':'New floor name'}<input maxLength={100} placeholder="e.g. Ground" value={floorName} onChange={e=>setFloorName(e.target.value)} aria-invalid={!!detailsError.floorName}/>{fieldError('floorName')}</label>
          <label>Floor number<input type="number" step="1" placeholder="0" value={floorNumber} onChange={e=>setFloorNumber(e.target.value)} aria-invalid={!!detailsError.floorNumber}/><small>Whole number (0 for ground)</small>{fieldError('floorNumber')}</label>
          {kind==='floor'&&<div className="pb-note">Building not listed? <button type="button" className="pb-link" onClick={()=>chooseKind('building')}>Switch to Add building + floor + units</button>.</div>}
        </>}
        {step==='location'&&!created&&<>{buildingSelect}<label>Floor<select aria-label="Floor" value={floorId} onChange={e=>setFloorId(e.target.value)} aria-invalid={!!detailsError.floorId}><option value="">Choose a floor</option>{structure.floors.filter(f=>f.building_id===buildingId).map(f=><option key={f.id} value={f.id}>{f.name} ({structure.units.filter(u=>u.floor_id===f.id).length} units)</option>)}</select>{fieldError('floorId')}</label>
          <div className="pb-note">{!structure.buildings.length?'No buildings yet. ':!floor?'Select a floor or create a new one. ':''}<button type="button" className="pb-link" onClick={()=>chooseKind(structure.buildings.length?'floor':'building')}>Switch to {structure.buildings.length?'Add floor + units':'Add building + floor + units'}</button></div></>}
        {step==='units'&&!created&&<>
          <div className="pb-status-note"><span>Starting status</span><UnitStatus status="vacant"/></div>
          <div className="pb-rows">{drafts.map((d,i)=>{
            const err=rowErrors[d.key];return <div key={d.key} className="pb-unit-row">
              <label>{drafts.length===1?'Unit name':'Unit '+(i+1)+' name'}<input value={d.name} maxLength={100} placeholder="e.g. A01" autoComplete="off" onChange={e=>updateDraft(d.key,'name',e.target.value)} aria-invalid={!!err?.name}/>{err?.name?<span className="pb-field-error" role="alert">{err.name}</span>:drafts.length===1&&<small>Must be unique on {kind==='units'?floor?.name:floorName}</small>}</label>
              <label>Default monthly rent (optional)<span className="pb-currency"><span>KSh</span><input aria-label={'Unit '+(i+1)+' default rent'} inputMode="decimal" placeholder="0.00" value={d.rent} onChange={e=>updateDraft(d.key,'rent',e.target.value)} aria-invalid={!!err?.rent}/></span>{err?.rent&&<span className="pb-field-error" role="alert">{err.rent}</span>}</label>
              {drafts.length>1&&<button className="ps-icon-button pb-remove" type="button" aria-label={'Remove unit '+(i+1)} onClick={()=>{setDrafts(prev=>prev.filter(x=>x.key!==d.key));setRowErrors(prev=>{const next={...prev};delete next[d.key];return next})}}><Icon name="close"/></button>}
            </div>
          })}</div>
          <button type="button" className="pb-add-row" disabled={drafts.length>=150} onClick={()=>setDrafts(prev=>[...prev,newDraft()])}><Icon name="add"/> Add another unit</button>
          <p className={errorCount?'pb-field-error':''}>{errorCount?errorCount+' fields need attention':drafts.length+' '+(drafts.length===1?'unit':'units')+' ready for review'}</p>
        </>}
        {(step==='review'||created)&&<>
          {created&&<div className="pb-success" role="status"><Icon name="check_circle"/><div><strong>{created.units_created} {created.units_created===1?'unit':'units'} created</strong><p>{kind==='building'?'Added '+displayBuilding+' and '+displayFloor:kind==='floor'?'Added '+displayFloor:'Added units to '+displayFloor} in {property?.name}. All new units start as Vacant.</p></div></div>}
          <dl className="pb-summary"><div><dt>Parent location</dt><dd>{property?.name}</dd></div><div><dt>Building &amp; floor</dt><dd>{displayBuilding} · {displayFloor}{displayFloorNumber!==undefined?' ('+displayFloorNumber+')':''}</dd></div><div><dt>{created?'Units created':'Units to create'}</dt><dd>{reviewUnits.length}</dd></div></dl>
          <div className="pb-review-list">{reviewUnits.map((u,i)=><div key={i}><span>{created&&createdIds[u.name]?<button className="pb-link" type="button" onClick={()=>viewProperty(createdIds[u.name])}>{u.name}</button>:<strong>{u.name}</strong>}</span><UnitStatus status="vacant"/><span>{money(u.defaultRent)}{u.defaultRent!==null?' / mo':''}</span></div>)}</div>
          <div className="pb-note pb-meter"><Icon name="data_usage"/><div><strong>Configure meters for usage services</strong><p>Attach meter numbers for metered water or electricity from the unit workspace after creation.</p></div></div>
          {created&&refreshError&&<div className="pb-note" role="alert">Creation confirmed, but inventory could not be refreshed. <button type="button" className="pb-link" onClick={()=>void loadCreated(created,createdDrafts)}>Refresh inventory</button></div>}
        </>}
      </div>
      <footer className="pb-footer">
        {created?<><button type="button" className="ps-button ps-secondary" disabled={!canCreate||refreshing||refreshError} onClick={addMore}><Icon name="add"/> Add more units</button><button type="button" className="ps-button ps-primary" onClick={()=>viewProperty()}>View {property?.name??'property'} <Icon name="arrow_forward"/></button></>:uncertain?<><button type="button" className="ps-button ps-secondary" onClick={onClose}>Close</button><button type="button" className="ps-button ps-primary" onClick={()=>viewProperty()}>Check property inventory <Icon name="arrow_forward"/></button></>:<>
          <button type="button" className="ps-button ps-secondary" onClick={back} disabled={busy||loading&&step==='path'}>{step===sequence[0]?'Cancel':'Back'}</button>
          <button type="submit" className="ps-button ps-primary" disabled={busy||loading||!canCreate||(step==='path'&&(!propertyId||loadError))} aria-busy={busy}>
            {busy?<><Icon name="progress_activity" className="pb-spin"/> Creating…</>:step==='review'?(error?<><Icon name="refresh"/> Retry</>:'Create'):step==='units'?<>Review &amp; create <Icon name="arrow_forward"/></>:<>{step==='path'?'Continue':'Continue to units'} <Icon name="arrow_forward"/></>}
          </button>
        </>}
      </footer>
    </form>
  </section></div>
}
