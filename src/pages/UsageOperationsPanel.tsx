import { useEffect,useState } from 'react'
import { paymentSettings } from '../lib/paymentSettings'
import { dateLabel,localMonth,money } from './UsageBillingPanel'
type Scan={id:string;state:string;started_at:string;completed_at:string|null;page_count:number}
type Overview={accounts:{id:string;name:string;balance:number}[];scan:Scan|null}
type Review={counts:Record<string,number>;review_entries:{wallet_entry_id:string;attribution:string;amount:number;category:string;occurred_at:string}[]}
const errorText=(e:unknown)=>e instanceof Error?e.message:'Unable to complete usage operation.'
const previousMonth=()=>{const d=new Date(localMonth()+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()-1);return d.toISOString().slice(0,7)}
export default function UsageOperationsPanel({importEnabled,billingEnabled}:{importEnabled:boolean;billingEnabled:boolean}){
 const [overview,setOverview]=useState<Overview|null>(null),[review,setReview]=useState<Review|null>(null),[search,setSearch]=useState(''),[org,setOrg]=useState('')
 const [month,setMonth]=useState(previousMonth),[evidence,setEvidence]=useState(''),[verified,setVerified]=useState(false)
 const [receipt,setReceipt]=useState(''),[amount,setAmount]=useState(''),[received,setReceived]=useState(''),[receiptEvidence,setReceiptEvidence]=useState(''),[receiptVerified,setReceiptVerified]=useState(false)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 async function refresh(query=search){
  const [o,r]=await Promise.all([paymentSettings<{overview:Overview}>('usage_ops_overview',{search:query}),paymentSettings<{review:Review}>('usage_review')])
  setOverview(o.overview);setReview(r.review)
  setOrg(current=>o.overview.accounts.some(a=>a.id===current)?current:o.overview.accounts[0]?.id??'')
 }
 useEffect(()=>{refresh('').catch(e=>setError(errorText(e)))},[])
 async function run(action:string,body:Record<string,unknown>,success:string){
  if(busy)return;setBusy(true);setError('');setNotice('')
  try{await paymentSettings(action,body);await refresh();setNotice(success)
   if(action==='usage_issue'){setEvidence('');setVerified(false)}
   if(action==='usage_receipt'){setReceipt('');setAmount('');setReceived('');setReceiptEvidence('');setReceiptVerified(false)}
  }catch(e){setError(errorText(e))}finally{setBusy(false)}
 }
 const scan=overview?.scan,selected=overview?.accounts.find(a=>a.id===org)
 useEffect(()=>{setVerified(false);setReceiptVerified(false);setEvidence('');setReceipt('');setAmount('');setReceived('');setReceiptEvidence('')},[org])
 useEffect(()=>{setVerified(false)},[scan?.id,scan?.state])
 const complete=scan?.state==='complete'&&scan.completed_at!==null&&Date.now()-Date.parse(scan.completed_at)<86400000
 return <article className="payment-setting-card">
  <h2>Transaction usage statements</h2>
  {!importEnabled&&<p className="payment-destination-status pending">Live wallet import is disabled.</p>}
  {!billingEnabled&&<p className="payment-destination-status pending">Statement issuance and receipt recording are disabled.</p>}
  {error&&<p role="alert" className="alert error">{error}</p>}{notice&&<p role="status" className="alert success">{notice}</p>}
  <div className="payment-destination-status"><b>Wallet reconciliation</b><span>{scan?scan.state+' · '+scan.page_count+' pages imported':'No scan started'}</span>
   {scan?.completed_at&&<span>Completed {dateLabel(scan.completed_at)}</span>}
  </div>
  <div className="usage-actions">
   <button type="button" className="payment-refresh" disabled={busy||!importEnabled} onClick={()=>void run('usage_scan_begin',{},'Wallet scan ready.')}>{scan?.state==='running'?'Resume scan':'Start full wallet scan'}</button>
   <button type="button" className="payment-refresh" disabled={busy||!importEnabled||scan?.state!=='running'} onClick={()=>void run('usage_scan_next',{scan_id:scan?.id},'Wallet page imported.')}>Import next page</button>
   <button type="button" className="payment-refresh" disabled={busy} onClick={()=>void refresh().catch(e=>setError(errorText(e)))}>Refresh</button>
  </div>
  {review&&<><dl>{Object.entries(review.counts).map(([name,count])=><div className="usage-count" key={name}><dt>{name.replaceAll('_',' ')}</dt><dd>{count}</dd></div>)}</dl>
   {review.review_entries.length>0&&<div className="payment-destination-status pending"><b>Unresolved evidence (up to 100)</b><ul className="usage-lines">{review.review_entries.map(r=><li key={r.wallet_entry_id}><span>{dateLabel(r.occurred_at)} · {r.attribution.replaceAll('_',' ')}<small>{r.wallet_entry_id}</small></span><b>{money(r.amount)}</b></li>)}</ul></div>}
  </>}
  <form className="form-stack" onSubmit={e=>{e.preventDefault();void refresh().catch(e=>setError(errorText(e)))}}>
   <label>Find organisation<input value={search} maxLength={120} onChange={e=>setSearch(e.target.value)}/></label><button type="submit" className="payment-refresh" disabled={busy}>Search</button>
  </form>
  <label>Organisation<select value={org} disabled={busy} onChange={e=>{setOrg(e.target.value);setVerified(false);setReceiptVerified(false);setEvidence('');setReceiptEvidence('')}}><option value="">Choose organisation</option>{overview?.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
  {selected&&<p>Current usage account balance: {money(selected.balance)}</p>}
  <form className="form-stack" onSubmit={e=>{e.preventDefault();if(scan&&org&&verified)void run('usage_issue',{organization_id:org,month:month+'-01',scan_id:scan.id,reconciled:verified,verification_reference:evidence},'Statement issued or already exists.')}}>
   <h2>Issue monthly statement</h2>
   <label>Closed billing month<input type="month" value={month} required max={previousMonth()} onChange={e=>{setMonth(e.target.value);setVerified(false)}}/></label>
   <label>Reconciliation evidence reference<input value={evidence} onChange={e=>{setEvidence(e.target.value);setVerified(false)}} minLength={4} maxLength={200} required/></label>
   <label className="payment-check"><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/>I independently reconciled the complete service wallet history and checked the statement period.</label>
   <button type="submit" className="primary" disabled={busy||!billingEnabled||!complete||!org||!verified||evidence.trim().length<4||!month||month>=localMonth()}>Issue statement</button>
  </form>
  <form className="form-stack" onSubmit={e=>{e.preventDefault();if(!org||!receiptVerified||!received)return;void run('usage_receipt',{organization_id:org,reference:receipt,amount:Number(amount),received_at:received+(received.length===16?':00':'')+'+03:00',verification_reference:receiptEvidence,verified_meridian_receipt:true},'Verified receipt recorded or already exists.')}}>
   <h2>Record independently verified usage payment</h2>
   <label>Meridian payment reference<input required value={receipt} maxLength={80} onChange={e=>{setReceipt(e.target.value);setReceiptVerified(false)}}/></label>
   <label>Amount (KES)<input required type="number" min="0.01" step="0.01" value={amount} onChange={e=>{setAmount(e.target.value);setReceiptVerified(false)}}/></label>
   <label>Received date and time (EAT)<input required type="datetime-local" value={received} step="60" onChange={e=>{setReceived(e.target.value);setReceiptVerified(false)}}/></label>
   <label>Independent verification reference<input required minLength={4} maxLength={200} value={receiptEvidence} onChange={e=>{setReceiptEvidence(e.target.value);setReceiptVerified(false)}}/></label>
   <label className="payment-check"><input type="checkbox" checked={receiptVerified} onChange={e=>setReceiptVerified(e.target.checked)}/>I verified that Meridian actually received this payment for this organisation’s usage fees, not tenant rent or subscription.</label>
   <button type="submit" className="primary" disabled={busy||!billingEnabled||!org||!receiptVerified||!receipt||!amount||!received||receiptEvidence.trim().length<4}>Record receipt</button>
  </form>
 </article>
}
