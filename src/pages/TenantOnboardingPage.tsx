import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  checkTenantUsername, createTenantWithLease, getTenantSetupOrganization,
  getTenantSetupBuildings, getTenantSetupFloors, getTenantSetupProperties, getTenantSetupUnits,
  type TenantOnboardingInput, type TenantOnboardingResult, type UnitOption,
} from '../lib/tenantLeases'
import { Icon, kenyaDate, money, dateLabel } from '../features/tenants/components/tenantUi'
import { normalizeResidentPhone, validateTenantIdentity, validateIdentification, validateEmergency, type OnboardingErrors } from '../features/tenants/data/tenantOnboardingValidation'
import { validateLeaseTerms, selectLeaseUnit, maskedResidentPhone, UNIT_CONFLICT_MESSAGE, DUPLICATE_MESSAGE } from '../features/tenants/data/tenantOnboardingFinal'
import { UnitCards, UnitStatusPill, type UnitConflict } from '../features/tenants/components/TenantOnboardingUnitCards'
import mark from '../assets/dwellio-mark.svg'
import '../features/tenants/tenant-onboarding.css'

type Step = 1 | 2 | 3 | 4 | 5 | 6
const steps = ['Identity','Identification','Emergency','Unit','Lease','Review']
const headings = [
  ['person_add','Who are we adding?','Enter the resident’s name, portal username and Kenyan mobile number. They will set their own password on first sign-in.'],
  ['badge','Identification','Record a valid identification number for the resident. No document upload is required.'],
  ['contact_phone','Emergency contact','Add a trusted person who can be reached in case of an emergency.'],
  ['door_front','Select a unit','Choose a vacant unit for the resident. The unit will only be reserved when registration is saved.'],
  ['description','Lease terms','Set proposed lease dates, rent and deposit. Terms remain a proposal until the resident accepts.'],
  ['fact_check','Review and confirm','Confirm the resident details, selected unit and proposed lease terms before generating one-time login details.'],
]
const nextLabels = ['Continue to identification','Continue to emergency contact','Continue to unit','Continue to lease','Continue to review','Create tenant & reserve unit']
const idTypes = {national_id:'National ID',passport:'Passport',other:'Other'} as const
const initialForm: TenantOnboardingInput = {
  username:'', tenant:{full_name:'',email:'',phone:'',identification_type:'national_id',identification_number:'',date_of_birth:''},
  emergency_contact:{full_name:'',relationship:'',phone:''},
  lease:{unit_id:'',start_date:'',end_date:'',rent_amount:0,deposit_amount:0,due_day:5,grace_period_days:0,billing_frequency:'monthly',notes:''},
}
const inUse = 'This username is already in use in this organisation. Choose another.'
function Brand(){return <div className="to-brand"><img src={mark} alt=""/><span>dwellio<i/></span></div>}
function Field({id,label,error,hint,children}:{id:string;label:string;error?:string;hint?:string;children:ReactNode}){
  return <div className={`to-field${error?' to-invalid':''}`}><label htmlFor={id}>{label}</label>{children}
    {error?<p id={id+'-help'} className="to-field-error" role="alert"><Icon name="error"/>{error}</p>:hint?<p id={id+'-help'} className="to-hint">{hint}</p>:null}</div>
}
function Row({label,value,invalid=false}:{label:string;value:ReactNode;invalid?:boolean}){
  return <div className="to-row"><dt>{label}</dt><dd className={invalid?'to-field-error':''}>{value}</dd></div>
}
function useOptions<T>(id:string,load:(id:string)=>Promise<T[]>,revision:number){
  const [state,setState]=useState<{key:string;items:T[];loading:boolean;error:boolean}>({key:'',items:[],loading:false,error:false})
  useEffect(()=>{
    if(!id)return
    let active=true
    setState({key:id,items:[],loading:true,error:false})
    load(id).then(items=>{if(active)setState({key:id,items,loading:false,error:false})}).catch(()=>{if(active)setState({key:id,items:[],loading:false,error:true})})
    return ()=>{active=false}
  },[id,load,revision])
  return {...(id && state.key===id?state:{items:[] as T[],loading:!!id,error:false}), replace:(items:T[])=>setState({key:id,items,loading:false,error:false})}
}
function leaseTerm(form:TenantOnboardingInput){
  const {start_date,end_date}=form.lease
  return start_date&&end_date?`${dateLabel(start_date)} – ${dateLabel(end_date)}`:'Pending'
}
export function TenantSummary({form,org,step,errors,location,conflict}:{form:TenantOnboardingInput;org:{name:string;slug:string}|null;step:Step;errors:OnboardingErrors;location:string;conflict?:UnitConflict|null}){
  const invalid=Object.keys(errors).length
  return <aside className="to-summary" aria-label="New tenant summary">
    <div><p className="to-hint">New tenant summary</p><h2>{form.tenant.full_name.trim()||'New tenant'}</h2><p className="to-org-name">{org?.name||'Your organisation'}</p></div>
    <dl>
      <Row label="Portal username" value={errors.username?'Needs change':form.username.trim().toLowerCase()||'Pending'} invalid={!!errors.username}/>
      {conflict ? <><Row label="Conflict" value={`Unit ${conflict.name} unavailable`} invalid/><Row label="Form state" value="All fields preserved"/></> : <>
      {step<=4&&<>
        <Row label="Phone" value={errors.phone?'Incomplete':form.tenant.phone||'Pending'} invalid={!!errors.phone}/>
        <Row label="Identification" value={step>2?`${idTypes[form.tenant.identification_type]} recorded`:step===1?'Next step':'Pending'}/>
        <Row label="Emergency contact" value={step>3?`${form.emergency_contact.full_name} · ${form.emergency_contact.relationship}`:'Pending'}/>
      </>}
      <Row label={step<4?'Unit & lease':'Selected unit'} value={location||(step<4?'Pending':'None selected')}/>
      {step===5&&(invalid?<Row label="Validation" value={`${invalid} field${invalid===1?'':'s'} need attention`} invalid/>:<>
        <Row label="Term" value={leaseTerm(form)}/><Row label="Monthly rent" value={money(form.lease.rent_amount)}/><Row label="Deposit" value={money(form.lease.deposit_amount)}/><Row label="Proposal status" value="Awaiting tenant after save"/>
      </>)}
      {step===6&&<Row label="Billing" value="Starts after acceptance"/>}
      </>}
    </dl>
    {step<4&&<div className="to-note">Share the organisation code <strong>{org?.slug||'provided on completion'}</strong> and username <strong>{form.username.trim().toLowerCase()||'once chosen'}</strong> once registration is complete.</div>}
  </aside>
}

function ReviewDetails({form,propertyPath,unitName,conflict}:{form:TenantOnboardingInput;propertyPath:string;unitName:string;conflict?:UnitConflict|null}){
  return <dl className="to-review to-review-divided">
    <Row label="Resident" value={form.tenant.full_name}/>
    {!conflict&&<Row label="Email (optional)" value={form.tenant.email||'Not provided'}/>}
    <Row label="Portal username" value={form.username}/>
    <Row label="Phone number" value={maskedResidentPhone(form.tenant.phone)}/>
    <Row label="Property & location" value={propertyPath}/>
    <Row label={conflict?'Unit (conflict)':'Unit'} value={`Unit ${unitName}`} invalid={!!conflict}/>
    <Row label="Lease dates" value={leaseTerm(form)}/>
    <Row label="Monthly rent" value={money(form.lease.rent_amount)}/>
    <Row label="Security deposit" value={money(form.lease.deposit_amount)}/>
    {!conflict&&<><Row label="Billing" value={form.lease.billing_frequency+' · Day '+form.lease.due_day}/><Row label="Grace period" value={form.lease.grace_period_days+' days'}/>
    {form.lease.notes&&<Row label="Notes" value={form.lease.notes}/>}
    <Row label="Initial status after save" value={<UnitStatusPill label="Reserved · Awaiting acceptance" icon="schedule" tone="warning"/>}/></>}
  </dl>
}
export function TenantCredentialHandoff({receipt,form,unitName,propertyName,orgName,onDone}:{receipt:TenantOnboardingResult;form:TenantOnboardingInput;unitName:string;propertyName:string;orgName?:string;onDone:()=>void}){
  const [passwordVisible,setPasswordVisible]=useState(false)
  const [copied,setCopied]=useState(false)
  const [copyStatus,setCopyStatus]=useState('')
  async function copyCredentials(){
    try{await navigator.clipboard.writeText(`Organisation code: ${receipt.organization_code}\nUsername: ${receipt.username}\nTemporary password: ${receipt.temporary_password}`);setCopied(true);setCopyStatus('Copied to clipboard. Share privately with the tenant.')}
    catch{setCopied(false);setCopyStatus('Could not copy. Reveal the password and copy the details manually.')}
  }
  return <main className="to-shell">
    <div className="to-layout to-handoff-layout"><section className="to-left"><div className="to-header"><Brand/><span className="to-org-pill">New tenant · {orgName||'Your organisation'}</span></div>
      <div className="to-heading"><span className="to-heading-icon to-success-icon"><Icon name="check_circle"/></span><div><h1>Tenant created</h1><UnitStatusPill label="Unit reserved · Awaiting acceptance" icon="schedule" tone="warning"/>
        <p>{copied?`${form.tenant.full_name}’s login details are copied to your clipboard. Share them in a private message, then select Done.`:`Unit ${unitName} at ${propertyName} is reserved for ${form.tenant.full_name}. Share the login details privately so they can accept the lease.`}</p></div></div>
      <section className="to-card to-handoff"><div className="to-handoff-title"><h2>One-time login details</h2><UnitStatusPill label="Shown once" icon="visibility_off" tone="neutral"/></div>
        <dl className="to-credential-list">
          <Row label="Organisation code" value={receipt.organization_code}/><Row label="Username" value={receipt.username}/>
          <Row label="Temporary password" value={<span className="to-secret-item"><span className={passwordVisible?'to-secret-visible':'to-secret-masked'}>{passwordVisible?receipt.temporary_password:'•••• •••• ••••'}</span><button type="button" className="to-link to-reveal" aria-pressed={passwordVisible} onClick={()=>setPasswordVisible(v=>!v)}><Icon name={passwordVisible?'visibility_off':'visibility'}/>{passwordVisible?'Hide':'Reveal'}</button></span>}/>
        </dl>
        <div className="to-copy-row"><button type="button" className={`to-secondary${copied?' to-copied':''}`} onClick={()=>void copyCredentials()}><Icon name={copied?'check_circle':'content_copy'}/>{copied?'Copied to clipboard':'Copy login details'}</button><span className="to-hint">No email or SMS is sent automatically.</span></div>
        {copyStatus&&<p role="status" className="to-hint">{copyStatus}</p>}
        <div role="note" className="to-warning"><Icon name="warning"/><div><strong>Temporary password disappears when you leave this page</strong><p>Share these details privately. {form.tenant.full_name} must choose a new password or PIN at first sign-in.</p></div></div>
        <div className="to-actions to-done"><button type="button" className="to-primary" onClick={()=>{setPasswordVisible(false);onDone()}}>Done<Icon name="check"/></button></div>
      </section></section><aside className="to-summary" aria-label="Reserved tenancy summary"><div><p className="to-hint">Reserved tenancy</p><h2>{form.tenant.full_name}</h2><p className="to-org-name">{propertyName} · Unit {unitName}</p></div><dl><Row label="Unit status" value={<UnitStatusPill label="Reserved" icon="schedule" tone="warning"/>}/><Row label="Lease proposal" value={leaseTerm(form)}/><Row label="Monthly rent" value={money(form.lease.rent_amount)}/><Row label="Billing" value="Starts on acceptance"/></dl></aside></div>
      <footer>By Meridian Software and Innovations</footer></main>
}

export default function TenantOnboardingPage({organizationId,onComplete,onCancel}:{organizationId:string;onComplete:()=>void;onCancel:()=>void}){
  const [step,setStep]=useState<Step>(1)
  const [form,setForm]=useState<TenantOnboardingInput>(initialForm)
  const [org,setOrg]=useState<{name:string;slug:string}|null>(null)
  const [errors,setErrors]=useState<OnboardingErrors>({})
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [unitConflict,setUnitConflict]=useState<UnitConflict|null>(null)
  const [reviewConflict,setReviewConflict]=useState<UnitConflict|null>(null)
  const [preserveTerms,setPreserveTerms]=useState(false)
  const [unitRevision,setUnitRevision]=useState(0)
  const lock=useRef(false)
  const [receipt,setReceipt]=useState<TenantOnboardingResult|null>(null)
  const [propertyId,setPropertyId]=useState('')
  const [buildingId,setBuildingId]=useState('')
  const [floorId,setFloorId]=useState('')
  const [revision,setRevision]=useState(0)
  const properties=useOptions(organizationId,getTenantSetupProperties,revision)
  const buildings=useOptions(propertyId,getTenantSetupBuildings,revision)
  const floors=useOptions(buildingId,getTenantSetupFloors,revision)
  const units=useOptions(floorId,getTenantSetupUnits,revision+unitRevision)
  const lastSelected=useRef<UnitOption|null>(null)
  const selectedUnit=units.items.find(u=>u.id===form.lease.unit_id)
  const propertyName=properties.items.find(x=>x.id===propertyId)?.name||''
  const buildingName=buildings.items.find(x=>x.id===buildingId)?.name||''
  const floorName=floors.items.find(x=>x.id===floorId)?.name||''
  const propertyPath=[propertyName,buildingName,floorName].filter(Boolean).join(' · ')
  const unitName=selectedUnit?.name||reviewConflict?.name||unitConflict?.name||''
  const location=selectedUnit?[propertyName,selectedUnit.name].filter(Boolean).join(' · '):''
  const selectable=selectedUnit?.status==='vacant' && selectedUnit.id!==unitConflict?.id
  const options=[properties,buildings,floors,units], loading=options.some(o=>o.loading), optionError=options.some(o=>o.error)
  useEffect(()=>{let active=true;getTenantSetupOrganization(organizationId).then(data=>{if(active)setOrg(data)}).catch(()=>{if(active)setOrg(null)});return()=>{active=false}},[organizationId])
  function clear(key:string){setErrors(prev=>{const next={...prev};delete next[key];return next});setError('')}
  function tenant<K extends keyof TenantOnboardingInput['tenant']>(key:K,value:TenantOnboardingInput['tenant'][K]){setForm(p=>({...p,tenant:{...p.tenant,[key]:value}}));clear(key)}
  function contact<K extends keyof TenantOnboardingInput['emergency_contact']>(key:K,value:TenantOnboardingInput['emergency_contact'][K]){setForm(p=>({...p,emergency_contact:{...p.emergency_contact,[key]:value}}));clear(key==='full_name'?'contact_name':key==='phone'?'contact_phone':key)}
  function lease<K extends keyof TenantOnboardingInput['lease']>(key:K,value:TenantOnboardingInput['lease'][K]){setForm(p=>({...p,lease:{...p.lease,[key]:value}}));clear(key)}
  function go(next:Step){setStep(next);setErrors({});setError('');window.scrollTo({top:0,behavior:'instant'})}
  // A refresh or return from lease terms may reveal a unit taken by someone else.
  useEffect(()=>{
    if(step!==4||loading||optionError||!form.lease.unit_id)return
    if(selectedUnit?.status==='vacant'&&selectedUnit.id!==unitConflict?.id)return
    const former=selectedUnit||lastSelected.current
    if(former&&former.id===form.lease.unit_id)setUnitConflict({id:former.id,name:former.name,location:propertyPath,status:selectedUnit?.status})
    setForm(p=>({...p,lease:{...p.lease,unit_id:''}}))
  },[step,loading,optionError,form.lease.unit_id,selectedUnit,unitConflict?.id,propertyPath])
  function chooseUnit(unit:UnitOption){
    if(unit.status!=='vacant'||unit.id===unitConflict?.id)return
    lastSelected.current=unit
    setForm(p=>({...p,lease:selectLeaseUnit(p.lease,unit,preserveTerms)}));setError('')
  }
  function changeLocation(property:string,building='',floor=''){
    setPropertyId(property);setBuildingId(building);setFloorId(floor);lease('unit_id','');setUnitConflict(null)
  }
  function recoverConflict(){
    if(!reviewConflict)return
    setUnitConflict(reviewConflict);setReviewConflict(null);lease('unit_id','');setPreserveTerms(true);setUnitRevision(n=>n+1);go(4)
  }
  function back(){
    if(step===6&&reviewConflict){recoverConflict();return}
    if(step===5)setUnitRevision(n=>n+1)
    go((step-1) as Step)
  }
  function conflictFor(unit:UnitOption,status?:string):UnitConflict{return {id:unit.id,name:unit.name,location:propertyPath,status}}
  async function refreshSelection(){
    const former=selectedUnit
    const current=await getTenantSetupUnits(floorId)
    units.replace(current)
    const match=current.find(x=>x.id===form.lease.unit_id)
    return {former,match}
  }
  function attrs(id:string,hint=false){return {id, 'aria-invalid':!!errors[id], 'aria-describedby':errors[id]||hint?id+'-help':undefined}}
  async function advance(){
    if(lock.current||receipt)return
    lock.current=true;setError('')
    try {
      if(step===1){
        const issues=validateTenantIdentity(form)
        if(!issues.username){
          setBusy(true)
          try {if(!await checkTenantUsername(organizationId,form.username))issues.username=inUse}
          catch {setError('Could not check username availability. Check your connection and try again.');setErrors(issues);return}
        }
        setErrors(issues);if(Object.keys(issues).length)return
        setForm(p=>({...p,username:p.username.trim().toLowerCase(),tenant:{...p.tenant,full_name:p.tenant.full_name.trim(),email:p.tenant.email.trim(),phone:normalizeResidentPhone(p.tenant.phone)!}}))
      } else if(step===2){
        const issues=validateIdentification(form,kenyaDate());setErrors(issues);if(Object.keys(issues).length)return
      } else if(step===3){
        const issues=validateEmergency(form);setErrors(issues);if(Object.keys(issues).length)return
        setForm(p=>({...p,emergency_contact:{...p.emergency_contact,full_name:p.emergency_contact.full_name.trim(),phone:normalizeResidentPhone(p.emergency_contact.phone)!}}))
      } else if(step===4){
        if(loading||optionError||!propertyId||!buildingId||!floorId||!selectable){setError('Select a vacant unit from the property, building and floor.');return}
        setBusy(true)
        try {
          const {former,match}=await refreshSelection()
          if(match?.status!=='vacant'){
            if(former)setUnitConflict(conflictFor(former,match?.status))
            lease('unit_id','');return
          }
        } catch {setError('Could not verify unit availability. Check your connection and try again.');return}
        setUnitConflict(null)
      } else if(step===5){
        const issues=validateLeaseTerms(form.lease,kenyaDate());setErrors(issues);if(Object.keys(issues).length)return
        setPreserveTerms(true)
      } else {
        if(reviewConflict)return
        const issues=validateLeaseTerms(form.lease,kenyaDate())
        if(Object.keys(issues).length){go(5);setErrors(issues);return}
        setBusy(true)
        try {
          const result=await createTenantWithLease(organizationId,form)
          setReceipt(result)
        }
        catch(e){
          const message=e instanceof Error?e.message:'Unable to create tenant. Please try again.'
          if(message===UNIT_CONFLICT_MESSAGE||message===DUPLICATE_MESSAGE){
            // The existing atomic onboarding RPC rejects non-vacant units. For an ambiguous
            // uniqueness error, verify the unit and username instead of mislabelling an email conflict.
            let status:string|undefined, unavailable=message===UNIT_CONFLICT_MESSAGE
            if(selectedUnit){
              try{const current=await getTenantSetupUnits(floorId);const unit=current.find(x=>x.id===selectedUnit.id);status=unit?.status;unavailable=unavailable||status!=='vacant'}catch{/* retain authoritative RPC conflict, if any */}
              if(unavailable){setReviewConflict(conflictFor(selectedUnit,status));return}
            }
            if(message===DUPLICATE_MESSAGE){
              try{if(!await checkTenantUsername(organizationId,form.username)){go(1);setErrors({username:inUse});return}}catch{/* preserve original error */}
            }
          }
          setError(message)
        }
        return
      }
      go((step+1) as Step)
    } finally {lock.current=false;setBusy(false)}
  }
  const selectOptions=(id:string,label:string,value:string,items:{id:string;name:string;status?:string}[],change:(value:string)=>void,disabled=false)=>
    <Field id={id} label={label}><select id={id} value={value} onChange={e=>change(e.target.value)} disabled={disabled}><option value="">Select {label.toLowerCase()}</option>{items.map(item=><option key={item.id} value={item.id} disabled={item.status!==undefined&&item.status!=='vacant'}>{item.name}{item.status&&item.status!=='vacant'?` — ${item.status}`:''}</option>)}</select></Field>
  if(receipt)return <TenantCredentialHandoff receipt={receipt} form={form} unitName={unitName} propertyName={propertyName} orgName={org?.name} onDone={()=>{setReceipt(null);onComplete()}}/>
  return <main className={`to-shell to-stage-${step}`}>
    <div className="to-layout"><section className="to-left" aria-label={steps[step-1]}>
      <div className="to-header"><Brand/><span className="to-org-pill">New tenant · {org?.name||'Your organisation'}</span><div className="to-mobile-progress"><span>Step {step} of 6</span><div className="to-track" aria-hidden="true">{steps.map((s,i)=><i key={s} className={i<step?'complete':''}/>)}</div></div><button className="to-cancel" type="button" disabled={busy} onClick={onCancel}>Cancel</button></div>
      {step>=4&&<div className="to-mobile-context"><span>New tenant · {org?.name||'Your organisation'}</span><button type="button" disabled={busy} onClick={onCancel}>Cancel</button></div>}
      <nav className="to-progress" aria-label="Registration progress"><div className="to-progress-line"><strong>Step {step} of 6</strong><span>No tenant sign-in required on this device</span></div><div className="to-track" role="progressbar" aria-label="Registration progress" aria-valuemin={1} aria-valuemax={6} aria-valuenow={step}>{steps.map((s,i)=><i key={s} className={i<step?'complete':''}/>)}</div><div className="to-step-labels">{steps.map((s,i)=><span key={s} aria-current={i===step-1?'step':undefined}>{i+1}. {s}</span>)}</div></nav>
      {!reviewConflict&&<div className="to-heading"><span className="to-heading-icon"><Icon name={headings[step-1][0]}/></span><div><h1>{headings[step-1][1]}</h1><p>{step===5&&Object.keys(errors).length?'Fix the highlighted lease values below before continuing to review.':step===4?`Choose the property, building, floor and vacant unit for ${form.tenant.full_name}. The unit is reserved only after you save.`:step===5?`Set the proposed lease dates, rent and deposit for Unit ${unitName}. These terms remain a proposal until ${form.tenant.full_name} accepts.`:headings[step-1][2]}</p></div></div>}
      <form className="to-card" noValidate onSubmit={e=>{e.preventDefault();void advance()}}>
        <fieldset disabled={busy} className="to-fields">
        {step===1&&<>
          <Field id="full_name" label="Full name" error={errors.full_name}><input {...attrs('full_name')} autoComplete="off" value={form.tenant.full_name} onChange={e=>tenant('full_name',e.target.value)} placeholder="e.g. Amina Njeri" maxLength={150}/></Field>
          <Field id="email" label="Email (optional)" error={errors.email} hint="Used only for rent notices if the resident has an email address."><input {...attrs('email',true)} type="email" autoComplete="off" value={form.tenant.email} onChange={e=>tenant('email',e.target.value)} placeholder="amina.njeri@mail.ke" maxLength={320}/></Field>
          <Field id="username" label="Portal username" error={errors.username} hint="For tenant portal login. Use 3–64 characters with letters, numbers, dots, underscores or hyphens."><input {...attrs('username',true)} autoComplete="off" autoCapitalize="none" spellCheck={false} value={form.username} onChange={e=>{setForm(p=>({...p,username:e.target.value}));clear('username')}} placeholder="amina.n" maxLength={64}/></Field>
          <Field id="phone" label="Kenyan phone" error={errors.phone} hint="Kenyan mobile format (+254 7XX XXX XXX or 07XX XXX XXX)."><input {...attrs('phone',true)} type="tel" autoComplete="off" value={form.tenant.phone} onChange={e=>tenant('phone',e.target.value)} placeholder="+254 712 345 218"/></Field>
        </>}
        {step===2&&<>
          <fieldset className="to-radio-field"><legend>Identification type</legend><div className="to-radio-grid">{Object.entries(idTypes).map(([value,label])=><label className={form.tenant.identification_type===value?'selected':''} key={value}><input type="radio" name="identification_type" value={value} checked={form.tenant.identification_type===value} onChange={()=>tenant('identification_type',value as keyof typeof idTypes)}/>{label}</label>)}</div></fieldset>
          <Field id="identification_number" label="Identification number" error={errors.identification_number} hint="Enter the number as shown on the identification document."><input {...attrs('identification_number',true)} autoComplete="off" value={form.tenant.identification_number} onChange={e=>tenant('identification_number',e.target.value)} maxLength={80}/></Field>
          <Field id="date_of_birth" label="Date of birth (optional)" error={errors.date_of_birth}><input {...attrs('date_of_birth')} type="date" max={kenyaDate()} value={form.tenant.date_of_birth} onChange={e=>tenant('date_of_birth',e.target.value)}/></Field>
        </>}
        {step===3&&<>
          <div className="to-warning"><Icon name="info"/><span>Another person’s details — do not enter {form.tenant.full_name.trim()||'the resident'}’s own phone number here.</span></div>
          <Field id="contact_name" label="Contact’s full name" error={errors.contact_name}><input {...attrs('contact_name')} autoComplete="off" value={form.emergency_contact.full_name} maxLength={150} onChange={e=>contact('full_name',e.target.value)}/></Field>
          <Field id="relationship" label={`Relationship to ${form.tenant.full_name.trim()||'the resident'}`} error={errors.relationship}><select {...attrs('relationship')} value={form.emergency_contact.relationship} onChange={e=>contact('relationship',e.target.value)}><option value="">Select relationship</option>{['Brother','Sister','Parent','Spouse','Other'].map(x=><option key={x}>{x}</option>)}</select></Field>
          <Field id="contact_phone" label="Contact’s phone number" error={errors.contact_phone} hint="Kenyan mobile format (+254 7XX XXX XXX or 07XX XXX XXX)."><input {...attrs('contact_phone',true)} type="tel" autoComplete="off" value={form.emergency_contact.phone} onChange={e=>contact('phone',e.target.value)}/></Field>
        </>}
        {step===4&&<>
          <div className="to-location-grid">
            {selectOptions('property','Property',propertyId,properties.items,id=>changeLocation(id),properties.loading)}
            {selectOptions('building','Building',buildingId,buildings.items,id=>changeLocation(propertyId,id),!propertyId||buildings.loading)}
            {selectOptions('floor','Floor',floorId,floors.items,id=>changeLocation(propertyId,buildingId,id),!buildingId||floors.loading)}
          </div>
          {loading&&<p role="status" className="to-hint">Loading available options…</p>}
          {optionError&&<div role="alert" className="to-warning">Could not load available options. <button type="button" className="to-link" onClick={()=>setRevision(n=>n+1)}>Retry</button></div>}
          {!loading&&!optionError&&(!properties.items.length||(propertyId&&!buildings.items.length)||(buildingId&&!floors.items.length))&&<p className="to-note">No units are available in this selection. Choose another location or add units in Properties.</p>}
          {!loading&&!optionError&&floorId&&<UnitCards propertyId={propertyId} propertyName={propertyName} buildingName={buildingName} floorId={floorId} floorName={floorName} items={units.items} selectedId={form.lease.unit_id} conflict={unitConflict} onSelect={chooseUnit} onAlternative={(b,f)=>changeLocation(propertyId,b,f)} onRefresh={()=>setUnitRevision(n=>n+1)}/>}
          {preserveTerms&&<p className="to-note">Your previous lease terms are preserved. Review the rent for the replacement unit before saving.</p>}
        </>}
        {step===5&&<>
          <div className="to-lease-grid">{(['start_date','end_date'] as const).map((key,i)=><Field key={key} id={key} label={i?'Lease end date':'Lease start date'} error={errors[key]}><input {...attrs(key)} type="date" value={form.lease[key]} onChange={e=>{setPreserveTerms(true);lease(key,e.target.value)}}/></Field>)}</div>
          {([
            [['rent_amount','Rent amount (KSh)',0,undefined,'Must be greater than zero.'],['deposit_amount','Security deposit (KSh)',0,undefined,'Zero or positive amount.']],
            [['due_day','Rent due day of month',1,31,'Day 1 to 31.'],['grace_period_days','Grace period (days)',0,90,'0 to 90 days after due date.']]
          ] as const).map((pair,i)=><div className="to-lease-grid" key={i}>{pair.map(([key,label,min,max,hint])=><Field key={key} id={key} label={label} error={errors[key]} hint={hint}><input {...attrs(key,true)} type="number" min={min} max={max} step={key.endsWith('_amount')?'0.01':'1'} value={Number.isFinite(form.lease[key])?form.lease[key]:''} onChange={e=>{setPreserveTerms(true);lease(key,e.target.value===''?NaN:Number(e.target.value))}}/></Field>)}</div>)}
          <fieldset className="to-radio-field"><legend>Billing frequency</legend><div className="to-radio-grid to-frequency-grid">{(['monthly','quarterly','yearly'] as const).map(x=><label key={x} className={form.lease.billing_frequency===x?'selected':''}><input type="radio" name="billing_frequency" value={x} checked={form.lease.billing_frequency===x} onChange={()=>{setPreserveTerms(true);lease('billing_frequency',x)}}/>{x[0].toUpperCase()+x.slice(1)}</label>)}</div></fieldset>
          <Field id="notes" label="Lease notes (optional)" error={errors.notes}><textarea {...attrs('notes')} value={form.lease.notes} onChange={e=>{setPreserveTerms(true);lease('notes',e.target.value)}} placeholder="Any lease notes" maxLength={2000}/></Field>
        </>}
        {step===6&&reviewConflict&&<>
          <div className="to-error to-save-conflict" role="alert"><Icon name="error"/><div><strong>Could not save — Unit {reviewConflict.name} is no longer vacant</strong><p>The unit became unavailable while you were reviewing. All identity, identification, emergency contact and lease entries are preserved.</p><button type="button" className="to-secondary" onClick={recoverConflict}><Icon name="door_front"/>Change unit (Step 4)</button></div></div>
          <h2 className="to-review-title">Preserved registration</h2><ReviewDetails form={form} propertyPath={reviewConflict.location} unitName={reviewConflict.name} conflict={reviewConflict}/>
        </>}
        {step===6&&!reviewConflict&&<>
          <ReviewDetails form={form} propertyPath={propertyPath} unitName={unitName}/>
          <div className="to-note to-review-note"><Icon name="info"/><p>Reserving Unit {unitName} holds it for {form.tenant.full_name} and <strong>does not start active billing.</strong> Monthly rent cycles and utility charges begin only after the tenant accepts the proposal and the lease becomes active.</p></div>
        </>}
        </fieldset>
        {error&&<div role="alert" className="to-error"><Icon name="error"/>{error}</div>}
        <div className={`to-actions${step===6?' to-review-actions':''}`}>
          <button type="button" disabled={busy} className={`to-secondary${step===1?' to-first-cancel':''}`} onClick={()=>step===1?onCancel():back()}>{step>1&&<Icon name="arrow_back"/>}{step===1?'Cancel':step===6?(reviewConflict?'Back to units':'Back to lease terms'):'Back'}</button>
          {step===6&&<button type="button" disabled={busy} className="to-cancel-inline" onClick={onCancel}>Cancel</button>}
          <button className="to-primary" type={reviewConflict?'button':'submit'} onClick={reviewConflict?recoverConflict:undefined} disabled={busy||(step===4&&(loading||optionError||!selectable))}>
            {busy?(step===1?'Checking username…':step===4?'Checking availability…':'Creating tenant…'):reviewConflict?'Choose another unit':step===4&&unitConflict&&selectedUnit?`Continue with ${selectedUnit.name}`:nextLabels[step-1]}
            <Icon name={busy?'progress_activity':step===6&&!reviewConflict?'person_add':'arrow_forward'} className={busy?'to-spin':''}/>
          </button>
        </div>
      </form>
      <button type="button" className="to-mobile-cancel" disabled={busy} onClick={onCancel}>Cancel registration</button>
    </section><TenantSummary form={form} org={org} step={step} errors={errors} location={location} conflict={reviewConflict}/></div>
    <footer>By Meridian Software and Innovations</footer>
  </main>
}
