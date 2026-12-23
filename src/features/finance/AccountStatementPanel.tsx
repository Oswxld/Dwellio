import StatementExport from './StatementExport'
import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {fetchAccountStatement,type AccountStatement,type StatementEntry,type StatementKind,type StatementScope} from './statementRepository'
import './account-statement.css'
const money=(v:number)=>'KSh '+v.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})
const date=(v:string)=>new Intl.DateTimeFormat('en-KE',{timeZone:'Africa/Nairobi',day:'numeric',month:'short',year:'numeric'}).format(new Date(v))
const monthNow=()=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit'}).formatToParts(new Date());return parts.find(p=>p.type==='year')?.value+'-'+parts.find(p=>p.type==='month')?.value}
const labels:Record<StatementKind,string>={invoice:'Invoice issued',payment:'Payment received',credit:'Invoice credit',debit:'Additional debit',deposit:'Deposit applied',reversal:'Payment reversed'}
function InvoiceReference({id,label,tenant}:{id:string|null;label:string;tenant:boolean}){
 return tenant&&id?<Link className="as-link" to={`/tenant/invoices/${id}`}>{label}</Link>:<span>{label}</span>
}
function Entry({e,tenant}:{e:StatementEntry;tenant:boolean}){
 const d=e.details
 return <article className={`as-entry as-${e.kind}`}>
  <div className="as-entry-top">
   <div><strong>{labels[e.kind]}</strong><div className="as-entry-date">{date(e.occurred_at)}{e.reference&&' · '}{e.reference&&<InvoiceReference id={e.invoice_id} label={e.reference} tenant={tenant}/>}</div>
    {e.property_name&&<small>{e.property_name} · {e.unit_name}</small>}
   </div>
   <div className="as-entry-value"><strong>{money(e.amount)}</strong><small>{e.kind==='payment'?'Gross receipt':e.kind==='invoice'?'Receivable charges':e.kind==='reversal'?'Deducted':e.kind==='credit'||e.kind==='deposit'?'Non-cash reduction':'Additional receivable'}</small></div>
  </div>
  {e.kind==='invoice'&&<details className="as-details"><summary>Current invoice breakdown</summary>
   <dl className="as-breakdown"><dt>Status</dt><dd>{d.status?.replaceAll('_',' ')}</dd><dt>Debits</dt><dd>{money(d.debits!)}</dd><dt>Credits</dt><dd>{money(d.credits!)}</dd>
    <dt>Deposit applied</dt><dd>{money(d.deposits!)}</dd><dt>Net cash allocated</dt><dd>{money(d.net_allocated!)}</dd><dt>Outstanding</dt><dd>{money(d.outstanding!)}</dd>
    {d.carried_forward!>0&&<><dt>Carried forward (reference only)</dt><dd>{money(d.carried_forward!)}</dd></>}
   </dl>
  </details>}
  {e.kind==='payment'&&<>
    <div className="as-payment-meta"><span>{d.method?.replaceAll('_',' ')}</span><span>Net receipt: <b>{money(d.net_amount!)}</b></span>{d.reversed&&<span className="as-reversal-note">Reversed{d.reversed_at?' · '+date(d.reversed_at):''}</span>}</div>
    <details className="as-details"><summary>{d.allocation_count} original allocation{d.allocation_count===1?'':'s'}</summary>
      <p>Gross applied to non-void invoices: {money(d.allocated_gross!)}</p>
      {d.unapplied!>0&&<p>Not applied to non-void invoices: {money(d.unapplied!)}</p>}
      {d.allocations?.length===0&&<p>No invoice allocations recorded.</p>}
      {d.allocations?.map(a=><div className="as-allocation" key={a.id}><div><InvoiceReference id={a.status==='void'?null:a.invoice_id} label={a.invoice_number} tenant={tenant}/><small>{a.property_name} · {a.unit_name}{a.status==='void'?' · Voided invoice':''}{d.reversed?' · Reversed':''}</small></div><strong>{money(a.amount)}</strong></div>)}
      {d.allocation_count!>(d.allocations?.length??0)&&<p>Showing the first {d.allocations?.length} of {d.allocation_count} original allocations. Refer to the invoice register for individual invoice records.</p>}
    </details></>}
  {e.kind==='reversal'&&<p className="as-reversal-note">Original receipt: {d.original_receipt||'Reference unavailable'}. Original payment history is retained.</p>}
 </article>
}
export default function AccountStatementPanel({scope}:{scope:StatementScope}){
 const [month,setMonth]=useState(''),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0)
 const [result,setResult]=useState<AccountStatement|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('')
 const {mode,organizationId,tenantId}=scope
 useEffect(()=>{let live=true;setLoading(true);setError('');setResult(null)
  fetchAccountStatement({mode,organizationId,tenantId},month||null,offset).then(s=>{if(live)setResult(s)}).catch(e=>{if(live)setError(e instanceof Error?e.message:'Statement unavailable.')}).finally(()=>{if(live)setLoading(false)})
  return()=>{live=false}
 },[mode,organizationId,tenantId,month,offset,revision])
 const s=result?.tenant_id===tenantId&&result.organization_id===organizationId&&result.period_start===(month?month+'-01':null)&&result.offset===offset?result:null
 const summary=s?.summary
 return <section className="as-panel" aria-label="Account statement">
  <div className="as-head"><div><h2>Account statement</h2><p>Current balance across all invoices{ s ? ' · As of '+date(s.as_of) : ''}</p></div>
   <button type="button" className="as-button" disabled={loading} onClick={()=>setRevision(v=>v+1)}>Refresh</button></div>
  {error&&<p className="as-warning" role="alert">{error}</p>}
  {loading?<p role="status" className="as-empty">Loading statement…</p>:summary&&<>
   {summary.balance_mismatch_count>0&&<p className="as-warning" role="alert">{summary.balance_mismatch_count} recorded invoice balance(s) need reconciliation. Contact management to verify outstanding amounts.</p>}
   <div className="as-metrics">
    <div className="as-highlight"><small>Current outstanding</small><strong>{money(summary.outstanding)}</strong></div>
    <div><small>Overdue arrears</small><strong>{money(summary.arrears)}</strong></div>
    <div><small>Gross receipts</small><strong>{money(summary.cash_received)}</strong></div>
    <div><small>Recorded reversals</small><strong>{money(summary.cash_reversed)}</strong></div>
    <div><small>Net receipts</small><strong>{money(summary.cash_net)}</strong></div>
    <div><small>Cash allocated (net)</small><strong>{money(summary.allocated_net)}</strong></div>
   </div>
   <dl className="as-breakdown as-summary-breakdown"><dt>Receivables + debits</dt><dd>{money(summary.assessed)}</dd><dt>Credits applied</dt><dd>{money(summary.credits)}</dd><dt>Deposit offsets</dt><dd>{money(summary.deposits)}</dd><dt>Net expected</dt><dd>{money(summary.expected)}</dd>
    {summary.unapplied_cash>0&&<><dt>Cash not applied to non-void invoices</dt><dd>{money(summary.unapplied_cash)}</dd></>}
    {summary.undated_outstanding>0&&<><dt>Outstanding with no due date</dt><dd>{money(summary.undated_outstanding)}</dd></>}
   </dl>
   {summary.unapplied_cash>0&&<p className="as-note">Unapplied cash is shown for reconciliation. It is not automatically deducted from your invoice balance.</p>}
  </>}
  <div className="as-activity-heading"><div><h3>Account activity</h3><p>Filter by transaction date. The summary remains current across all months.</p></div>
   <div className="as-filter"><label>Activity month<input type="month" value={month} max={monthNow()} min="2000-01" onChange={e=>{if(!e.target.value||e.target.value<=monthNow()){setMonth(e.target.value);setOffset(0)}}}/></label>
    {s&&!loading&&<StatementExport key={mode+organizationId+tenantId+month+offset} scope={scope} statement={s} month={month}/>}
    {month&&<button type="button" className="as-button" onClick={()=>{setMonth('');setOffset(0)}}>All months</button>}
   </div>
  </div>
  {loading?<p className="as-empty">Loading account activity…</p>:!s?<p className="as-empty">Account activity unavailable.</p>:s.entries.length===0?<p className="as-empty">No account activity in this period.</p>:<div className="as-list">{s.entries.map(e=><Entry key={e.kind+e.id} e={e} tenant={mode==='tenant'}/>)}</div>}
  {s&&<div className="as-pagination"><button className="as-button" type="button" disabled={offset===0||loading} onClick={()=>setOffset(v=>Math.max(0,v-s.limit))}>Previous</button><span>{s.activity_count===0?'0 entries':s.entries.length===0?'No entries on this page':`${offset+1}–${Math.min(offset+s.entries.length,s.activity_count)} of ${s.activity_count}`}</span><button className="as-button" type="button" disabled={offset+s.limit>=s.activity_count||offset+s.limit>100000||loading} onClick={()=>setOffset(v=>v+s.limit)}>Next</button></div>}
 </section>
}
