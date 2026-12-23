import { useEffect,useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { destination,paymentSettings,type OpsRoute } from '../lib/paymentSettings'
import UsageOperationsPanel from './UsageOperationsPanel'
import PaymentRecoveryPanel from './PaymentRecoveryPanel'
import './payment-settings.css'
export default function PaymentOperationsPage(){
 const [queue,setQueue]=useState<OpsRoute[]>([]),[selected,setSelected]=useState('')
 const [enabled,setEnabled]=useState(false),[allowed,setAllowed]=useState(false),[loading,setLoading]=useState(true)
 const [evidence,setEvidence]=useState(''),[verified,setVerified]=useState(false),[channel,setChannel]=useState('')
 const [recoveryEnabled,setRecoveryEnabled]=useState(false),[exceptionEnabled,setExceptionEnabled]=useState(false)
 const [importEnabled,setImportEnabled]=useState(false),[billingEnabled,setBillingEnabled]=useState(false)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 async function refresh(){
  const a=await paymentSettings<{operator:boolean;registration_enabled:boolean;usage_import_enabled:boolean;usage_billing_enabled:boolean;recovery_enabled:boolean;exception_enabled:boolean}>('access')
  setAllowed(a.operator);setEnabled(a.registration_enabled);setImportEnabled(a.usage_import_enabled);setBillingEnabled(a.usage_billing_enabled);setRecoveryEnabled(a.recovery_enabled===true);setExceptionEnabled(a.exception_enabled===true)
  if(!a.operator){setQueue([]);return}
  const q=await paymentSettings<{routes:OpsRoute[]}>('queue')
  setQueue(q.routes);setSelected(s=>q.routes.some(r=>r.route_id===s)?s:q.routes[0]?.route_id??'')
 }
 useEffect(()=>{refresh().catch(e=>setError(e.message)).finally(()=>setLoading(false))},[])
 const route=queue.find(r=>r.route_id===selected)
 async function act(action:string){
  if(!route||busy)return;setBusy(true);setError('');setNotice('')
  try{
   const result=await paymentSettings<{status?:string}>(action,{route_id:route.route_id,verification_reference:evidence,ownership_verified:verified,channel_id:channel})
   setNotice(result.status==='approved'?'Destination verified and activated.':result.status==='provider_pending'?'Awaiting provider approval.':result.status==='needs_review'?'Registration outcome requires review. Do not create another channel.':result.status==='registered'?'Channel registered. Resolve outstanding payment attempts before activating.':'Request updated.')
   setEvidence('');setVerified(false);setChannel('');await refresh()
  }catch(e){setError(e instanceof Error?e.message:'Operation failed. Refresh before retrying.');await refresh().catch(()=>{})}finally{setBusy(false)}
 }
 return <main className="payment-setting-page payment-ops-page">
  <header><Link to="/settings/payments">← Landlord settings</Link><h1>Meridian payment operations</h1><p>Verify receiving-account authority, then register and activate PalPluss channels.</p></header>
  <button className="payment-refresh" onClick={()=>void supabase.auth.signOut()}>Sign out</button>
  {error&&<p role="alert" className="alert error">{error}</p>}{notice&&<p role="status" className="alert success">{notice}</p>}
  {loading?<p>Checking operator access…</p>:!allowed?<p role="alert">Operations access required.</p>:<>
   {!enabled&&<p className="payment-destination-status pending">Live registration is disabled. Requests can be reviewed but no provider channel can be created.</p>}
   <button type="button" className="payment-refresh" disabled={busy} onClick={()=>void refresh().catch(e=>setError(e.message))}>Refresh queue</button>
   {!route?<article className="payment-setting-card">No pending destination requests.</article>:<article className="payment-setting-card">
    <label>Pending request<select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setEvidence('');setVerified(false);setChannel('')}}>{queue.map(r=><option key={r.route_id} value={r.route_id}>{r.organization_name} · {r.property_name} · {r.shortcode}</option>)}</select></label>
    <dl><dt>Organisation</dt><dd>{route.organization_name}</dd><dt>Property</dt><dd>{route.property_name}</dd><dt>Registered merchant</dt><dd>{route.merchant_name||'Not recorded'}</dd><dt>Destination</dt><dd>{destination(route)}</dd><dt>Status</dt><dd>{route.registration_state.replaceAll('_',' ')}</dd>{route.provider_approval_id&&<><dt>Provider approval reference</dt><dd>{route.provider_approval_id}</dd></>}</dl>
    {route.registration_state==='awaiting_verification'?<>
     <label>Independent ownership verification reference<input value={evidence} maxLength={200} onChange={e=>setEvidence(e.target.value)} placeholder="Reference to verified merchant evidence — no confidential documents"/></label>
     <label className="payment-check"><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/>I independently verified the landlord’s authority over this destination.</label>
     <button className="primary" type="button" disabled={!enabled||busy||!verified||evidence.trim().length<4} onClick={()=>void act('approve')}>{busy?'Working…':'Approve & activate'}</button>
     <button type="button" className="payment-refresh" disabled={busy} onClick={()=>void act('reject')}>Reject request</button>
    </>:<>
      <p>Do not register another channel. Confirm the existing channel in PalPluss before reconciliation.</p>
      {route.provider_channel_id?<p>Registered channel: {route.provider_channel_id}</p>:<label>Existing PalPluss channel ID<input value={channel} onChange={e=>setChannel(e.target.value)} placeholder="Channel UUID"/></label>}
      <button className="primary" type="button" disabled={!enabled||busy||(!route.provider_channel_id&&!channel.trim())} onClick={()=>void act('reconcile')}>Verify existing channel & activate</button>
    </>}
   </article>}
   <PaymentRecoveryPanel enabled={recoveryEnabled} exceptionEnabled={exceptionEnabled}/>
   <UsageOperationsPanel importEnabled={importEnabled} billingEnabled={billingEnabled}/>
  </>}
 </main>
}

