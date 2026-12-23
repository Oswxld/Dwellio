import { useRef, useState, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { BuildingSetup, FloorDraft } from '../types/domain'
import { OnboardingFrame, SetupIcon, type SetupStep } from '../components/auth/OnboardingFrame'
import { AuthAlert } from '../components/auth/MeridianAuth'
import '../styles/meridian-setup.css'

const uid = () => crypto.randomUUID()
const makeFloor = (index: number): FloorDraft => ({ id: uid(), name: index === 0 ? 'Ground' : `Floor ${index}`, floorNumber: index, unitCount: 1, units: [{ id: uid(), name: '', position: 0 }] })
const boundedCount = (value:string, max:number) => value.trim()!=='' && Number.isInteger(Number(value)) && Number(value)>=1 && Number(value)<=max ? Number(value) : null
const clampCount = (value:string, max:number) => Math.min(max,Math.max(1,Math.trunc(Number(value))||1))

export default function OnboardingPage({ onComplete }: { user: User; onComplete: () => void }) {
  const [step, setStep] = useState<SetupStep>(1)
  const [orgName, setOrgName] = useState('')
  const [propertyName, setPropertyName] = useState('')
  const [address, setAddress] = useState('')
  const [buildingCount, setBuildingCount] = useState('1')
  const [buildings, setBuildings] = useState<BuildingSetup[]>([])
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  const generatingLock = useRef(false)
  const savingLock = useRef(false)
  const count=boundedCount(buildingCount,100)
  const ready=count!==null&&buildings.length===count
  const countError=count===null?(buildingCount===''||Number(buildingCount)<1?'Enter at least 1 building to continue.':'Enter a whole number between 1 and 100.'):''

  function changeCount(value:string) {setBuildingCount(value);setError('');setFieldError('')}
  function updateName(i:number,name:string) {setBuildings(prev=>prev.map((b,j)=>i===j?{...b,name}:b));setError('')}
  function makeBuildings() {
    if (generatingLock.current || count===null) return
    generatingLock.current=true
    setGenerating(true);setError('')
    // Give React a paint for the pending state before constructing the draft.
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      try {setBuildings(prev=>Array.from({length:count},(_,i)=>prev[i]??{id:uid(),name:`Building ${i+1}`,floors:[]}))}
      catch {setError('Could not generate building fields. Please try again.')}
      finally {generatingLock.current=false;setGenerating(false)}
    }))
  }
  function configureBuildingFloors(buildingIndex:number,count:number) {
    setBuildings(prev=>prev.map((b,i)=>i!==buildingIndex?b:{...b,floors:Array.from({length:count},(_,fi)=>b.floors[fi]??makeFloor(fi))}))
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
    if (step===4&&buildings.some(b=>!b.name.trim()||!b.floors.length||b.floors.some(f=>!f.name.trim()||f.unitCount<1))) {
      setError('Every building needs a name and at least one configured floor with at least one unit.');return
    }
    move((step+1) as SetupStep)
  }
  async function finish() {
    if(savingLock.current)return
    if(!orgName.trim()||!propertyName.trim()||!ready||buildings.some(b=>!b.name.trim()||!b.floors.length||b.floors.some(f=>!f.name.trim()||f.units.length!==f.unitCount||f.units.some(u=>!u.name.trim())))) {
      setError('Please give every building, floor, and unit a name before finishing setup.');return
    }
    savingLock.current=true;setSaving(true);setError('')
    try {
      const payload=buildings.map(b=>({name:b.name.trim(),floors:b.floors.map(f=>({name:f.name.trim(),floorNumber:f.floorNumber,units:f.units.map(u=>({name:u.name.trim()}))}))}))
      const {data:organizationId,error:onboardingError}=await supabase.rpc('complete_onboarding',{
        p_org_name:orgName.trim(),p_org_slug:slugify(orgName),p_property_name:propertyName.trim(),p_address:address.trim(),p_buildings:payload,
      })
      if(onboardingError)throw new Error(onboardingError.message)
      if(!organizationId)throw new Error('Onboarding completed without creating an organization.')
      onComplete()
    } catch(err) {setError(err instanceof Error?err.message:'Could not finish setup. Please try again.')}
    finally {savingLock.current=false;setSaving(false)}
  }
  function submit(e:FormEvent) {e.preventDefault();if(generating||saving)return;if(step===5)void finish();else validateAndNext()}
  const busy=generating||saving
  const field=(name:string,value:string,setValue:(v:string)=>void,placeholder:string,hint?:string)=><div className={`setup-field ${fieldError?'has-error':''}`}>
    <label htmlFor="setup-required-field">{name}</label><input id="setup-required-field" value={value} onChange={e=>{setValue(e.target.value);setFieldError('')}} placeholder={placeholder} aria-required="true" aria-invalid={!!fieldError} aria-describedby={fieldError?'setup-field-error':hint?'setup-field-hint':undefined}/>
    {fieldError?<small role="alert" id="setup-field-error"><SetupIcon name="error"/>{fieldError}</small>:hint&&<small className="setup-desktop-hint" id="setup-field-hint">{hint}</small>}
  </div>
  return <OnboardingFrame step={step} orgName={orgName} propertyName={propertyName} address={address} count={count} buildings={buildings} generating={generating}>
    <div className="setup-heading">
      {step===2&&<div className="setup-parent"><SetupIcon name="folder"/>Organisation: {orgName.trim()}</div>}
      {step===3&&!ready&&!generating&&<div className="setup-parent"><SetupIcon name="building"/>{orgName.trim()} · {propertyName.trim()}</div>}
      <h1>{step===1?'Let’s set up your organisation.':step===2?'Add your first property.':step===3?'How many buildings?':step===4?'Configure each building.':'Name your units.'}</h1>
      <p>{step===1?'One organisation can manage multiple properties, buildings, and tenant ledgers under one roof.':step===2?'Name the estate or apartment block you want to set up first.':step===3?generating?`Preparing editable building fields for ${propertyName.trim()}.`:ready?`Name each building inside ${propertyName.trim()}. You can edit these names anytime.`:`Enter the number of blocks or wings in ${propertyName.trim()}, then generate fields to name each one.`:step===4?'Floors can have different numbers of units. Name floors however the property actually labels them.':'Start at the bottom floor. Enter moves left to right, then up to the next floor.'}</p>
    </div>
    <form className="setup-form" onSubmit={submit} noValidate aria-busy={busy}>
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
      {step===4&&<div className="setup-building-configs">{buildings.map((b,bi)=><article className="setup-hierarchy" key={b.id}>
        <label className="setup-field">Building {bi+1}<input value={b.name} onChange={e=>updateName(bi,e.target.value)}/></label>
        <label className="setup-field">Number of floors<input type="number" min={1} max={100} value={b.floors.length} onChange={e=>configureBuildingFloors(bi,clampCount(e.target.value,100))}/></label>
        <div className="setup-floor-list">{b.floors.map((f,fi)=><div className="setup-floor-row" key={f.id}><label className="setup-field">Floor name<input value={f.name} onChange={e=>setFloor(bi,fi,{name:e.target.value})}/></label><label className="setup-field">Units<input aria-label={`Units on ${f.name}`} type="number" min={1} max={500} value={f.unitCount} onChange={e=>{const n=clampCount(e.target.value,500);setFloor(bi,fi,{unitCount:n,units:Array.from({length:n},(_,p)=>f.units[p]??{id:uid(),name:'',position:p})})}}/></label></div>)}</div>
      </article>)}</div>}
      {step===5&&<VisualBuilder buildings={buildings} setUnitName={setUnitName} disabled={saving}/>}
      {error&&<AuthAlert>{error}</AuthAlert>}
      <div className={`setup-actions ${step===1?'single':''}`}>
        {step>1&&<button type="button" className="setup-secondary" disabled={busy} onClick={()=>move((step-1) as SetupStep)}><SetupIcon name="back"/>Back</button>}
        <button type="submit" className="setup-primary" disabled={busy||(step===3&&!ready)}>{saving?<><span className="meridian-auth-progress" aria-hidden="true"/>Creating property…</>:<>{step===5?'Finish setup':'Continue'}<SetupIcon name="forward"/></>}</button>
      </div>
    </form>
  </OnboardingFrame>
}
function VisualBuilder({buildings,setUnitName,disabled}:{buildings:BuildingSetup[];setUnitName:(bi:number,fi:number,position:number,name:string)=>void;disabled:boolean}) {
  const [selectedBuilding,setSelectedBuilding]=useState(0)
  const building=buildings[selectedBuilding]
  const floors=[...(building?.floors??[])].sort((a,b)=>a.floorNumber-b.floorNumber)
  if(!building)return null
  function nextId(floorIndex:number,position:number) {
    if(position+1<floors[floorIndex].unitCount)return `unit-${floors[floorIndex].id}-${position+1}`
    if(floorIndex+1<floors.length)return `unit-${floors[floorIndex+1].id}-0`
    return null
  }
  return <div className="setup-builder"><div className="setup-field"><label htmlFor="setup-selected-building">Building</label><select id="setup-selected-building" disabled={disabled} value={selectedBuilding} onChange={e=>setSelectedBuilding(Number(e.target.value))}>{buildings.map((b,i)=><option key={b.id} value={i}>{b.name}</option>)}</select></div>
    <div className="building-visual">{floors.map((floor,fi)=><div className="visual-floor" key={floor.id}><div className="floor-label">{floor.name}</div><div className="unit-row">{floor.units.map((unit,pos)=>{const id=`unit-${floor.id}-${pos}`;return <input key={id} id={id} aria-label={`${floor.name} unit ${pos+1}`} value={unit.name} disabled={disabled} placeholder="Unit" onChange={e=>setUnitName(selectedBuilding,building.floors.findIndex(f=>f.id===floor.id),pos,e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();const next=nextId(fi,pos);if(next)document.getElementById(next)?.focus()}}}/>})}</div></div>)}</div><p className="builder-note">The bottom row is the lowest floor. Name units B01, A12, 204, Shop 1, etc.</p>
  </div>
}
function slugify(value:string) {
  const slug=value.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')
  return slug||`org-${crypto.randomUUID().slice(0,8)}`
}
