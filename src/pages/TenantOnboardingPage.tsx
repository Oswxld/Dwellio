import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  checkTenantUsername, createTenantWithLease, getTenantSetupOrganization,
  getTenantSetupBuildings, getTenantSetupFloors, getTenantSetupProperties, getTenantSetupUnits,
  type TenantOnboardingInput, type TenantOnboardingResult,
} from '../lib/tenantLeases'
import { Icon, kenyaDate, money } from '../features/tenants/components/tenantUi'
import { normalizeResidentPhone, validateTenantIdentity, validateIdentification, validateEmergency, type OnboardingErrors } from '../features/tenants/data/tenantOnboardingValidation'
import mark from '../assets/dwellio-mark.svg'
import '../features/tenants/tenant-onboarding.css'

type Step = 1 | 2 | 3 | 4 | 5 | 6
const steps = ['Identity','Identification','Emergency','Unit','Lease','Review']
const headings = [
  ['person_add','Who are we adding?','Enter the resident’s name, portal username and Kenyan mobile number. They will set their own password on first sign-in.'],
  ['badge','Identification','Record a valid identification number for the resident. No document upload is required.'],
  ['contact_phone','Emergency contact','Add a trusted person who can be reached in case of an emergency.'],
  ['door_front','Assign a unit','Choose a vacant unit for the resident.'],
  ['description','Set the lease terms.','Create a lease proposal that waits for tenant acceptance before billing begins.'],
  ['fact_check','Review before sending.','Dwellio will create the tenant and pending acceptance lease in one transaction.'],
]
const nextLabels = ['Continue to identification','Continue to emergency contact','Continue to unit','Continue to lease','Review tenant','Create tenant & lease']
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
  return id && state.key===id?state:{items:[] as T[],loading:!!id,error:false}
}
export function TenantSummary({form,org,step,errors,location}:{form:TenantOnboardingInput;org:{name:string;slug:string}|null;step:Step;errors:OnboardingErrors;location:string}){
  return <aside className="to-summary" aria-label="New tenant summary">
    <div><p className="to-hint">New tenant summary</p><h2>{form.tenant.full_name.trim()||'New tenant'}</h2><p className="to-org-name">{org?.name||'Your organisation'}</p></div>
    <dl>
      <Row label="Portal username" value={errors.username?'Needs change':form.username.trim().toLowerCase()||'Pending'} invalid={!!errors.username}/>
      <Row label="Phone" value={errors.phone?'Incomplete':form.tenant.phone||'Pending'} invalid={!!errors.phone}/>
      <Row label="Identification" value={step>2?`${idTypes[form.tenant.identification_type]} recorded`:step===1?'Next step':'Pending'}/>
      <Row label="Emergency contact" value={step>3?`${form.emergency_contact.full_name} · ${form.emergency_contact.relationship}`:'Pending'}/>
      <Row label="Unit & lease" value={location?location:'Pending'}/>
      {step>5&&<Row label="Agreed rent" value={money(form.lease.rent_amount)}/>}
    </dl>
    <div className="to-note">Share the organisation code <strong>{org?.slug||'provided on completion'}</strong> and username <strong>{form.username.trim().toLowerCase()||'once chosen'}</strong> once registration is complete.</div>
  </aside>
}

export default function TenantOnboardingPage({organizationId,onComplete,onCancel}:{organizationId:string;onComplete:()=>void;onCancel:()=>void}){
  const [step,setStep]=useState<Step>(1)
  const [form,setForm]=useState<TenantOnboardingInput>(initialForm)
  const [org,setOrg]=useState<{name:string;slug:string}|null>(null)
  const [errors,setErrors]=useState<OnboardingErrors>({})
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const lock=useRef(false)
  const [receipt,setReceipt]=useState<TenantOnboardingResult|null>(null)
  const [copyStatus,setCopyStatus]=useState('')
  const [propertyId,setPropertyId]=useState('')
  const [buildingId,setBuildingId]=useState('')
  const [floorId,setFloorId]=useState('')
  const [revision,setRevision]=useState(0)
  const properties=useOptions(organizationId,getTenantSetupProperties,revision)
  const buildings=useOptions(propertyId,getTenantSetupBuildings,revision)
  const floors=useOptions(buildingId,getTenantSetupFloors,revision)
  const units=useOptions(floorId,getTenantSetupUnits,revision)
  const selectedUnit=units.items.find(u=>u.id===form.lease.unit_id)
  const location=selectedUnit?[properties.items.find(x=>x.id===propertyId)?.name,buildings.items.find(x=>x.id===buildingId)?.name,floors.items.find(x=>x.id===floorId)?.name,selectedUnit.name].filter(Boolean).join(' / '):''
  const options=[properties,buildings,floors,units], loading=options.some(o=>o.loading), optionError=options.some(o=>o.error)
  useEffect(()=>{let active=true;getTenantSetupOrganization(organizationId).then(data=>{if(active)setOrg(data)}).catch(()=>{if(active)setOrg(null)});return()=>{active=false}},[organizationId])
  function clear(key:string){setErrors(prev=>{const next={...prev};delete next[key];return next});setError('')}
  function tenant<K extends keyof TenantOnboardingInput['tenant']>(key:K,value:TenantOnboardingInput['tenant'][K]){setForm(p=>({...p,tenant:{...p.tenant,[key]:value}}));clear(key)}
  function contact<K extends keyof TenantOnboardingInput['emergency_contact']>(key:K,value:TenantOnboardingInput['emergency_contact'][K]){setForm(p=>({...p,emergency_contact:{...p.emergency_contact,[key]:value}}));clear(key==='full_name'?'contact_name':key==='phone'?'contact_phone':key)}
  function lease<K extends keyof TenantOnboardingInput['lease']>(key:K,value:TenantOnboardingInput['lease'][K]){setForm(p=>({...p,lease:{...p.lease,[key]:value}}));clear(key)}
  function go(next:Step){setStep(next);setErrors({});setError('');window.scrollTo({top:0,behavior:'instant'})}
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
        if(loading||optionError||!propertyId||!buildingId||!floorId||selectedUnit?.status!=='vacant'){setError('Select a vacant unit from the property, building and floor.');return}
      } else if(step===5){
        const l=form.lease
        if(!l.start_date||!l.end_date||l.end_date<=l.start_date){setError('Choose a lease end date after the start date.');return}
        if(!Number.isFinite(l.rent_amount)||l.rent_amount<=0||!Number.isFinite(l.deposit_amount)||l.deposit_amount<0){setError('Enter a positive rent and a non-negative deposit.');return}
        if(!Number.isInteger(l.due_day)||l.due_day<1||l.due_day>31||!Number.isInteger(l.grace_period_days)||l.grace_period_days<0||l.grace_period_days>90){setError('Due day must be 1–31 and grace period 0–90 days.');return}
      } else {
        setBusy(true)
        try {setReceipt(await createTenantWithLease(organizationId,form))}
        catch(e){
          const message=e instanceof Error?e.message:'Unable to create tenant. Please try again.'
          if(message==='Username, email or unit reservation already exists'){
            try{if(!await checkTenantUsername(organizationId,form.username)){go(1);setErrors({username:inUse});return}}catch{/* preserve the original atomic creation error */}
          }
          setError(message)
        }
        return
      }
      go((step+1) as Step)
    } finally {lock.current=false;setBusy(false)}
  }
  async function copyCredentials(){
    if(!receipt)return
    try{await navigator.clipboard.writeText(`Organisation code: ${receipt.organization_code}\nUsername: ${receipt.username}\nTemporary password: ${receipt.temporary_password}`);setCopyStatus('Copied. Share privately with the tenant.')}
    catch{setCopyStatus('Could not copy. Select and copy the values manually.')}
  }
  const selectOptions=(id:string,label:string,value:string,items:{id:string;name:string;status?:string}[],change:(value:string)=>void,disabled=false)=>
    <Field id={id} label={label}><select id={id} value={value} onChange={e=>change(e.target.value)} disabled={disabled}><option value="">Select {label.toLowerCase()}</option>{items.map(item=><option key={item.id} value={item.id} disabled={item.status!==undefined&&item.status!=='vacant'}>{item.name}{item.status&&item.status!=='vacant'?` — ${item.status}`:''}</option>)}</select></Field>
  if(receipt)return <main className="to-shell"><div className="to-receipt"><Brand/><section className="to-card"><div className="to-heading"><span className="to-heading-icon"><Icon name="check_circle"/></span><div><h1>Tenant created.</h1><p>The unit is reserved and the lease is awaiting tenant acceptance. No tenant email account was created.</p></div></div><div className="to-note">Share these credentials privately. The temporary password is shown only now and must be changed at first sign-in.</div>
    {([['Organisation code',receipt.organization_code],['Username',receipt.username],['Temporary password',receipt.temporary_password]] as const).map(([label,value],i)=><Field key={label} id={'receipt-'+i} label={label}><input id={'receipt-'+i} readOnly autoComplete="off" value={value}/></Field>)}
    {copyStatus&&<p role="status" className="to-hint">{copyStatus}</p>}
    <div className="to-actions"><button className="to-secondary" onClick={()=>void copyCredentials()}>Copy login details</button><button className="to-primary" onClick={()=>{setReceipt(null);onComplete()}}>Done</button></div></section></div><footer>By Meridian Software and Innovations</footer></main>
  return <main className="to-shell">
    <div className="to-layout"><section className="to-left" aria-label={steps[step-1]}>
      <div className="to-header"><Brand/><span className="to-org-pill">New tenant · {org?.name||'Your organisation'}</span><div className="to-mobile-progress"><span>Step {step} of 6</span><div className="to-track" aria-hidden="true">{steps.map((s,i)=><i key={s} className={i<step?'complete':''}/>)}</div></div><button className="to-cancel" type="button" disabled={busy} onClick={onCancel}>Cancel</button></div>
      <nav className="to-progress" aria-label="Registration progress"><div className="to-progress-line"><strong>Step {step} of 6</strong><span>No tenant sign-in required on this device</span></div><div className="to-track" role="progressbar" aria-label="Registration progress" aria-valuemin={1} aria-valuemax={6} aria-valuenow={step}>{steps.map((s,i)=><i key={s} className={i<step?'complete':''}/>)}</div><div className="to-step-labels">{steps.map((s,i)=><span key={s} aria-current={i===step-1?'step':undefined}>{i+1}. {s}</span>)}</div></nav>
      <div className="to-heading"><span className="to-heading-icon"><Icon name={headings[step-1][0]}/></span><div><h1>{headings[step-1][1]}</h1><p>{headings[step-1][2]}</p></div></div>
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
          {selectOptions('property','Property',propertyId,properties.items,id=>{setPropertyId(id);setBuildingId('');setFloorId('');lease('unit_id','')},properties.loading)}
          {selectOptions('building','Building',buildingId,buildings.items,id=>{setBuildingId(id);setFloorId('');lease('unit_id','')},!propertyId||buildings.loading)}
          {selectOptions('floor','Floor',floorId,floors.items,id=>{setFloorId(id);lease('unit_id','')},!buildingId||floors.loading)}
          {selectOptions('unit','Unit',form.lease.unit_id,units.items,id=>{const u=units.items.find(x=>x.id===id);setForm(p=>({...p,lease:{...p.lease,unit_id:id,rent_amount:Number(u?.default_rent_amount??0)}}));setError('')},!floorId||units.loading)}
          {loading&&<p role="status" className="to-hint">Loading available options…</p>}
          {optionError&&<div role="alert" className="to-warning">Could not load available options. <button type="button" className="to-link" onClick={()=>setRevision(n=>n+1)}>Retry</button></div>}
          {!loading&&!optionError&&(!properties.items.length||(floorId&&!units.items.some(x=>x.status==='vacant')))&&<p className="to-note">No vacant units are available in this selection. Choose another location or add units in Properties.</p>}
        </>}
        {step===5&&<>
          {(['start_date','end_date'] as const).map((key,i)=><Field key={key} id={key} label={i?'End date':'Start date'}><input id={key} type="date" value={form.lease[key]} onChange={e=>lease(key,e.target.value)}/></Field>)}
          {([['rent_amount','Monthly rent (KSh)',0,undefined],['deposit_amount','Deposit (KSh)',0,undefined],['due_day','Rent due day',1,31],['grace_period_days','Grace period (days)',0,90]] as const).map(([key,label,min,max])=><Field key={key} id={key} label={label}><input id={key} type="number" min={min} max={max} step={key.endsWith('_amount')?'0.01':'1'} value={form.lease[key]} onChange={e=>lease(key,Number(e.target.value))}/></Field>)}
          <Field id="frequency" label="Billing frequency"><select id="frequency" value={form.lease.billing_frequency} onChange={e=>lease('billing_frequency',e.target.value as TenantOnboardingInput['lease']['billing_frequency'])}>{['monthly','quarterly','yearly'].map(x=><option key={x} value={x}>{x[0].toUpperCase()+x.slice(1)}</option>)}</select></Field>
          <Field id="notes" label="Notes (optional)"><textarea id="notes" value={form.lease.notes} onChange={e=>lease('notes',e.target.value)} placeholder="Any lease notes" maxLength={2000}/></Field>
        </>}
        {step===6&&<dl className="to-review">
          <Row label="Tenant" value={form.tenant.full_name}/><Row label="Email" value={form.tenant.email||'Not provided'}/><Row label="Portal username" value={form.username}/><Row label="Phone" value={form.tenant.phone}/>
          <Row label="Identification" value={idTypes[form.tenant.identification_type]+' recorded'}/><Row label="Emergency contact" value={form.emergency_contact.full_name+' · '+form.emergency_contact.relationship}/>
          <Row label="Unit" value={location}/><Row label="Lease" value={form.lease.start_date+' → '+form.lease.end_date}/><Row label="Rent" value={money(form.lease.rent_amount)}/><Row label="Deposit" value={money(form.lease.deposit_amount)}/><Row label="Billing" value={form.lease.billing_frequency+' · Day '+form.lease.due_day}/><Row label="Grace period" value={form.lease.grace_period_days+' days'}/><Row label="Status" value="Waiting for tenant acceptance · Unit reserved"/>
        </dl>}
        </fieldset>
        {error&&<div role="alert" className="to-error"><Icon name="error"/>{error}</div>}
        <div className="to-actions"><button type="button" disabled={busy} className={`to-secondary${step===1?' to-first-cancel':''}`} onClick={()=>step===1?onCancel():go((step-1) as Step)}>{step===1?'Cancel':'Back'}</button><button className="to-primary" type="submit" disabled={busy||(step===4&&(loading||optionError))}>{busy?(step===1?'Checking username…':'Creating tenant…'):nextLabels[step-1]}<Icon name={busy?'progress_activity':'arrow_forward'} className={busy?'to-spin':''}/></button></div>
      </form>
      <button type="button" className="to-mobile-cancel" disabled={busy} onClick={onCancel}>Cancel registration</button>
    </section><TenantSummary form={form} org={org} step={step} errors={errors} location={location}/></div>
    <footer>By Meridian Software and Innovations</footer>
  </main>
}
