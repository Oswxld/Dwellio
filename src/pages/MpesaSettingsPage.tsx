import { useCallback,useEffect,useState,type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { destination,paymentSettings,type PropertyRoutes } from '../lib/paymentSettings'
import UsageBillingPanel from './UsageBillingPanel'
import RentReversalPanel from './RentReversalPanel'
import ExceptionalRentPanel from './ExceptionalRentPanel'
import './payment-settings.css'
export default function MpesaSettingsPage({organizationId}:{organizationId:string}){
 const [properties,setProperties]=useState<PropertyRoutes[]>([]),[propertyId,setPropertyId]=useState('')
 const [type,setType]=useState<'PAYBILL'|'TILL_NUMBER'>('PAYBILL'),[shortcode,setShortcode]=useState('')
 const [account,setAccount]=useState(''),[merchant,setMerchant]=useState(''),[source,setSource]=useState('')
 const [operator,setOperator]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false)
 const [reversalsEnabled,setReversalsEnabled]=useState(false),[exceptionEnabled,setExceptionEnabled]=useState(false)
 const [error,setError]=useState(''),[notice,setNotice]=useState('')
 const refresh=useCallback(async()=>{
  const r=await paymentSettings<{properties:PropertyRoutes[]}>('list',{organization_id:organizationId})
  setProperties(r.properties);setPropertyId(p=>r.properties.some(x=>x.property_id===p)?p:r.properties[0]?.property_id??'')
 },[organizationId])
 useEffect(()=>{let active=true;setLoading(true);setError('');setProperties([]);setPropertyId('')
  paymentSettings<{operator:boolean;rent_reversals_enabled:boolean;exception_enabled:boolean}>('access').then(r=>{if(active){setOperator(r.operator);setReversalsEnabled(r.rent_reversals_enabled===true);setExceptionEnabled(r.exception_enabled===true)}}).catch(()=>{})
  refresh().catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false}
 },[refresh])
 const selected=properties.find(p=>p.property_id===propertyId),approved=selected?.routes.find(r=>r.status==='approved')
 const pending=selected?.routes.find(r=>r.status==='pending')
 const sources=properties.filter(p=>p.property_id!==propertyId).flatMap(p=>p.routes.filter(r=>r.status==='approved').map(r=>({...r,propertyName:p.property_name})))
 async function submit(e:FormEvent){e.preventDefault();setBusy(true);setError('');setNotice('')
  try{await paymentSettings('submit',{property_id:propertyId,type,shortcode,account_number:type==='PAYBILL'?account:null,merchant_name:merchant})
   setShortcode('');setAccount('');setMerchant('');setNotice('Submitted. Dwellio will verify the destination before activation.');await refresh()
  }catch(e){setError(e instanceof Error?e.message:'Unable to submit destination.')}finally{setBusy(false)}
 }
 async function assign(){if(!source)return;setBusy(true);setError('');setNotice('')
  try{await paymentSettings('assign',{property_id:propertyId,source_id:source});setSource('');await refresh();setNotice('Verified receiving destination assigned.')}
  catch(e){setError(e instanceof Error?e.message:'Unable to assign destination.')}finally{setBusy(false)}
 }
 return <section className="payment-setting-page">
  <header><h1>M-Pesa payment settings</h1><p>Receive rent directly into your verified Paybill or Till. A replacement never becomes active before verification.</p></header>
  {operator&&<Link to="/ops/payment-destinations" className="payment-ops-link">Meridian payment operations →</Link>}
  {error&&<p className="alert error" role="alert">{error}</p>}{notice&&<p className="alert success" role="status">{notice}</p>}
  {loading?<p>Loading payment destinations…</p>:properties.length===0?<p>No available properties.</p>:<article className="payment-setting-card">
   <label>Property<select value={propertyId} disabled={busy} onChange={e=>{setPropertyId(e.target.value);setSource('');setError('');setNotice('')}}>{properties.map(p=><option key={p.property_id} value={p.property_id}>{p.property_name}</option>)}</select></label>
   <div className="payment-destination-status"><b>{approved?'Active receiving destination':'No verified destination'}</b><span>{approved?destination(approved):'Online rent payments are not available for this property yet.'}</span></div>
   {pending?<div className="payment-destination-status pending"><b>Pending verification</b><span>{destination(pending)}</span><p>{pending.registration_state==='awaiting_verification'?'Awaiting ownership verification.':'Registration is being reviewed. Your existing verified destination remains active.'}</p></div>:<>
    {sources.length>0&&<div className="payment-reuse"><h2>Use an existing verified destination</h2><label>Verified destination<select value={source} disabled={busy} onChange={e=>setSource(e.target.value)}><option value="">Choose destination</option>{sources.map(r=><option key={r.route_id} value={r.route_id}>{r.propertyName} — {destination(r)}</option>)}</select></label>
      <button className="primary" type="button" disabled={!source||busy} onClick={()=>void assign()}>Assign verified destination</button></div>}
    <form className="form-stack" onSubmit={submit}>
      <h2>{approved?'Request a replacement':'Register a payment destination'}</h2>
      <label>Payment method<select value={type} disabled={busy} onChange={e=>{setType(e.target.value as typeof type);setAccount('')}}><option value="PAYBILL">Paybill</option><option value="TILL_NUMBER">Buy Goods Till</option></select></label>
      <label>Registered business or merchant name<input required minLength={2} maxLength={120} value={merchant} onChange={e=>setMerchant(e.target.value)} disabled={busy}/></label>
      <label>{type==='PAYBILL'?'Paybill number':'Till number'}<input required pattern="[0-9]{5,10}" inputMode="numeric" maxLength={10} value={shortcode} onChange={e=>setShortcode(e.target.value)} disabled={busy}/></label>
      {type==='PAYBILL'&&<label>Receiving account number<input required maxLength={64} value={account} onChange={e=>setAccount(e.target.value)} disabled={busy}/></label>}
      <p>Do not enter M-Pesa PINs, API keys or Daraja credentials. We may contact you to verify authority over the receiving account.</p>
      <button className="primary" type="submit" disabled={busy}>{busy?'Submitting…':'Submit for verification'}</button>
    </form>
   </>}
   {!pending&&selected?.routes.some(r=>r.registration_state==='rejected')&&<p>Previous request rejected. Contact management if you need help.</p>}
  </article>}
  <button className="payment-refresh" type="button" disabled={loading||busy} onClick={()=>void refresh().catch(e=>setError(e.message))}>Refresh status</button>
  <ExceptionalRentPanel key={'exceptions-'+organizationId} organizationId={organizationId} enabled={exceptionEnabled}/>
  <RentReversalPanel key={'reversals-'+organizationId} organizationId={organizationId} enabled={reversalsEnabled}/>
  <UsageBillingPanel key={organizationId} organizationId={organizationId}/>
 </section>
}

