import { useEffect, useRef, useState, type ReactNode } from 'react'
import Icon from '../../../components/WorkspaceIcon'
import {
  createBillingServiceConfiguration,
  fetchBillingServicesManagerData,
  updateBillingServiceConfiguration,
  type BillingServicesManagerData,
  type ManagedBillingApplicability,
  type ManagedBillingService,
  type ManagedBillingUnit,
} from '../data/billingServicesRepository'
import {initialOpenings, missingUnits, openingPayload, validateOpenings, validateService, type ServiceFormState} from '../data/serviceEditorDraft'
import './billing-services-stitch.css'

type Props={
  propertyId:string
  propertyName?:string
  effectiveFrom:string
  effectiveDate:string
  allowDateEdit?:boolean
  onChanged:()=>Promise<void>
  initialData?:BillingServicesManagerData
}
type Mode={type:'closed'}|{type:'detail';serviceId:string}|{type:'create'}|{type:'edit';serviceId:string}
type Stage='form'|'meters'|'review'
const empty:BillingServicesManagerData={services:[],units:[]}
const defaults=(effectiveFrom:string):ServiceFormState=>({name:'',billingMethod:'fixed',applicability:'mandatory',isActive:true,rate:'',effectiveFrom})
const money=(value:number|null)=>value===null?'No rate set':'KSh '+value.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})
const dateLabel=(date:string|null)=>date?new Date(date+'T12:00:00').toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'Not set'
const numberLabel=(value:number|null)=>value===null?'Not recorded':value.toLocaleString('en-KE',{maximumFractionDigits:3})
const methodLabel=(method:ServiceFormState['billingMethod'])=>method==='usage'?'Usage-based':'Fixed'
const rateUnit=(method:ServiceFormState['billingMethod'])=>method==='usage'?'per unit consumed':'per period'
const ruleLabel=(value:ManagedBillingApplicability)=>value==='mandatory'?'Mandatory':value==='optional'?'Optional':'Off'
function serviceIcon(name:string,method:ServiceFormState['billingMethod']){
  const n=name.toLowerCase()
  return n.includes('water')?'water_drop':n.includes('garbage')||n.includes('waste')?'delete_sweep':n.includes('electric')?'bolt':method==='usage'?'data_usage':'receipt_long'
}
function errorMessage(error:unknown){
  return error&&typeof error==='object'&&'message' in error&&typeof error.message==='string'?error.message:'The billing service operation failed.'
}
function Badge({kind='neutral',icon,children}:{kind?:'good'|'warn'|'neutral';icon?:string;children:ReactNode}){
  return <span className={'bs-badge bs-'+kind}>{icon&&<Icon name={icon}/>} {children}</span>
}
function Button({children,primary=false,onClick,disabled=false,type='button',busy=false}:{children:ReactNode;primary?:boolean;onClick?:()=>void;disabled?:boolean;type?:'button'|'submit';busy?:boolean}){
  return <button type={type} className={'bs-button '+(primary?'bs-primary':'bs-secondary')} disabled={disabled} aria-busy={busy||undefined} onClick={onClick}>{children}</button>
}
function SurfaceState({title,description,icon,children}:{title:string;description:string;icon:string;children?:ReactNode}){
  return <section className="bs-surface bs-empty"><span className="bs-icon"><Icon name={icon}/></span><h3>{title}</h3><p>{description}</p>{children}</section>
}
function ServiceStatus({active}:{active:boolean}){
  return <Badge kind={active?'good':'neutral'} icon={active?'check_circle':'pause_circle'}>{active?'Active':'Inactive'}</Badge>
}
function DataRows({entries}:{entries:[string,ReactNode][]}){
  return <dl className="bs-data-rows">{entries.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}
function Rate({value,method}:{value:number|null;method:ServiceFormState['billingMethod']}){
  return <>{money(value)}{value!==null?' '+rateUnit(method):''}</>
}

export function ServiceCard({service,onDetail,onEdit,disabled=false}:{service:ManagedBillingService;onDetail:()=>void;onEdit:()=>void;disabled?:boolean}){
  const usage=service.billingMethod==='usage',missing=Math.max(0,service.unitCount-service.meterCount)
  return <article className="bs-surface bs-service-card" aria-label={service.name+' billing service'}>
    <div className="bs-service-top">
      <div className="bs-service-heading"><span className="bs-icon"><Icon name={serviceIcon(service.name,service.billingMethod)}/></span><div><div className="bs-service-title"><h3>{service.name}</h3><ServiceStatus active={service.isActive}/></div><p>{methodLabel(service.billingMethod)} · {ruleLabel(service.applicability)}</p></div></div>
      <div className="bs-rate"><strong><Rate value={service.currentRate} method={service.billingMethod}/></strong><p>{service.rateEffectiveFrom?'Effective from '+dateLabel(service.rateEffectiveFrom):'No applicable rate for this date'}</p></div>
    </div>
    <div className="bs-service-bottom">
      {usage?<div className="bs-coverage"><span>{service.meterCount} of {service.unitCount} meters configured</span>{missing>0?<Badge kind="warn" icon="warning">{missing} missing</Badge>:<Badge kind="good" icon="check_circle">Configured</Badge>}</div>:<p>{service.isActive&&service.applicability==='mandatory'?'Configured for all '+service.unitCount+' units':service.isActive&&service.applicability==='optional'?'Optional charge':'Service not active'} · No meters required</p>}
      <div className="bs-actions"><button className="bs-link" disabled={disabled} onClick={onDetail} type="button">Detail</button><button className="bs-link bs-edit" disabled={disabled} onClick={onEdit} type="button"><Icon name="edit"/> Edit</button></div>
    </div>
  </article>
}
function ServiceDetails({service,units,onEdit,onConfigure,onBack,propertyName}:{service:ManagedBillingService;units:ManagedBillingUnit[];onEdit:()=>void;onConfigure:()=>void;onBack:()=>void;propertyName?:string}){
  const missing=missingUnits(units,service)
  return <section className="bs-detail">
    <button type="button" className="bs-link bs-back" onClick={onBack}><Icon name="arrow_back"/> Back to billing services</button>
    <div className="bs-heading"><div><p>{propertyName?propertyName+' / ':''}Billing services / {service.name}</p><div className="bs-service-title"><h2>{service.name}</h2><ServiceStatus active={service.isActive}/></div></div><Button primary onClick={onEdit}><Icon name="edit"/> Edit service</Button></div>
    <div className="bs-surface bs-detail-info"><DataRows entries={[
      ['Rate',<Rate value={service.currentRate} method={service.billingMethod}/>],
      ['Method',methodLabel(service.billingMethod)],['Applicability',ruleLabel(service.applicability)],['Effective from',dateLabel(service.rateEffectiveFrom)]
    ]}/></div>
    {service.billingMethod==='usage'&&service.meters.some(m=>m.latestReading===null)&&<div className="bs-warning" role="status"><Icon name="warning"/><div><h3>Configured meters without readings</h3><p>{service.meters.filter(m=>m.latestReading===null).length} configured meters have no recorded reading. Review these meters in Billing; existing history cannot be changed here.</p></div></div>}
    {service.billingMethod==='usage'&&(missing.length?<div className="bs-warning" role="status"><Icon name="warning"/><div><h3>{missing.length} {missing.length===1?'unit missing':'units missing'} {service.name.toLowerCase()} {missing.length===1?'meter':'meters'}</h3><p>{service.meterCount} of {service.unitCount} units have configured meters. Configure {missing.slice(0,8).map(u=>u.name).join(', ')}{missing.length>8?' and '+(missing.length-8)+' more':''} before the next billing run.</p><Button primary onClick={onConfigure}>Configure meters</Button></div></div>:<div className="bs-notice"><Icon name="check_circle"/> {service.meterCount} of {service.unitCount} meters configured.</div>)}
  </section>
}
function Summary({form,propertyName,unitCount}:{form:ServiceFormState;propertyName?:string;unitCount:number}){
  return <aside className="bs-surface bs-summary"><h3>Summary</h3><DataRows entries={[
    ['Property',(propertyName??'Selected property')+' ('+unitCount+' units)'],
    ['Method',methodLabel(form.billingMethod)],
    ['Rate',form.rate.trim()?<Rate value={Number.isFinite(Number(form.rate))?Number(form.rate):null} method={form.billingMethod}/>: 'Not set'],
    ['Rule',ruleLabel(form.applicability)+' · '+(form.isActive?'Active':'Inactive')],
    ['Effective',dateLabel(form.effectiveFrom)]
  ]}/>{form.billingMethod==='usage'&&<p>Next: Set up opening meter readings for missing meters. Existing readings are preserved.</p>}</aside>
}
function Choice({selected,onClick,children,description}:{selected:boolean;onClick:()=>void;children:ReactNode;description?:string}){
  return <button type="button" role="radio" aria-checked={selected} className={'bs-choice'+(selected?' selected':'')} onClick={onClick}><strong>{children}</strong>{description&&<small>{description}</small>}</button>
}
function ServiceForm({form,setForm,editableDate,propertyName,unitCount,allowOff}:{form:ServiceFormState;setForm:(p:Partial<ServiceFormState>)=>void;editableDate:boolean;propertyName?:string;unitCount:number;allowOff:boolean}){
  return <div className="bs-editor-grid">
    <div className="bs-form-fields">
      <label>Service name<input autoComplete="off" value={form.name} onChange={e=>setForm({name:e.target.value})} placeholder="e.g. Water"/></label>
      <fieldset><legend>Billing method</legend><div className="bs-choice-grid" role="radiogroup" aria-label="Billing method">
        <Choice selected={form.billingMethod==='fixed'} onClick={()=>setForm({billingMethod:'fixed'})} description="Same flat fee every billing period">Fixed</Choice>
        <Choice selected={form.billingMethod==='usage'} onClick={()=>setForm({billingMethod:'usage'})} description="Calculated from meter readings">Usage-based</Choice>
      </div></fieldset>
      <label>{form.billingMethod==='usage'?'Rate per unit consumed':'Rate per period'}<div className="bs-rate-input"><span>KSh</span><input inputMode="decimal" value={form.rate} onChange={e=>setForm({rate:e.target.value})} placeholder="0.00"/><small>{rateUnit(form.billingMethod)}</small></div></label>
      <label>Effective from<input type="date" value={form.effectiveFrom} readOnly={!editableDate} onChange={e=>setForm({effectiveFrom:e.target.value})}/>{!editableDate&&<small>Effective date is determined by the selected billing cycle.</small>}</label>
      <fieldset><legend>Applicability</legend><div className="bs-choice-grid" role="radiogroup" aria-label="Applicability">
        <Choice selected={form.applicability==='mandatory'} onClick={()=>setForm({applicability:'mandatory'})}>Mandatory</Choice><Choice selected={form.applicability==='optional'} onClick={()=>setForm({applicability:'optional'})}>Optional</Choice>
        {allowOff&&<Choice selected={form.applicability==='off'} onClick={()=>setForm({applicability:'off'})}>Off (existing)</Choice>}
      </div></fieldset>
      <fieldset><legend>Status</legend><div className="bs-choice-grid" role="radiogroup" aria-label="Status"><Choice selected={form.isActive} onClick={()=>setForm({isActive:true})}>Active</Choice><Choice selected={!form.isActive} onClick={()=>setForm({isActive:false})}>Inactive</Choice></div></fieldset>
    </div>
    <Summary form={form} propertyName={propertyName} unitCount={unitCount}/>
  </div>
}
export function MeterSetup({units,service,openingReadings,search,onSearch,onReading,onReset}:{units:ManagedBillingUnit[];service:ManagedBillingService|null;openingReadings:Record<string,string>;search:string;onSearch:(v:string)=>void;onReading:(id:string,v:string)=>void;onReset:()=>void}){
  const configured=new Set(service?.meteredUnitIds??[])
  const count=units.filter(u=>configured.has(u.id)).length
  const query=search.trim().toLowerCase()
  const filtered=units.filter(u=>[u.name,u.buildingName,u.floorName].some(v=>v.toLowerCase().includes(query)))
  return <div className="bs-editor-grid">
    <div className="bs-meter-setup">
      <div className="bs-meter-tools"><label className="bs-search"><Icon name="search"/><input type="search" aria-label="Search units" value={search} onChange={e=>onSearch(e.target.value)} placeholder={'Search all '+units.length+' units…'}/></label><Button onClick={onReset} disabled={count===units.length}>Set new meters to 0</Button></div>
      <p>Existing meters keep their recorded history. Only new meters accept an opening reading. New meters default to 0; verify each actual opening reading before saving.</p>
      <div className="bs-meter-list bs-surface">
        {filtered.map(unit=>{
          const existing=configured.has(unit.id)
          const meters=service?.meters.filter(m=>m.unitId===unit.id)??[]
          return <div className="bs-meter-row" key={unit.id}>
            <div><div className="bs-service-title"><strong>{unit.name}</strong><Badge kind={existing?'good':'warn'} icon={existing?'check_circle':'add'}>{existing?'Configured':'New meter'}</Badge></div><p>{[unit.buildingName,unit.floorName].filter(Boolean).join(' · ')}</p>
              {existing&&<p>{meters.map(m=>m.serial).join(', ')||'Existing meter'} · History preserved</p>}</div>
            {existing?<div className="bs-existing-reading"><span>Latest {meters.length>1?'readings':'reading'}</span>{meters.length?meters.map(m=><strong key={m.id} title={m.serial}>{numberLabel(m.latestReading)}</strong>):<strong>Not recorded</strong>}</div>:
            <label className="bs-opening-input">Opening reading<input inputMode="decimal" aria-label={unit.name+' opening reading'} value={openingReadings[unit.id]??''} onChange={e=>onReading(unit.id,e.target.value)}/></label>}
          </div>
        })}
        {!filtered.length&&<p className="bs-no-match">{units.length?'No units match your search.':'This property has no units yet.'}</p>}
      </div>
    </div>
    <aside className="bs-surface bs-summary"><h3>Meter summary</h3><DataRows entries={ [['Property units',units.length+' units'],['Configured',count+' meters'],['To create',(units.length-count)+' meters']] }/></aside>
  </div>
}
export function ServiceReview({form,propertyName,units,service,openingReadings}:{form:ServiceFormState;propertyName?:string;units:ManagedBillingUnit[];service:ManagedBillingService|null;openingReadings:Record<string,string>}){
  const usage=form.billingMethod==='usage'
  const missing=usage?missingUnits(units,service):[]
  const changed=missing.filter(u=>Number(openingReadings[u.id])!==0)
  const existing=usage?units.length-missing.length:0
  return <div className="bs-review">
    <div className="bs-surface bs-review-info"><DataRows entries={[
      ['Service',form.name.trim()],['Rate',<Rate value={Number(form.rate)} method={form.billingMethod}/>],['Method',methodLabel(form.billingMethod)],
      ['Applicability',ruleLabel(form.applicability)+' · '+(form.isActive?'Active':'Inactive')],['Effective date',dateLabel(form.effectiveFrom)],['Property units',units.length+' units']
    ]}/></div>
    {usage&&<section className="bs-surface bs-review-info"><h3>Meter updates</h3><p><Icon name="add"/> <strong>{missing.length} meters to create</strong>{missing.length>0?' ('+missing.slice(0,8).map(u=>u.name).join(', ')+(missing.length>8?' and '+(missing.length-8)+' more':'')+')':''}</p>
      <p><Icon name="edit"/> <strong>{changed.length} opening {changed.length===1?'reading':'readings'} changed</strong>{changed.length>0?' ('+changed.slice(0,8).map(u=>u.name+' → '+numberLabel(Number(openingReadings[u.id]))).join(', ')+(changed.length>8?' and '+(changed.length-8)+' more':'')+')':''}</p>
      <p>{existing} existing configured {existing===1?'unit remains':'units remain'} unchanged, with their recorded meter history intact.</p></section>}
    <div className="bs-notice"><Icon name="check_circle"/><div><strong>Ready to save</strong><p>Saving {service?'updates':'creates'} {form.name.trim()}{propertyName?' for '+propertyName:''}{usage?' and creates '+missing.length+' new meters':''}, effective {dateLabel(form.effectiveFrom)}.</p></div></div>
  </div>
}
export default function BillingServicesPanel({propertyId,propertyName,effectiveFrom,effectiveDate,allowDateEdit=false,onChanged,initialData}:Props){
  const [data,setData]=useState(initialData??empty)
  const [viewDate,setViewDate]=useState(effectiveDate)
  const [revision,setRevision]=useState(0)
  const [loading,setLoading]=useState(!initialData)
  const [loadError,setLoadError]=useState('')
  const [saving,setSaving]=useState(false)
  const submitting=useRef(false)
  const [uncertain,setUncertain]=useState(false)
  const [error,setError]=useState('')
  const [success,setSuccess]=useState('')
  const [mode,setMode]=useState<Mode>({type:'closed'})
  const [stage,setStage]=useState<Stage>('form')
  const [form,setForm]=useState(defaults(effectiveFrom))
  const [openingReadings,setOpeningReadings]=useState<Record<string,string>>({})
  const [search,setSearch]=useState('')
  const selectedService=mode.type==='detail'||mode.type==='edit'?data.services.find(s=>s.id===mode.serviceId)??null:null
  const editService=mode.type==='edit'?selectedService:null
  const originalFocus=useRef<HTMLElement|null>(null)
  const editorRef=useRef<HTMLDivElement>(null)
  const editing=mode.type==='create'||mode.type==='edit'
  useEffect(()=>{
    let active=true
    setLoadError('')
    if(initialData&&revision===0&&viewDate===effectiveDate){setData(initialData);setLoading(false);return}
    setLoading(true)
    void fetchBillingServicesManagerData(propertyId,viewDate).then(value=>{if(active)setData(value)}).catch(e=>{if(active)setLoadError(errorMessage(e))}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
  },[propertyId,viewDate,revision,effectiveDate,initialData])
  useEffect(()=>{
    if(editing){
      const old=document.body.style.overflow
      document.body.style.overflow='hidden'
      editorRef.current?.focus()
      return()=>{document.body.style.overflow=old;originalFocus.current?.focus()}
    }
  },[editing])
  function openEditor(service?:ManagedBillingService,atMeters=false){
    originalFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    setSuccess('');setError('');setUncertain(false);setSearch('')
    const date=allowDateEdit?viewDate:effectiveFrom
    setForm(service?{name:service.name,billingMethod:service.billingMethod,applicability:service.applicability,isActive:service.isActive,rate:service.currentRate===null?'':String(service.currentRate),effectiveFrom:date}:defaults(date))
    setOpeningReadings(initialOpenings(data.units,service))
    setMode(service?{type:'edit',serviceId:service.id}:{type:'create'})
    setStage(atMeters&&service&&service.currentRate!==null?'meters':'form')
  }
  function close(){
    if(submitting.current||uncertain)return
    setMode({type:'closed'});setError('')
  }
  function goNext(){
    let issue=validateService(form)
    if(!issue&&stage==='meters')issue=validateOpenings(data.units,editService,openingReadings)
    if(issue){setError(issue);return}
    setError('')
    setStage(stage==='form'&&form.billingMethod==='usage'?'meters':'review')
  }
  function reloadRecords(){
    setMode({type:'closed'});setUncertain(false);setError('');setLoadError('');setRevision(v=>v+1)
  }
  async function save(){
    if(submitting.current||uncertain||!editing)return
    const invalid=validateService(form)||(form.billingMethod==='usage'?validateOpenings(data.units,editService,openingReadings):'')
    if(invalid){setError(invalid);return}
    const readings=openingPayload(form,data.units,editService,openingReadings)
    if(mode.type==='edit'&&!editService){setError('The service is no longer available. Reload records.');return}
    submitting.current=true;setSaving(true);setError('')
    let result:{serviceId:string;metersCreated:number;nonZeroOpenings:number}
    try{
      const input={propertyId,name:form.name.trim(),billingMethod:form.billingMethod,applicability:form.applicability,isActive:form.isActive,rate:Number(form.rate),effectiveFrom:form.effectiveFrom,openingReadings:readings}
      if(mode.type==='edit'&&editService)result=await updateBillingServiceConfiguration({...input,serviceId:editService.id})
      else result=await createBillingServiceConfiguration({...input,applicability:form.applicability==='off'?'mandatory':form.applicability})
    }catch(e){
      // Existing service writes use multiple requests. A response failure may
      // occur after some records were saved; never replay the mutation blindly.
      setError(errorMessage(e)+' The save may have been partially applied. Reload records before attempting another save.')
      setUncertain(true);setSaving(false);submitting.current=false
      return
    }
    setMode({type:'closed'})
    setSuccess(form.name.trim()+' saved'+(form.billingMethod==='usage'?' — '+result.metersCreated+' '+(result.metersCreated===1?'meter':'meters')+' created and '+result.nonZeroOpenings+' non-zero opening '+(result.nonZeroOpenings===1?'reading':'readings')+' recorded. Existing meter history unchanged.':'.'))
    if(allowDateEdit)setViewDate(form.effectiveFrom)
    setRevision(v=>v+1)
    try{await onChanged()}catch{setLoadError('Service saved, but the billing workspace could not refresh. Reload records before continuing.')}
    finally{setSaving(false);submitting.current=false}
  }
  const totalSteps=form.billingMethod==='usage'?3:2
  const step=stage==='form'?1:stage==='meters'?2:totalSteps
  const title=stage==='form'?(mode.type==='edit'?'Edit '+(selectedService?.name??'service'):'Add billing service'):stage==='meters'?'Opening meter readings':'Review billing service'
  return <div className="billing-services-stitch">
    {success&&<div className="bs-notice" role="status"><Icon name="check_circle"/>{success}</div>}
    {mode.type==='detail'&&selectedService&&!loading&&!loadError?
      <ServiceDetails service={selectedService} units={data.units} propertyName={propertyName} onBack={close} onEdit={()=>openEditor(selectedService)} onConfigure={()=>openEditor(selectedService,true)}/>:
      <>
        <div className="bs-heading"><div><h2>Billing services</h2><p>{propertyName?propertyName+' · ':''}{data.units.length} units · Configure flat fees and metered charges</p></div><Button primary disabled={loading||!!loadError||saving} onClick={()=>openEditor()}><Icon name="add"/> Add service</Button></div>
        {allowDateEdit&&<label className="bs-date-filter">Rates as of <input type="date" aria-label="Rates as of" value={viewDate} disabled={loading||saving||editing} onChange={e=>{if(e.target.value){setViewDate(e.target.value);setSuccess('');setMode({type:'closed'})}}}/></label>}
        {loading?<div className="bs-loading" aria-busy="true" role="status"><p><Icon name="progress_activity"/> Loading billing services…</p>{[0,1].map(n=><div className="bs-surface bs-skeleton" key={n}><i/><i/></div>)}</div>:
          loadError?<section className="bs-warning" role="alert"><Icon name="cloud_off"/><div><h3>Could not load billing services</h3><p>{loadError}</p><Button onClick={reloadRecords}><Icon name="refresh"/> Retry</Button></div></section>:
          data.services.length===0?<SurfaceState icon="tune" title="No services yet" description="Add flat fees like garbage or metered utilities like water so they are included in billing runs."><Button primary onClick={()=>openEditor()} disabled={saving}><Icon name="add"/> Add service</Button></SurfaceState>:
          <div className="bs-list">{data.services.map(service=><ServiceCard key={service.id} service={service} disabled={saving} onDetail={()=>{setMode({type:'detail',serviceId:service.id});setSuccess('')}} onEdit={()=>openEditor(service)}/>)}</div>}
      </>}
    {editing&&<div className="bs-overlay"><div className="bs-editor" ref={editorRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onKeyDown={e=>{
      if(e.key==='Escape'){e.preventDefault();close()}
      if(e.key==='Tab'&&editorRef.current){const controls=Array.from(editorRef.current.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),a[href]'))
        if(!controls.length)return;const first=controls[0],last=controls[controls.length-1]
        if(e.shiftKey&&(document.activeElement===first||document.activeElement===editorRef.current)){e.preventDefault();last.focus()}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
      }
    }}>
      <header className="bs-editor-header"><div><p>{mode.type==='edit'?selectedService?.name??'Edit service':'Add billing service'}{propertyName?' · '+propertyName:''} · Step {step} of {totalSteps}</p><h2>{title}</h2></div><button type="button" className="bs-close" aria-label="Close editor" disabled={saving||uncertain} onClick={close}><Icon name="close"/></button></header>
      <main className="bs-editor-body">
        {error&&<div className="bs-error" role="alert"><Icon name="warning"/><p>{error}</p></div>}
        {stage==='form'?<ServiceForm form={form} setForm={patch=>setForm(v=>({...v,...patch}))} editableDate={allowDateEdit} propertyName={propertyName} unitCount={data.units.length} allowOff={editService?.applicability==='off'}/>:
          stage==='meters'?<MeterSetup units={data.units} service={editService} openingReadings={openingReadings} search={search} onSearch={setSearch} onReading={(id,value)=>setOpeningReadings(v=>({...v,[id]:value}))} onReset={()=>setOpeningReadings(initialOpenings(data.units,editService))}/>:
          <ServiceReview form={form} propertyName={propertyName} units={data.units} service={editService} openingReadings={openingReadings}/>}
      </main>
      <footer className="bs-editor-footer">
        {uncertain?<Button primary onClick={reloadRecords}><Icon name="refresh"/> Reload records</Button>:<>
          <Button disabled={saving} onClick={()=>stage==='form'?close():setStage(stage==='review'&&form.billingMethod==='usage'?'meters':'form')}>{stage==='form'?'Cancel':stage==='review'?'Back to edit':'Back'}</Button>
          <Button primary disabled={saving} busy={saving} onClick={()=>stage==='review'?void save():goNext()}>{saving?<><Icon name="progress_activity"/> Saving…</>:stage==='review'?'Save billing service':stage==='meters'?'Review service':form.billingMethod==='usage'?'Continue to meters':'Review changes'}{stage!=='review'&&<Icon name="arrow_forward"/>}</Button>
        </>}
      </footer>
    </div></div>}
  </div>
}
