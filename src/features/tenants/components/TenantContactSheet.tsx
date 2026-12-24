import { useId, useRef, useState } from 'react'
import ResidentSheet from './ResidentSheet'
import { Icon } from './tenantUi'
import { validateTenantContact, type TenantContactErrors, type TenantContactInput } from '../data/tenantContactValidation'
import { updateTenantContactDetails, type TenantRecord } from '../data/tenantManagementRepository'

export function ContactFields({value,errors,busy,onChange}:{value:TenantContactInput;errors:TenantContactErrors;busy:boolean;onChange:(key:keyof TenantContactInput,value:string)=>void}) {
  const id=useId()
  const fields=[{key:'full_name',label:'Full name',type:'text',max:150},{key:'email',label:'Email address',type:'email',max:320},{key:'phone',label:'Kenyan phone number',type:'tel',max:30}] as const
  return <div className="ra-fields">{fields.map(({key,label,type,max})=><div className="ra-field" key={key}>
    <label htmlFor={id+key}>{label}{key==='email'&&<small>Optional</small>}</label>
    <input id={id+key} type={type} value={value[key]} onChange={e=>onChange(key,e.target.value)} disabled={busy} maxLength={max} required={key!=='email'} aria-invalid={!!errors[key]} aria-describedby={errors[key]?id+key+'-error':key==='email'?id+'email-note':undefined}/>
    {errors[key]&&<p id={id+key+'-error'} className="ra-invalid">{errors[key]}</p>}
    {key==='email'&&<p id={id+'email-note'} className="ra-muted">For landlord records only. Contact email changes do not change portal login credentials.</p>}
  </div>)}
  <div className="ra-note"><Icon name="info"/><p>Identification and lease terms will stay the same.</p></div></div>
}

export default function TenantContactSheet({organizationId,tenant,context,onClose,onSaved}:{organizationId:string;tenant:TenantRecord;context:string;onClose:()=>void;onSaved:(contact:Pick<TenantRecord,'full_name'|'email'|'phone'>)=>void}) {
  const [value,setValue]=useState<TenantContactInput>({full_name:tenant.full_name,email:tenant.email??'',phone:tenant.phone})
  const [errors,setErrors]=useState<TenantContactErrors>({})
  const [failure,setFailure]=useState('')
  const [busy,setBusy]=useState(false)
  const guard=useRef(false)
  const formId=useId()
  async function save(e:React.FormEvent) {
    e.preventDefault()
    if(guard.current)return
    const next=validateTenantContact(value);setErrors(next);setFailure('')
    if(Object.keys(next).length)return
    guard.current=true;setBusy(true)
    try{const contact=await updateTenantContactDetails(organizationId,tenant.id,value);onSaved(contact)}
    catch(e){setFailure(e instanceof Error?e.message:'Could not save changes. Your entries are preserved. Try again.')}
    finally{guard.current=false;setBusy(false)}
  }
  return <ResidentSheet title="Edit tenant details" context={context} busy={busy} onClose={()=>{if(!guard.current)onClose()}} footer={<><button className="ra-button ra-primary" type="submit" form={formId} disabled={busy}>{busy&&<Icon name="progress_activity" className="ra-spin"/>}{busy?'Saving changes…':'Save changes'}</button><button className="ra-button" type="button" disabled={busy} onClick={onClose}>Cancel</button></>}>
    {busy&&<div role="status" className="ra-note ra-success"><Icon name="progress_activity" className="ra-spin"/>Saving contact updates for {tenant.full_name}…</div>}
    {failure&&<div role="alert" className="ra-note ra-error"><Icon name="error"/><div><strong>Could not save changes</strong><p>{failure}</p><p>Your entries are preserved below.</p></div></div>}
    <form id={formId} noValidate onSubmit={e=>void save(e)}><ContactFields value={value} errors={errors} busy={busy} onChange={(key,v)=>{setValue(p=>({...p,[key]:v}));setErrors(p=>({...p,[key]:undefined}))}}/></form>
  </ResidentSheet>
}
