import StatementExport from './StatementExport'
import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {fetchAccountStatement,type AccountStatement,type StatementEntry,type StatementKind,type StatementScope,type StatementSummary as Summary} from './statementRepository'
import './account-statement.css'
const money=(v:number)=>'KSh '+v.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})
const signed=(v:number,sign:'+'|'−')=>sign+' '+money(Math.abs(v))
const date=(v:string)=>new Intl.DateTimeFormat('en-KE',{timeZone:'Africa/Nairobi',day:'numeric',month:'short',year:'numeric'}).format(new Date(v))
const dateTime=(v:string)=>date(v)+' · '+new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(v))+' EAT'
const monthNow=()=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit'}).formatToParts(new Date());return parts.find(p=>p.type==='year')?.value+'-'+parts.find(p=>p.type==='month')?.value}
const monthName=(v:string)=>new Intl.DateTimeFormat('en-KE',{timeZone:'Africa/Nairobi',month:'long',year:'numeric'}).format(new Date(v+'-01T12:00:00Z'))
const labels:Record<StatementKind,string>={invoice:'Invoice',payment:'Cash receipt',credit:'Credit adjustment',debit:'Debit adjustment',deposit:'Deposit application',reversal:'Receipt reversal'}
const symbols:Record<StatementKind,string>={invoice:'receipt_long',payment:'payments',credit:'remove_circle_outline',debit:'add_circle_outline',deposit:'savings',reversal:'undo'}
const Icon=({name}:{name:string})=><span className="material-symbols-outlined" aria-hidden="true">{name}</span>
function InvoiceReference({id,label,tenant}:{id:string|null;label:string;tenant:boolean}){
 return tenant&&id?<Link className="as-link" to={`/tenant/invoices/${id}`}>{label}</Link>:<span>{label}</span>
}
export function StatementEntryCard({e,tenant,initialExpanded=false}:{e:StatementEntry;tenant:boolean;initialExpanded?:boolean}){
 const d=e.details
 const [expanded,setExpanded]=useState(initialExpanded)
 const cash=e.kind==='payment', reversed=cash&&d.reversed
 const badge=e.kind==='reversal'?'Reversed':reversed?'Original retained · Reversed':cash?'Cash':e.kind==='invoice'?null:'Non-cash'
 const amount=e.kind==='invoice'?money(e.amount):signed(e.amount,['payment','debit'].includes(e.kind)?'+':'−')
 return <article className={`as-entry as-${e.kind}`}>
  <div className="as-entry-top"><span className={'as-entry-icon'+(e.kind==='reversal'||reversed?' as-reversed-icon':'')}><Icon name={symbols[e.kind]}/></span>
   <div className="as-entry-ident"><div className="as-entry-title"><strong>{labels[e.kind]}{e.reference&&<> · <InvoiceReference id={e.invoice_id} label={e.reference} tenant={tenant}/></>}</strong>
   {badge&&<span className={'as-badge '+(e.kind==='reversal'||reversed?'as-badge-danger':cash?'as-badge-good':'as-badge-neutral')}>{badge}</span>}</div>
   <div className="as-entry-date">{dateTime(e.occurred_at)}{cash&&d.method?' · '+d.method.replaceAll('_',' '):''}{e.kind==='invoice'?' · New receivable charges':''}</div>
   {e.property_name&&<small>{e.property_name} · {e.unit_name}</small>}
   {e.kind==='reversal'&&<p className="as-reversal-note">Original receipt: {d.original_receipt||'Reference unavailable'}. Original details retained for audit.</p>}
   {reversed&&<p className="as-reversal-note">Original amount preserved; net receipt {money(d.net_amount!)}{d.reversed_at?' · Reversed '+date(d.reversed_at):''}.</p>}
   </div>
   <div className="as-entry-value"><strong>{amount}</strong>{cash&&<button type="button" className="as-link-button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?'Hide allocations':'View allocations'} <Icon name={expanded?'expand_less':'expand_more'}/></button>}</div>
  </div>
  {e.kind==='invoice'&&<details className="as-details"><summary>Current invoice breakdown</summary>
   <dl className="as-breakdown"><dt>Status</dt><dd>{d.status?.replaceAll('_',' ')}</dd><dt>Debits</dt><dd>{money(d.debits!)}</dd><dt>Credits</dt><dd>{money(d.credits!)}</dd>
    <dt>Deposit applied</dt><dd>{money(d.deposits!)}</dd><dt>Net cash allocated</dt><dd>{money(d.net_allocated!)}</dd><dt>Outstanding</dt><dd>{money(d.outstanding!)}</dd>
    {d.carried_forward!>0&&<><dt>Carried forward (reference only)</dt><dd>{money(d.carried_forward!)}</dd></>}
   </dl></details>}
  {cash&&expanded&&<div className="as-allocations">
    <h4>Original payment allocations</h4><p>Gross applied to non-void invoices: <strong>{money(d.allocated_gross!)}</strong>{d.reversed?' · Original allocations preserved for audit; no net cash credited.':''}</p>
    {d.unapplied!>0&&<p>Not applied to non-void invoices: {money(d.unapplied!)}</p>}
    {!d.allocations?.length&&<p>No invoice allocations recorded.</p>}
    {d.allocations?.map(a=><div className="as-allocation" key={a.id}><div><InvoiceReference id={a.status==='void'?null:a.invoice_id} label={a.invoice_number} tenant={tenant}/><small>{a.property_name} · {a.unit_name}{a.status==='void'?' · Voided invoice':''}{d.reversed?' · Reversed':''}</small></div><strong>{money(a.amount)}</strong></div>)}
    {d.allocation_count!>(d.allocations?.length??0)&&<p>Showing the first {d.allocations?.length} of {d.allocation_count} original allocations.</p>}
  </div>}
 </article>
}
export function statementWarnings(s:Summary){
 return [
  ...(s.balance_mismatch_count>0?[{icon:'warning',title:'Unreconciled records ('+s.balance_mismatch_count+' invoice'+(s.balance_mismatch_count===1?'':'s')+')',description:'Recorded invoice balances differ from their ledger calculation. Review these records before settlement.'}]:[]),
  ...(s.unapplied_cash>0?[{icon:'payments',title:'Unapplied cash: '+money(s.unapplied_cash),description:'Cash has not been applied to non-void invoices. Review allocations before final settlement; it is not automatically deducted from outstanding.'}]:[]),
  ...(s.undated_outstanding>0?[{icon:'event_busy',title:'Undated balances detected',description:money(s.undated_outstanding)+' outstanding has no due date and is excluded from overdue aging.'}]:[]),
 ]
}
export function StatementSummaryCard({statement,stale=false,onRefresh}:{statement:AccountStatement;stale?:boolean;onRefresh?:()=>void}){
 const s=statement.summary,warnings=statementWarnings(s)
 const metrics=[['Outstanding',s.outstanding],['Overdue arrears',s.arrears],['Gross receipts',s.cash_received],['Reversals',s.cash_reversed],['Net receipts',s.cash_net],['Net cash allocated',s.allocated_net]] as const
 return <>{warnings.length>0&&<div className="as-warnings" aria-label="Reconciliation warnings">{warnings.map(w=><div className="as-warning" role="note" key={w.title}><Icon name={w.icon}/><div><strong>{w.title}</strong><p>{w.description}</p></div></div>)}</div>}
 <section className="as-summary" aria-label="All-time account statement">
 <header className="as-head"><div><h2>All-time account statement</h2><p>{stale?'Last loaded all-time summary':'Current all-time summary'} · As of {date(statement.as_of)}</p></div><span className={'as-badge '+(warnings.length?'as-badge-warning':'as-badge-good')}><Icon name={warnings.length?'warning':'verified'}/>{warnings.length?'Needs review':'Ledger reconciled'}</span>{onRefresh&&<button type="button" className="as-button" disabled={stale} onClick={onRefresh}><Icon name="refresh"/>Refresh</button>}</header>
 <div className="as-metrics">{metrics.map(([label,value],index)=><div className={index===0?'as-highlight':''} key={label}><small>{label}</small><strong>{money(value)}</strong></div>)}</div>
 <section className="as-noncash"><div><h3>Receivables &amp; non-cash adjustments</h3><p className="as-note">Distinguished from cash receipts</p></div><dl className="as-breakdown as-summary-breakdown"><dt>Receivables + debits</dt><dd>{money(s.assessed)}</dd><dt>Credits (non-cash)</dt><dd>{signed(s.credits,'−')}</dd><dt>Deposit offsets</dt><dd>{signed(s.deposits,'−')}</dd><dt>Net expected</dt><dd>{money(s.expected)}</dd></dl></section>
 </section></>
}
export function isBlankStatement(s:AccountStatement){
 return s.period_start===null&&s.activity_count===0&&Object.values(s.summary).every(v=>v===0)
}
export function StatementBlank({name,onRefresh}:{name:string;onRefresh:()=>void}){
 return <section className="as-summary as-blank"><span className="as-empty-icon"><Icon name="receipt_long"/></span><h2>No billing records yet</h2><p>No invoices, receipts, or adjustments have been posted for {name}. Billing records will appear once posted.</p><button type="button" className="as-button" onClick={onRefresh}><Icon name="refresh"/>Refresh statement</button></section>
}
export default function AccountStatementPanel({scope,onSummary,onRefresh}:{scope:StatementScope;onSummary?:(value:AccountStatement|null)=>void;onRefresh?:()=>void}){
 const [month,setMonth]=useState(''),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0)
 const [result,setResult]=useState<AccountStatement|null>(null),[snapshot,setSnapshot]=useState<{mode:StatementScope['mode'];statement:AccountStatement}|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('')
 const {mode,organizationId,tenantId}=scope, limit=mode==='landlord'?6:25
 const [request,setRequest]=useState('')
 const requestKey=JSON.stringify([mode,organizationId,tenantId,month,offset,revision])
 useEffect(()=>{let live=true;setLoading(true);setError('');setResult(null);setRequest(requestKey)
  fetchAccountStatement({mode,organizationId,tenantId},month||null,offset,limit).then(s=>{if(live){setResult(s);setSnapshot({mode,statement:s});onSummary?.(s)}}).catch(e=>{if(live){setError(e instanceof Error?e.message:'Statement unavailable.');setSnapshot(null);onSummary?.(null)}}).finally(()=>{if(live)setLoading(false)})
  return()=>{live=false}
 },[mode,organizationId,tenantId,month,offset,revision,limit,requestKey,onSummary])
 const currentRequest=request===requestKey, pending=loading||!currentRequest
 const s=currentRequest&&result?.tenant_id===tenantId&&result.organization_id===organizationId&&result.period_start===(month?month+'-01':null)&&result.offset===offset?result:null
 const allTime=snapshot?.mode===mode&&snapshot.statement.tenant_id===tenantId&&snapshot.statement.organization_id===organizationId?snapshot.statement:null
 function refresh(){if(onRefresh)onRefresh();else setRevision(v=>v+1)}
 return <section className="as-panel" aria-label="Account statement">
  {allTime&&isBlankStatement(allTime)&&!month&&!pending?<StatementBlank name={allTime.tenant_name} onRefresh={refresh}/>:<>
  {allTime?<StatementSummaryCard statement={allTime} stale={pending} onRefresh={refresh}/>:<div className="as-summary"><header className="as-head"><div><h2>All-time account statement</h2><p>Current balance across all invoices</p></div><button type="button" className="as-button" disabled={pending} onClick={refresh}><Icon name="refresh"/>Refresh</button></header>{pending?<p role="status" className="as-empty">Loading statement…</p>:<p className="as-empty">All-time statement unavailable.</p>}</div>}
  <section className="as-activity" aria-label="Account activity">
  <div className="as-activity-heading"><div><h3>Account activity{month?' · '+monthName(month):''}</h3><p>Read-only ledger. All-time totals are independent of activity filters.</p></div>
   <div className="as-filter"><label>Activity month<input type="month" value={month} max={monthNow()} min="2000-01" onChange={e=>{if(!e.target.value||(/^\d{4}-\d{2}$/.test(e.target.value)&&e.target.value>='2000-01'&&e.target.value<=monthNow())){setMonth(e.target.value);setOffset(0)}}}/></label>
    {month&&<button type="button" className="as-button" onClick={()=>{setMonth('');setOffset(0)}}>All months</button>}
    {s&&!pending&&<StatementExport key={requestKey} scope={scope} statement={s} month={month}/>}
   </div>
  </div>
  {currentRequest&&error&&<div role="alert" className="as-warning"><Icon name="error"/><div><strong>Could not load account activity</strong><p>{error}</p><button type="button" className="as-button" onClick={()=>setRevision(v=>v+1)}>Retry</button></div></div>}
  {pending?<p role="status" className="as-empty">Loading account activity…</p>:!s?<p className="as-empty">Account activity unavailable.</p>:s.entries.length===0?<p className="as-empty">No account activity in this period.</p>:<div className="as-list">{s.entries.map(e=><StatementEntryCard key={e.kind+e.id} e={e} tenant={mode==='tenant'}/>)}</div>}
  {s&&<div className="as-pagination"><span>{s.activity_count===0?'0 entries':s.entries.length===0?'No entries on this page':`Showing ${offset+1}–${Math.min(offset+s.entries.length,s.activity_count)} of ${s.activity_count} entries`}</span><div><button className="as-button" type="button" disabled={offset===0||pending} onClick={()=>setOffset(v=>Math.max(0,v-s.limit))}>Previous</button><button className="as-button" type="button" disabled={offset+s.limit>=s.activity_count||offset+s.limit>100000||pending} onClick={()=>setOffset(v=>v+s.limit)}>Next</button></div></div>}
 </section></>}
 </section>
}
