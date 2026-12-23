import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { BuildingSetup, FloorDraft } from '../types/domain'
import { OnboardingFrame, SetupIcon, type SetupStep } from '../components/auth/OnboardingFrame'
import { AuthAlert } from '../components/auth/MeridianAuth'
import { FloorConfigurator, FloorStackPreview, SetupResult, UnitNaming, boundedInteger, totalUnits, unitIssues, type SaveState } from '../components/auth/SetupFinalSteps'
import '../styles/meridian-setup.css'

const uid = () => crypto.randomUUID()
const makeFloor = (index: number): FloorDraft => ({ id: uid(), name: index === 0 ? 'Ground' : `Floor ${index}`, floorNumber: index, unitCount: 1, units: [{ id: uid(), name: '', position: 0 }] })
const boundedCount = (value:string, max:number) => value.trim()!=='' && Number.isInteger(Number(value)) && Number(value)>=1 && Number(value)<=max ? Number(value) : null
type SetupDraft = {step:SetupStep;orgName:string;propertyName:string;address:string;buildingCount:string;buildings:BuildingSetup[];draftId:string;status:SaveState;error:string}
function readDraft(key:string):SetupDraft {
  const empty:SetupDraft={step:1,orgName:'',propertyName:'',address:'',buildingCount:'1',buildings:[],draftId:uid(),status:'editing',error:''}
  try {
    const d=JSON.parse(sessionStorage.getItem(key)??'null') as SetupDraft|null
    if(!d||![1,2,3,4,5].includes(d.step)||typeof d.orgName!=='string'||typeof d.propertyName!=='string'||typeof d.address!=='string'||typeof d.buildingCount!=='string'||typeof d.draftId!=='string'||!Array.isArray(d.buildings)||d.buildings.length>100||!d.buildings.every(b=>typeof b.id==='string'&&typeof b.name==='string'&&Array.isArray(b.floors)&&b.floors.length<=100&&b.floors.every(f=>typeof f.id==='string'&&typeof f.name==='string'&&Number.isInteger(f.floorNumber)&&Number.isInteger(f.unitCount)&&f.unitCount>=1&&f.unitCount<=500&&Array.isArray(f.units)&&f.units.length===f.unitCount&&f.units.every(u=>typeof u.id==='string'&&typeof u.name==='string'&&Number.isInteger(u.position)))))return empty
    if(d.step>3&&(!d.buildings.length||d.buildings.some(b=>!b.floors.length)))return empty
    if(d.status==='complete')return empty
    return {...d,status:d.status==='saving'||d.status==='failed'?'failed':'editing',error:d.status==='saving'?'The previous save could not be confirmed. Retry to check your setup.':typeof d.error==='string'?d.error:''}
  } catch{return empty}
}

export default function OnboardingPage({ user, onComplete }: { user: User; onComplete: () => void }) {
  const storageKey='dwellio.setup.draft.v2.'+user.id
  const [draft]=useState(()=>readDraft(storageKey))
  const [step, setStep] = useState<SetupStep>(draft.step)
  const [orgName, setOrgName] = useState(draft.orgName)
  const [propertyName, setPropertyName] = useState(draft.propertyName)
  const [address, setAddress] = useState(draft.address)
  const [buildingCount, setBuildingCount] = useState(draft.buildingCount)
  const [buildings, setBuildings] = useState<BuildingSetup[]>(draft.buildings)
  const [generating, setGenerating] = useState(false)
  const [saveState,setSaveState]=useState<SaveState>(draft.status)
  const [saveError,setSaveError]=useState(draft.error)
  const [retained,setRetained]=useState(false)
  const [showUnitErrors,setShowUnitErrors]=useState(false)
  const [expanded,setExpanded]=useState<number|null>(0)
  const [floorCounts,setFloorCounts]=useState<Record<string,string>>({})
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  const saving=saveState==='saving'
  useEffect(()=>{
    try {
      if(saveState==='complete'){sessionStorage.removeItem(storageKey);return}
      const value:SetupDraft={step,orgName,propertyName,address,buildingCount,buildings,draftId:draft.draftId,status:saveState,error:saveError}
      sessionStorage.setItem(storageKey,JSON.stringify(value));setRetained(true)
    } catch{setRetained(false)}
  },[storageKey,step,orgName,propertyName,address,buildingCount,buildings,draft.draftId,saveState,saveError])
  const generatingLock = useRef(false)
  const savingLock = useRef(false)
  const count=boundedCount(buildingCount,100)
  const ready=count!==null&&buildings.length===count
  const countError=count===null?(buildingCount===''||Number(buildingCount)<1?'Enter at least 1 building to continue.':'Enter a whole number between 1 and 100.'):''

  function changeCount(value:string) {setBuildingCount(value);setError('');setFieldError('')}
  function updateName(i:number,name:string) {setBuildings(prev=>prev.map((b,j)=>i===j?{...b,name}:b));setError('')}
  function makeBuildings() {
    if (generatingLock.current || count===null) return
    if(buildings.slice(count).some(b=>b.floors.some(f=>f.units.some(u=>u.name.trim())))&&!window.confirm('Reducing buildings will remove the named units in those buildings. Continue?'))return
    generatingLock.current=true
    setGenerating(true);setError('')
    // Give React a paint for the pending state before constructing the draft.
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      try {setBuildings(prev=>Array.from({length:count},(_,i)=>prev[i]??{id:uid(),name:`Building ${i+1}`,floors:[]}))}
      catch {setError('Could not generate building fields. Please try again.')}
      finally {generatingLock.current=false;setGenerating(false)}
    }))
  }
  function configureBuildingFloors(bi:number) {
    const b=buildings[bi]
    const count=boundedInteger(floorCounts[b.id]??String(b.floors.length),100)
    if(count===null)return
    if(b.floors.slice(count).some(f=>f.units.some(u=>u.name.trim()))&&!window.confirm('Reducing floors will remove the named units on those floors. Continue?'))return
    setBuildings(prev=>prev.map((b,i)=>i!==bi?b:{...b,floors:Array.from({length:count},(_,fi)=>b.floors[fi]??makeFloor(fi))}))
    setFloorCounts(prev=>({...prev,[b.id]:String(count)}));setError('')
  }
  function setUnitCount(bi:number,fi:number,n:number) {
    const f=buildings[bi].floors[fi]
    setFloor(bi,fi,{unitCount:n,units:Array.from({length:n},(_,p)=>f.units[p]??{id:uid(),name:'',position:p})})
    setError('')
  }
  function setFloor(buildingIndex:number,floorIndex:number,patch:Partial<FloorDraft>) {
    setBuildings(prev=>prev.map((b,bi)=>bi!==buildingIndex?b:{...b,floors:b.floors.map((f,fi)=>fi!==floorIndex?f:{...f,...patch})}))
  }
  function setUnitName(buildingIndex:number,floorIndex:number,position:number,name:string) {
    setBuildings(prev=>prev.map((b,bi)=>bi!==buildingIndex?b:{...b,floors:b.floors.map((f,fi)=>fi!==floorIndex?f:{...f,units:f.units.map(u=>u.position===position?{...u,name}:u)})}))
    setError('')
  }
  function move(next:SetupStep) {
    setError('');setFieldError('');setStep(next);window.scrollTo({top:0})
  }
  function validateAndNext() {
    setError('');setFieldError('')
    if (step===1&&!orgName.trim()) {setFieldError('Organisation name is required.');return}
    if (step===2&&!propertyName.trim()) {setFieldError('Property name is required.');return}
    if (step===3) {
      if (!ready||generating) return
      if (buildings.some(b=>!b.name.trim())) {setError('Enter a name for every building.');return}
      // Initialise the default one-floor selection rather than displaying a phantom floor.
      setBuildings(prev=>prev.map(b=>b.floors.length?b:{...b,floors:[makeFloor(0)]}))
    }
    if(step===4){
      const pending=buildings.findIndex(b=>boundedInteger(floorCounts[b.id]??String(b.floors.length),100)!==b.floors.length)
      if(pending>=0){setExpanded(pending);setError('Regenerate floors to apply the new floor count before continuing.');return}
    }
    if (step===4&&buildings.some(b=>!b.name.trim()||!b.floors.length||b.floors.some(f=>!f.name.trim()||f.unitCount<1))) {
      setError('Every building needs a name and at least one configured floor with at least one unit.');return
    }
    move((step+1) as SetupStep)
  }
  async function finish() {
    if(savingLock.current)return
    if(!orgName.trim()||!propertyName.trim()||!ready||buildings.some(b=>!b.name.trim()||!b.floors.length||b.floors.some(f=>!f.name.trim()||f.units.length!==f.unitCount))) {
      setError('Please give every building, floor, and unit a name before finishing setup.');setSaveState('editing');return
    }
    if(unitIssues(buildings).length){setShowUnitErrors(true);setSaveState('editing');window.scrollTo({top:0});return}
    const isRetry=saveState==='failed'||!!saveError
    savingLock.current=true;setSaveState('saving');setError('');setSaveError('');window.scrollTo({top:0})
    // Persist the pending marker before the request, even if the tab reloads
    // before React has a chance to run its storage effect.
    try {sessionStorage.setItem(storageKey,JSON.stringify({step,orgName,propertyName,address,buildingCount,buildings,draftId:draft.draftId,status:'saving',error:''} satisfies SetupDraft));setRetained(true)}
    catch {setRetained(false)}
    try {
      const slug=slugify(orgName,draft.draftId)
      // Before retrying after a possibly lost response, check whether the
      // authenticated owner already has a completed organisation.
      if(isRetry){
        const {data:existing,error:lookupError}=await supabase.from('organization_members').select('organization_id, organizations!inner(id, setup_completed)').eq('user_id',user.id).eq('status','active').in('role',['owner','admin','manager','staff']).eq('organizations.setup_completed',true).limit(1).maybeSingle()
        if(lookupError)throw new Error('Could not verify the previous save. Please try again.')
        if(existing){try{sessionStorage.removeItem(storageKey)}catch{/* storage unavailable */}onComplete();return}
      }
      const payload=buildings.map(b=>({name:b.name.trim(),floors:b.floors.map(f=>({name:f.name.trim(),floorNumber:f.floorNumber,units:f.units.map(u=>({name:u.name.trim()}))}))}))
      const {data:organizationId,error:onboardingError}=await supabase.rpc('complete_onboarding',{
        p_org_name:orgName.trim(),p_org_slug:slug,p_property_name:propertyName.trim(),p_address:address.trim(),p_buildings:payload,
      })
      if(onboardingError)throw new Error(onboardingError.message)
      if(!organizationId)throw new Error('The server did not confirm setup completion.')
      setSaveState('complete')
    } catch(err) {setSaveError(err instanceof Error?err.message:'Could not finish setup. Please try again.');setSaveState('failed')}
    finally {savingLock.current=false}
  }
  function submit(e:FormEvent) {e.preventDefault();if(generating||saving)return;if(step===5)void finish();else validateAndNext()}
  const busy=generating||saving
  const field=(name:string,value:string,setValue:(v:string)=>void,placeholder:string,hint?:string)=><div className={`setup-field ${fieldError?'has-error':''}`}>
    <label htmlFor="setup-required-field">{name}</label><input id="setup-required-field" value={value} onChange={e=>{setValue(e.target.value);setFieldError('')}} placeholder={placeholder} aria-required="true" aria-invalid={!!fieldError} aria-describedby={fieldError?'setup-field-error':hint?'setup-field-hint':undefined}/>
    {fieldError?<small role="alert" id="setup-field-error"><SetupIcon name="error"/>{fieldError}</small>:hint&&<small className="setup-desktop-hint" id="setup-field-hint">{hint}</small>}
  </div>
  if(saveState!=='editing')return <SetupResult state={saveState} orgName={orgName.trim()} propertyName={propertyName.trim()} address={address} buildings={buildings} error={saveError} retained={retained} retry={()=>void finish()} review={()=>{setSaveState('editing');setStep(5);window.scrollTo({top:0})}} openWorkspace={onComplete}/>
  return <OnboardingFrame step={step} orgName={orgName} propertyName={propertyName} address={address} count={count} buildings={buildings} generating={generating} preview={step===4?<FloorStackPreview buildings={buildings} active={expanded}/>:undefined}>
    {step!==5&&<div className={`setup-heading ${step===4?'setup-config-heading':''}`}>
      {step===2&&<div className="setup-parent"><SetupIcon name="folder"/>Organisation: {orgName.trim()}</div>}
      {step===3&&!ready&&!generating&&<div className="setup-parent"><SetupIcon name="building"/>{orgName.trim()} · {propertyName.trim()}</div>}
      <h1>{step===1?'Let’s set up your organisation.':step===2?'Add your first property.':step===3?'How many buildings?':'Configure buildings'}</h1>
      <p>{step===1?'One organisation can manage multiple properties, buildings, and tenant ledgers under one roof.':step===2?'Name the estate or apartment block you want to set up first.':step===3?generating?`Preparing editable building fields for ${propertyName.trim()}.`:ready?`Name each building inside ${propertyName.trim()}. You can edit these names anytime.`:`Enter the number of blocks or wings in ${propertyName.trim()}, then generate fields to name each one.`:`Set floor names and unit counts for each block in ${propertyName.trim()}.`}</p>
      {step===4&&<span className="setup-total"><SetupIcon name="grid"/>Total: {totalUnits(buildings)} units</span>}
    </div>}
    <form className={`setup-form ${step===4?'setup-config-form':step===5?'setup-naming-form':''}`} onSubmit={submit} noValidate aria-busy={busy}>
      {step===1&&field('Organisation name',orgName,setOrgName,'e.g. SKL Homes','Shown on rent statements, tenant portals, and receipts.')}
      {step===2&&<>{field('Property name',propertyName,setPropertyName,'e.g. SKL Plaza')}<label className="setup-field"><span>Address <small className="setup-optional">Optional</small></span><input value={address} onChange={e=>setAddress(e.target.value)} placeholder="e.g. Gataka Road, Nairobi"/></label></>}
      {step===3&&<>
        <div className={`setup-count-controls ${ready||generating?'compact':''}`}>
          <div className="setup-field"><label htmlFor="setup-building-count">Number of buildings</label>
            <div className="setup-stepper">
              {!generating&&<button type="button" className="setup-secondary" aria-label="Decrease building count" disabled={count===1} onClick={()=>changeCount(String(Math.max(1,(count??1)-1)))}><SetupIcon name="minus"/></button>}
              <input id="setup-building-count" type="number" inputMode="numeric" min={1} max={100} step={1} value={buildingCount} disabled={generating} aria-invalid={!!countError} aria-describedby={countError?'setup-count-error':undefined} onChange={e=>changeCount(e.target.value)}/>
              {!generating&&<button type="button" className="setup-secondary" aria-label="Increase building count" disabled={count===100} onClick={()=>changeCount(String(Math.min(100,(count??0)+1)))}><SetupIcon name="plus"/></button>}
            </div>
            {countError&&<small className="setup-field-error" id="setup-count-error" role="alert"><SetupIcon name="error"/>{countError}</small>}
          </div>
          <button type="button" className={ready?'setup-secondary setup-generate':'setup-primary setup-generate'} disabled={generating||count===null} aria-busy={generating} onClick={makeBuildings}>{generating?<span className="meridian-auth-progress" aria-hidden="true"/>:<SetupIcon name={ready?'refresh':'generate'}/>}<span className="setup-generate-long">{generating?'Generating building fields…':'Generate building fields'}</span><span className="setup-generate-short">{generating?'Generating…':ready?'Regenerate':'Generate building fields'}</span></button>
        </div>
        {(ready||generating)&&<section className="setup-hierarchy" aria-label="Property buildings">
          <header><strong><SetupIcon name="building"/>{propertyName.trim()}</strong><small>Parent property</small></header>
          <div className="setup-hierarchy-fields">
            {generating?<div className="setup-skeletons" role="status" aria-label="Generating building fields">{Array.from({length:Math.min(count??1,4)},(_,i)=><div key={i}><i/><i/></div>)}</div>:buildings.map((b,i)=><label key={b.id} className="setup-field">Building {i+1}<input value={b.name} onChange={e=>updateName(i,e.target.value)} placeholder={`Building ${i+1}`} aria-required="true"/></label>)}
          </div>
        </section>}
      </>}
      {step===4&&<FloorConfigurator buildings={buildings} expanded={expanded} onExpand={setExpanded} floorCounts={floorCounts} onFloorCount={(id,value)=>{setFloorCounts(prev=>({...prev,[id]:value}));setError('')}} regenerate={configureBuildingFloors} onFloorPatch={setFloor} onUnitCount={setUnitCount}/>}
      {step===5&&<UnitNaming buildings={buildings} propertyName={propertyName.trim()} showErrors={showUnitErrors} onName={setUnitName} onBack={()=>move(4)}/>}
      {error&&<AuthAlert>{error}</AuthAlert>}
      {step!==5&&<div className={`setup-actions ${step===1?'single':''}`}>
        {step>1&&<button type="button" className="setup-secondary" disabled={busy} onClick={()=>move((step-1) as SetupStep)}><SetupIcon name="back"/>Back</button>}
        <button type="submit" className="setup-primary" disabled={busy||(step===3&&!ready)}>{saving?<><span className="meridian-auth-progress" aria-hidden="true"/>Creating property…</>:<>{step===4?<><span className="setup-continue-desktop">Continue to unit naming</span><span className="setup-continue-mobile">Continue</span></>:'Continue'}<SetupIcon name="forward"/></>}</button>
      </div>}
    </form>
  </OnboardingFrame>
}
function slugify(value:string,draftId:string) {
  const slug=value.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')
  return slug||`org-${draftId.slice(0,8)}`
}
