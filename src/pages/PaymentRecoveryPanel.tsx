import {useEffect,useState} from 'react'
import {paymentSettings} from '../lib/paymentSettings'
import {money,dateLabel} from './UsageBillingPanel'
type Attempt={attempt_id:string;organization_name:string;property_name:string;account_reference:string;amount:number;status:string;review_reason:string|null;created_at:string;has_provider_id:boolean;last_outcome:string|null;provider_status:string|null;last_checked_at:string|null}
const descriptions:Record<string,string>={missing_provider_id:'No provider transaction ID or signed callback. Contact provider support; do not resend.',conflicting_events:'Conflicting transaction identifiers. Provider review required.',missing_callback_terminal:'Provider returned terminal status, but signed callback is missing. Do not post or retry payment.',missing_callback_pending:'Provider still reports pending. Await confirmation.',provider_unavailable:'Provider lookup unavailable. No payment changed.',identity_mismatch:'Provider identity did not match. Review required.',confirmed:'Verified callback settled the payment.',already_settled:'Payment already settled.',no_work:'Callback no longer pending.',awaiting_provider:'Awaiting provider confirmation.',needs_review:'Conflicting evidence requires review.'}
export default function PaymentRecoveryPanel({enabled,exceptionEnabled}:{enabled:boolean;exceptionEnabled:boolean}){
 const [candidate,setCandidate]=useState('')
 const [queue,setQueue]=useState<Attempt[]>([]),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 async function refresh(){const r=await paymentSettings<{attempts:Attempt[]}>('recovery_queue');setQueue(r.attempts);setSelected(s=>r.attempts.some(a=>a.attempt_id===s)?s:r.attempts[0]?.attempt_id??'')}
 const msg=(e:unknown)=>e instanceof Error?e.message:'Unable to check payments.'
 useEffect(()=>{refresh().catch(e=>setError(msg(e)))},[])
 const attempt=queue.find(a=>a.attempt_id===selected)
 async function check(){if(!attempt||busy)return;setBusy(true);setError('');setNotice('')
  try{const r=await paymentSettings<{result:{outcome:string;provider_status?:string|null}}>('recovery_check',{attempt_id:attempt.attempt_id});setNotice(descriptions[r.result.outcome]??r.result.outcome.replaceAll('_',' '));await refresh()}catch(e){setError(msg(e))}finally{setBusy(false)}
 }
 async function propose(){if(!attempt||busy||!exceptionEnabled)return;setBusy(true);setError('');setNotice('')
  try{const r=await paymentSettings<{result:{status:string}}>('exception_begin',{attempt_id:attempt.attempt_id,candidate_id:candidate.trim()||null});setNotice(r.result.status==='verified'?'Provider evidence verified. Receiving landlord must confirm the actual M-Pesa receipt.':'Provider evidence could not be verified. No payment recorded.');await refresh()}catch(e){setError(msg(e))}finally{setBusy(false)}}
 return <article className="payment-setting-card"><h2>Payment recovery</h2>
  <p>Check outstanding STK attempts without sending another prompt. Use signed callback recovery first. For permanently missing callbacks, verify provider evidence for the receiving landlord to confirm.</p>
  {!enabled&&<p className="payment-destination-status pending">Live recovery is disabled.</p>}
  {error&&<p role="alert" className="alert error">{error}</p>}{notice&&<p role="status" className="alert success">{notice}</p>}
  <button className="payment-refresh" disabled={busy} onClick={()=>void refresh().catch(e=>setError(msg(e)))}>Refresh recovery queue</button>
  {queue.length===0?<p>No unresolved live attempts.</p>:<><label>Outstanding payment attempt<select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setNotice('');setCandidate('')}}>{queue.map(a=><option key={a.attempt_id} value={a.attempt_id}>{a.organization_name} · {a.account_reference} · {money(a.amount)}</option>)}</select></label>
   {attempt&&<><dl><dt>Property</dt><dd>{attempt.property_name}</dd><dt>Status</dt><dd>{attempt.status.replaceAll('_',' ')}</dd><dt>Created</dt><dd>{dateLabel(attempt.created_at)}</dd><dt>Provider ID</dt><dd>{attempt.has_provider_id?'Recorded':'Not recorded'}</dd>{attempt.review_reason&&<><dt>Review reason</dt><dd>{attempt.review_reason}</dd></>}{attempt.last_outcome&&<><dt>Last check</dt><dd>{descriptions[attempt.last_outcome]??attempt.last_outcome.replaceAll('_',' ')}</dd></>}{attempt.provider_status&&<><dt>Provider status</dt><dd>{attempt.provider_status}</dd></>}</dl><button type="button" className="primary" disabled={!enabled||busy} onClick={()=>void check()}>{busy?'Checking…':'Check payment & recover callback'}</button></>}
  </>}
 </article>
}
