import { useState,type FormEvent } from 'react'
import { paymentSettings } from '../lib/paymentSettings'
import { dateLabel,money } from './UsageBillingPanel'
type Payment={payment_id:string;reference:string;amount:number;paid_at:string;tenant_name:string;property_name:string;reversed:boolean;reversal_reference:string|null;reversed_at:string|null;allocations:{invoice_id:string;invoice_number:string;amount:number;outstanding:number}[]}
const message=(e:unknown)=>e instanceof Error?e.message:'Unable to process reversal.'
export default function RentReversalPanel({organizationId,enabled}:{organizationId:string;enabled:boolean}){
 const [reference,setReference]=useState(''),[payment,setPayment]=useState<Payment|null>(null)
 const [reversal,setReversal]=useState(''),[reversedAt,setReversedAt]=useState(''),[evidence,setEvidence]=useState(''),[verified,setVerified]=useState(false)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 function clear(){setPayment(null);setReversal('');setReversedAt('');setEvidence('');setVerified(false);setError('');setNotice('')}
 async function lookup(e:FormEvent){e.preventDefault();clear();setBusy(true)
  try{const r=await paymentSettings<{payment:Payment}>('rent_reversal_lookup',{organization_id:organizationId,reference});setPayment(r.payment)}
  catch(e){setError(message(e))}finally{setBusy(false)}
 }
 async function record(e:FormEvent){
  e.preventDefault();if(!payment||!enabled||!verified||busy||payment.reversed)return
  setBusy(true);setError('');setNotice('')
  try{
   const result=await paymentSettings<{reversal:{already_recorded:boolean}}>('rent_reversal_record',{organization_id:organizationId,payment_id:payment.payment_id,
    reversal_reference:reversal,reversed_at:reversedAt+(reversedAt.length===16?':00':'')+'+03:00',
    verification_reference:evidence,verified_full_reversal:true})
   const refreshed=await paymentSettings<{payment:Payment}>('rent_reversal_lookup',{organization_id:organizationId,reference:payment.reference})
   setPayment(refreshed.payment);setVerified(false)
   setNotice(result.reversal.already_recorded?'This reversal was already recorded.':'Reversal recorded. The original receipt and allocations are retained; affected invoice balances have been updated.')
  }catch(e){setError(message(e))}finally{setBusy(false)}
 }
 return <article className="payment-setting-card">
  <div><h2>Record a rent payment reversal</h2><p>Only record a full reversal already confirmed in your receiving M-Pesa account. Dwellio updates the rent ledger; it does not transfer money.</p></div>
  {!enabled&&<p className="payment-destination-status pending">Recording reversals is disabled.</p>}
  {error&&<p role="alert" className="alert error">{error}</p>}{notice&&<p role="status" className="alert success">{notice}</p>}
  <form className="form-stack" onSubmit={lookup}>
   <label>Original Dwellio M-Pesa receipt<input required pattern="[A-Za-z0-9]{6,32}" maxLength={32} value={reference} disabled={busy} onChange={e=>{setReference(e.target.value);clear()}}/></label>
   <button type="submit" className="payment-refresh" disabled={busy||reference.length<6}>Find payment</button>
  </form>
  {payment&&<>
   <div className={'payment-destination-status'+(payment.reversed?' pending':'')}>
    <b>{payment.reversed?'Reversal already recorded':'Verified original rent payment'}</b>
    <dl><dt>Tenant</dt><dd>{payment.tenant_name}</dd><dt>Property</dt><dd>{payment.property_name}</dd><dt>Original receipt</dt><dd>{payment.reference}</dd><dt>Payment amount</dt><dd>{money(payment.amount)}</dd>{payment.reversed&&<><dt>Reversal reference</dt><dd>{payment.reversal_reference}</dd><dt>Reversed on</dt><dd>{payment.reversed_at?dateLabel(payment.reversed_at):'—'}</dd></>}</dl>
    <b>Original allocations</b><ul className="usage-lines">{payment.allocations.map(a=><li key={a.invoice_id}><span>{a.invoice_number}<small>Current outstanding: {money(a.outstanding)}</small></span><b>{money(a.amount)}</b></li>)}</ul>
   </div>
   {!payment.reversed&&<form className="form-stack" onSubmit={record}>
    <label>External reversal reference<input required minLength={4} maxLength={80} value={reversal} disabled={busy} onChange={e=>{setReversal(e.target.value);setVerified(false)}}/></label>
    <label>Reversal date and time (EAT)<input type="datetime-local" required step="1" value={reversedAt} disabled={busy} onChange={e=>{setReversedAt(e.target.value);setVerified(false)}}/></label>
    <label>Verification evidence reference<input required minLength={4} maxLength={200} value={evidence} disabled={busy} onChange={e=>{setEvidence(e.target.value);setVerified(false)}} placeholder="Receiving account statement reference"/></label>
    <label className="payment-check"><input type="checkbox" checked={verified} disabled={busy} onChange={e=>setVerified(e.target.checked)}/>I verified the entire {money(payment.amount)} was already reversed from my receiving account. I understand the prior payment will no longer count toward rent paid.</label>
    <button type="submit" className="primary" disabled={!enabled||busy||!verified||reversal.trim().length<4||!reversedAt||evidence.trim().length<4}>{busy?'Recording…':'Record verified reversal'}</button>
   </form>}
  </>}
 </article>
}
