import BillingAutomation from './BillingAutomation'
import TenantSmsSettings from './TenantSmsSettings'
import {useWorkspaceAccess} from '../lib/WorkspaceAccess'
import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {paymentSettings} from '../lib/paymentSettings'
import './payment-settings.css'
import './subscription.css'
import SubscriptionCheckout,{type Checkout} from './SubscriptionCheckout'

type Plan={tenant_count?:number|null;tenant_rate?:number|null;id:string;plan_code:string;name:string;version:number;monthly_amount:number;currency:'KES'}
type Invoice={id:string;plan_name:string;plan_code:string;plan_version:number;plan_version_id:string;period_start:string;period_end:string;amount:number;paid:number}
type Account={status:string;has_paid_current_period:boolean;current_period:Invoice|null;latest_invoice:Invoice|null}
type Catalog={can_renew:boolean;renewal_review:boolean;can_recheck:boolean;checkout:Checkout|null;organization_id:string;account:Account;plans:Plan[];invoice_enabled:boolean;can_issue_initial_invoice:boolean;proposed_start:string;proposed_end:string}
const money=(n:number)=>new Intl.NumberFormat('en-KE',{style:'currency',currency:'KES'}).format(n)
const date=(s:string)=>new Intl.DateTimeFormat('en-KE',{dateStyle:'medium',timeZone:'UTC'}).format(new Date(s+'T00:00:00Z'))
const statuses:Record<string,string>={paid:'Current period paid',payment_required:'Payment required',scheduled:'Scheduled',expired:'Expired',not_started:'Not started'}
const message=(e:unknown)=>e instanceof Error?e.message:'Subscription details unavailable.'
function checkedCatalog(catalog:Catalog,org:string){
 const invoice=catalog.account.current_period??catalog.account.latest_invoice
 if(catalog.organization_id!==org||(invoice&&(!catalog.checkout||catalog.checkout.invoice_id!==invoice.id||
  Math.round(catalog.checkout.outstanding*100)!==Math.round(invoice.amount*100)-Math.round(invoice.paid*100))))throw new Error('Subscription details changed. Refresh to check the balance.')
 return catalog
}
export default function SubscriptionPage({organizationId}:{organizationId:string}){
 const {refresh:refreshAccess}=useWorkspaceAccess()
 const [data,setData]=useState<Catalog|null>(null),[revision,setRevision]=useState(0)
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
 const [selected,setSelected]=useState(''),[confirmed,setConfirmed]=useState(false)
 const inFlight=useRef(false)
 useEffect(()=>{let current=true;setData(null);setError('');setConfirmed(false)
  paymentSettings<{catalog:Catalog}>('subscription_checkout_view',{organization_id:organizationId})
   .then(r=>{if(current){setData(checkedCatalog(r.catalog,organizationId));setSelected('')}})
   .catch(e=>{if(current)setError(message(e))})
  return()=>{current=false}
 },[organizationId,revision])
 const catalog=data?.organization_id===organizationId?data:null
 const account=catalog?.account,invoice=account?.current_period??account?.latest_invoice
 const paid=account?.has_paid_current_period
 useEffect(()=>{if(paid)refreshAccess()},[paid,refreshAccess])
 const expired=account?.status==='expired'
 const plan=catalog?.plans.find(p=>p.id===selected)
 // Poll the database only. Never initiate a prompt from an effect or a refresh.
 useEffect(()=>{
  if(busy||catalog?.checkout?.state!=='pending')return
  let live=true,remaining=12
  let timer:number
  async function poll(){
   try{
    const r=await paymentSettings<{catalog:Catalog}>('subscription_checkout_view',{organization_id:organizationId})
    if(!live)return
    setData(checkedCatalog(r.catalog,organizationId))
    if(r.catalog.checkout?.state!=='pending'){setNotice('');return}
   }catch{if(!live)return}
   if(--remaining>0)timer=window.setTimeout(poll,5000)
   else setNotice('Automatic checks have paused. Refresh to check your payment status.')
  }
  timer=window.setTimeout(poll,5000)
  return()=>{live=false;window.clearTimeout(timer)}
 },[catalog?.checkout?.state,catalog?.checkout?.attempt?.attempt_id,organizationId,revision,busy])
 async function pay(phone:string){
  const checkout=catalog?.checkout
  if(!checkout||!invoice||!['ready','retry'].includes(checkout.state)||inFlight.current)return
  inFlight.current=true;setBusy(true);setError('');setNotice('')
  try{
   const r=await paymentSettings<{catalog:Catalog}>('subscription_pay',{organization_id:organizationId,
    invoice_id:invoice.id,phone,request_key:crypto.randomUUID(),expected_due:checkout.outstanding,confirmed:true})
   setData(checkedCatalog(r.catalog,organizationId))
  }catch(e){
   // A network timeout can follow a successful POST. Require a fresh read
   // before presenting the form again, even if the previous page was ready.
   setData(null);setError(message(e)+' Refresh to check the latest payment status.')
  }finally{inFlight.current=false;setBusy(false)}
 }
 async function recheck(){
  const attempt=catalog?.checkout?.attempt
  if(!catalog?.can_recheck||!attempt||inFlight.current)return
  inFlight.current=true;setBusy(true);setError('');setNotice('')
  try{
   const r=await paymentSettings<{catalog:Catalog}>('subscription_recheck',{organization_id:organizationId,attempt_id:attempt.attempt_id})
   setData(checkedCatalog(r.catalog,organizationId))
   if(r.catalog.can_recheck)setNotice('Confirmation is still pending. You can check again later.')
  }catch(e){setError(message(e))}
  finally{inFlight.current=false;setBusy(false)}
 }
 async function issue(){
  if(!catalog||!(expired?catalog.can_renew:catalog.can_issue_initial_invoice)||!plan||!confirmed||inFlight.current)return
  inFlight.current=true;setBusy(true);setError('');setNotice('')
  try{
   await paymentSettings<{invoice:{invoice_id:string;already_issued:boolean}}>(expired?'subscription_renew':'subscription_issue_initial',{
    ...(expired?{previous_invoice_id:account?.latest_invoice?.id}:{}),organization_id:organizationId,plan_version_id:plan.id,expected_start:catalog.proposed_start,...(plan.tenant_count!=null?{expected_tenants:plan.tenant_count}:{}),confirmed:true})
   setNotice('');setRevision(n=>n+1)
  }catch(e){setError(message(e));setConfirmed(false)}
  finally{inFlight.current=false;setBusy(false)}
 }
 return <section className="payment-setting-page subscription-page">
  <header><h1>Dwellio subscription</h1><p>Monthly Dwellio software fees. Tenant rent and <Link to="/settings/usage">transaction usage fees</Link> are billed separately.</p></header>
  {error&&<p role="alert" className="alert error">{error}</p>}
  {notice&&<p role="status" className="alert success">{notice}</p>}
  {!catalog?<article className="payment-setting-card"><p role="status">{error?'Subscription details unavailable.':'Loading your subscription…'}</p></article>:<>
   <article className="payment-setting-card">
    <div className="subscription-heading"><h2>Subscription account</h2><strong className={'subscription-status'+(account?.has_paid_current_period&&catalog.checkout?.state!=='review'?' paid':'')}>{catalog.checkout?.state==='review'?'Payment under review':statuses[account?.status??'']??'Status unavailable'}</strong></div>
    {invoice?<><dl><dt>Plan</dt><dd>{invoice.plan_name}</dd><dt>Period starts</dt><dd>{date(invoice.period_start)}</dd><dt>Expires (exclusive)</dt><dd>{date(invoice.period_end)}</dd><dt>Invoice amount</dt><dd>{money(invoice.amount)}</dd><dt>Net verified payments</dt><dd>{money(invoice.paid)}</dd><dt>{expired?'Previous invoice balance':'Outstanding'}</dt><dd>{money(Math.max(0,invoice.amount-invoice.paid))}</dd><dt>Invoice reference</dt><dd>{invoice.id}</dd></dl>
     {paid&&Date.parse(invoice.period_end)-Date.parse(catalog.proposed_start)<=7*86400000&&<p role="status">Your paid period ends on {date(invoice.period_end)}. Return here on that date to renew.</p>}
     {expired&&<p role="status">{catalog.renewal_review?'Meridian needs to check the previous payment before you can renew.':catalog.can_renew?'Your subscription expired. A new month starts today if you renew. There is no charge for the gap.':'Your subscription expired. Renewal is currently unavailable.'}</p>}
     {catalog.checkout&&(!expired||['pending','review'].includes(catalog.checkout.state))&&<SubscriptionCheckout key={invoice.id+':'+(catalog.checkout.attempt?.attempt_id??'new')} checkout={catalog.checkout} busy={busy} onSubmit={pay}/>}
     {catalog.can_recheck&&<button className="payment-refresh" type="button" disabled={busy} onClick={()=>void recheck()}>{busy?'Checking…':'Check payment with M-Pesa'}</button>}
    </>:<p>No subscription invoice has been issued.</p>}
   </article>
   {(!account?.latest_invoice||(expired&&catalog.can_renew))&&<article className="payment-setting-card">
    <h2>{expired?'Renew your subscription':'Available monthly plans'}</h2>
    {catalog.plans.length===0?<p>No subscription plans have been published yet.</p>:<>
     <fieldset className="subscription-plans" disabled={busy}><legend>Choose a plan</legend>
     {catalog.plans.map(p=><label key={p.id} className={'subscription-plan'+(selected===p.id?' selected':'')}><input type="radio" name="subscription-plan" value={p.id} disabled={p.monthly_amount<=0||p.monthly_amount>150000} checked={selected===p.id} onChange={()=>{setSelected(p.id);setConfirmed(false)}}/><span><b>{p.name}</b><span>{money(p.monthly_amount)} / month</span>
      {p.tenant_rate!=null&&<small>{money(p.tenant_rate)} × {p.tenant_count} active tenants · SMS included</small>}
      {p.monthly_amount===0&&<small>Add an active tenant to subscribe.</small>}
      {p.monthly_amount>150000&&<small>Contact Meridian about payment limits.</small>}</span></label>)}
     </fieldset>
     {plan&&<dl><dt>Amount</dt><dd>{money(plan.monthly_amount)}</dd><dt>Period starts</dt><dd>{date(catalog.proposed_start)}</dd><dt>Expires (exclusive)</dt><dd>{date(catalog.proposed_end)}</dd></dl>}
     {!catalog.invoice_enabled?<p className="payment-destination-status pending">Subscription invoicing and payment are not enabled yet.</p>:<>
     <p>Send the M-Pesa prompt on the start date shown above. After that date, contact Meridian to check the billing period.</p>
     <label className="payment-check"><input type="checkbox" checked={confirmed} disabled={!plan||busy} onChange={e=>setConfirmed(e.target.checked)}/>I confirm this plan, price and billing period.</label>
     <button className="primary" type="button" disabled={!plan||!confirmed||busy||!(expired?catalog.can_renew:catalog.can_issue_initial_invoice)} onClick={()=>void issue()}>{busy?'Preparing…':expired?'Prepare renewal invoice':'Prepare invoice'}</button></>}
    </>}
   </article>}
  </>}
  {catalog&&<BillingAutomation key={organizationId+revision} org={organizationId}/>}
  {catalog&&<TenantSmsSettings key={organizationId} organizationId={organizationId}/>}
  <button className="payment-refresh" type="button" disabled={busy} onClick={()=>{setNotice('');setRevision(v=>v+1)}}>Refresh subscription</button>
 </section>
}
