import { useEffect,useState,type FormEvent } from 'react'
import { paymentSettings } from '../lib/paymentSettings'
import { money,dateLabel } from './UsageBillingPanel'
type Entry={attempt_id:string;check_id:string;checked_at:string;account_reference:string;amount:number;destination_type:string;shortcode:string;destination_account_number:string|null;property_name:string;tenant_name:string;created_at:string}
export default function ExceptionalRentPanel({organizationId,enabled}:{organizationId:string;enabled:boolean}){
 const [entries,setEntries]=useState<Entry[]>([]),[selected,setSelected]=useState(''),[receipt,setReceipt]=useState(''),[evidence,setEvidence]=useState(''),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 async function refresh(){const r=await paymentSettings<{attempts:Entry[]}>('exception_owner_queue',{organization_id:organizationId});setEntries(r.attempts);setSelected(s=>r.attempts.some(a=>a.check_id===s)?s:r.attempts[0]?.check_id??'')}
 const msg=(e:unknown)=>e instanceof Error?e.message:'Unable to check receiving account evidence.'
 useEffect(()=>{refresh().catch(e=>setError(msg(e)))},[organizationId])
 useEffect(()=>{setReceipt('');setEvidence('');setVerified(false)},[selected])
 const a=entries.find(x=>x.check_id===selected)
 async function confirm(e:FormEvent){e.preventDefault();if(!a||busy||!verified||!enabled)return;setBusy(true);setError('');setNotice('')
  try{await paymentSettings('exception_confirm',{organization_id:organizationId,check_id:a.check_id,receipt,verification_reference:evidence,verified_receiving_account:true});setNotice('Verified payment recorded.');await refresh()}catch(e){setError(msg(e))}finally{setBusy(false)}
 }
 return <article className="payment-setting-card"><h2>Confirm recovered rent payments</h2><p>Only payments with verified provider evidence appear here. Confirm the exact receipt and amount in your receiving M-Pesa account before recording.</p>
  {!enabled&&<p className="payment-destination-status pending">Exceptional recovery is disabled.</p>}
  {error&&<p role="alert" className="alert error">{error}</p>}{notice&&<p role="status" className="alert success">{notice}</p>}
  <button className="payment-refresh" disabled={busy} onClick={()=>void refresh().catch(e=>setError(msg(e)))}>Refresh recovered payments</button>
  {entries.length===0?<p>No verified payments awaiting your confirmation.</p>:<><label>Recovered transaction<select value={selected} disabled={busy} onChange={e=>setSelected(e.target.value)}>{entries.map(x=><option key={x.check_id} value={x.check_id}>{x.tenant_name} · {x.account_reference} · {money(x.amount)}</option>)}</select></label>
  {a&&<form className="form-stack" onSubmit={confirm}><dl><dt>Property</dt><dd>{a.property_name}</dd><dt>Receiving destination</dt><dd>{a.destination_type} {a.shortcode}{a.destination_account_number?` · ${a.destination_account_number}`:''}</dd><dt>Original account reference</dt><dd>{a.account_reference}</dd><dt>Amount</dt><dd>{money(a.amount)}</dd><dt>Initiated</dt><dd>{dateLabel(a.created_at)}</dd></dl>
  <label>Actual receiving-account M-Pesa receipt<input required pattern="[A-Za-z0-9]{6,32}" maxLength={32} value={receipt} disabled={busy} onChange={e=>{setReceipt(e.target.value);setVerified(false)}}/></label>
  <label>Independent receiving statement reference<input required minLength={4} maxLength={200} value={evidence} disabled={busy} onChange={e=>{setEvidence(e.target.value);setVerified(false)}}/></label>
  <label className="payment-check"><input type="checkbox" checked={verified} disabled={busy} onChange={e=>setVerified(e.target.checked)}/>I independently verified this exact reference and receipt for {money(a.amount)} in the receiving account for this property.</label>
  <button className="primary" type="submit" disabled={!enabled||busy||!verified||receipt.length<6||evidence.trim().length<4}>Confirm verified rent payment</button></form>}</>}
 </article>
}
