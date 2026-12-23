import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {paymentSettings} from '../lib/paymentSettings'
import './payment-settings.css'
import './subscription.css'

type Plan={id:string;plan_code:string;name:string;version:number;monthly_amount:number;currency:'KES'}
type Invoice={id:string;plan_name:string;plan_code:string;plan_version:number;plan_version_id:string;period_start:string;period_end:string;amount:number;paid:number}
type Account={status:string;has_paid_current_period:boolean;current_period:Invoice|null;latest_invoice:Invoice|null}
type Catalog={organization_id:string;account:Account;plans:Plan[];invoice_enabled:boolean;can_issue_initial_invoice:boolean;proposed_start:string;proposed_end:string}
const money=(n:number)=>new Intl.NumberFormat('en-KE',{style:'currency',currency:'KES'}).format(n)
const date=(s:string)=>new Intl.DateTimeFormat('en-KE',{dateStyle:'medium',timeZone:'UTC'}).format(new Date(s+'T00:00:00Z'))
const statuses:Record<string,string>={paid:'Current period paid',payment_required:'Payment required',scheduled:'Scheduled',expired:'Expired',not_started:'Not started'}
const message=(e:unknown)=>e instanceof Error?e.message:'Subscription details unavailable.'
export default function SubscriptionPage({organizationId}:{organizationId:string}){
 const [data,setData]=useState<Catalog|null>(null),[revision,setRevision]=useState(0)
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
 const [selected,setSelected]=useState(''),[confirmed,setConfirmed]=useState(false)
 const inFlight=useRef(false)
 useEffect(()=>{let current=true;setData(null);setError('');setConfirmed(false)
  paymentSettings<{catalog:Catalog}>('subscription_catalog',{organization_id:organizationId})
   .then(r=>{if(current){if(r.catalog.organization_id!==organizationId)throw new Error('Subscription account mismatch');setData(r.catalog);setSelected('')}})
   .catch(e=>{if(current)setError(message(e))})
  return()=>{current=false}
 },[organizationId,revision])
 const catalog=data?.organization_id===organizationId?data:null
 const account=catalog?.account,invoice=account?.current_period??account?.latest_invoice
 const plan=catalog?.plans.find(p=>p.id===selected)
 async function issue(){
  if(!catalog?.can_issue_initial_invoice||!plan||!confirmed||inFlight.current)return
  inFlight.current=true;setBusy(true);setError('');setNotice('')
  try{
   await paymentSettings<{invoice:{invoice_id:string;already_issued:boolean}}>('subscription_issue_initial',{organization_id:organizationId,plan_version_id:plan.id,expected_start:catalog.proposed_start,confirmed:true})
   setNotice('Subscription invoice prepared. No payment was collected.');setRevision(n=>n+1)
  }catch(e){setError(message(e));setConfirmed(false)}
  finally{inFlight.current=false;setBusy(false)}
 }
 return <section className="payment-setting-page subscription-page">
  <header><h1>Dwellio subscription</h1><p>Monthly Dwellio software fees. Tenant rent and <Link to="/settings/usage">transaction usage fees</Link> are billed separately.</p></header>
  {error&&<p role="alert" className="alert error">{error}</p>}
  {notice&&<p role="status" className="alert success">{notice}</p>}
  {!catalog?<article className="payment-setting-card"><p role="status">{error?'Subscription details unavailable.':'Loading your subscription…'}</p></article>:<>
   <article className="payment-setting-card">
    <div className="subscription-heading"><h2>Subscription account</h2><strong className={'subscription-status'+(account?.has_paid_current_period?' paid':'')}>{statuses[account?.status??'']??'Status unavailable'}</strong></div>
    {invoice?<><dl><dt>Plan</dt><dd>{invoice.plan_name}</dd><dt>Period starts</dt><dd>{date(invoice.period_start)}</dd><dt>Expires (exclusive)</dt><dd>{date(invoice.period_end)}</dd><dt>Invoice amount</dt><dd>{money(invoice.amount)}</dd><dt>Net verified payments</dt><dd>{money(invoice.paid)}</dd><dt>Outstanding</dt><dd>{money(Math.max(0,invoice.amount-invoice.paid))}</dd><dt>Invoice reference</dt><dd>{invoice.id}</dd></dl>
     {invoice.amount>invoice.paid&&<p className="payment-destination-status pending">M-Pesa subscription collection is not available yet. No payment has been initiated.</p>}
    </>:<p>No subscription invoice has been issued.</p>}
   </article>
   {!account?.latest_invoice&&<article className="payment-setting-card">
    <h2>Available monthly plans</h2>
    {catalog.plans.length===0?<p>No subscription plans have been published yet.</p>:<>
     <fieldset className="subscription-plans" disabled={busy}><legend>Choose a plan</legend>
     {catalog.plans.map(p=><label key={p.id} className={'subscription-plan'+(selected===p.id?' selected':'')}><input type="radio" name="subscription-plan" value={p.id} checked={selected===p.id} onChange={()=>{setSelected(p.id);setConfirmed(false)}}/><span><b>{p.name}</b><span>{money(p.monthly_amount)} / month</span></span></label>)}
     </fieldset>
     {plan&&<dl><dt>Amount</dt><dd>{money(plan.monthly_amount)}</dd><dt>Period starts</dt><dd>{date(catalog.proposed_start)}</dd><dt>Expires (exclusive)</dt><dd>{date(catalog.proposed_end)}</dd></dl>}
     {!catalog.invoice_enabled?<p className="payment-destination-status pending">Subscription invoicing and payment are not enabled yet.</p>:<>
     <label className="payment-check"><input type="checkbox" checked={confirmed} disabled={!plan||busy} onChange={e=>setConfirmed(e.target.checked)}/>I confirm this plan, price and billing period.</label>
     <button className="primary" type="button" disabled={!plan||!confirmed||busy||!catalog.can_issue_initial_invoice} onClick={()=>void issue()}>{busy?'Preparing…':'Prepare invoice'}</button></>}
    </>}
   </article>}
  </>}
  <button className="payment-refresh" type="button" disabled={busy} onClick={()=>setRevision(v=>v+1)}>Refresh subscription</button>
 </section>
}
