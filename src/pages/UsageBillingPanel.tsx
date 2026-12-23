import { useEffect,useState } from 'react'
import { paymentSettings } from '../lib/paymentSettings'

type Statement={id:string;period_start:string;issued_at:string;charges:number;refunds:number;opening_balance:number;closing_balance:number}
type Receipt={id:string;reference:string;amount:number;received_at:string}
type Account={organization_id:string;outstanding:number;credit:number;charges:number;refunds:number;paid:number;statement_count:number;receipt_count:number;statement_offset:number;receipt_offset:number;page_size:number;statements:Statement[];receipts:Receipt[]}
type Preview={charges:number;refunds:number;net:number;held_entries:number;entries:number}
type Detail=Omit<Statement,'issued_at'> & {line_count:number;lines:{wallet_entry_id:string;occurred_at:string;category:string;amount:number}[]}
export const money=(amount:number)=>new Intl.NumberFormat('en-KE',{style:'currency',currency:'KES'}).format(amount)
export const localMonth=()=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit'}).formatToParts(new Date());return parts.find(p=>p.type==='year')?.value+'-'+parts.find(p=>p.type==='month')?.value}
export const monthLabel=(s:string)=>new Intl.DateTimeFormat('en-KE',{timeZone:'UTC',month:'long',year:'numeric'}).format(new Date(s+'T00:00:00Z'))
export const dateLabel=(s:string)=>new Intl.DateTimeFormat('en-KE',{timeZone:'Africa/Nairobi',dateStyle:'medium'}).format(new Date(s))
const message=(e:unknown)=>e instanceof Error?e.message:'Unable to load usage billing.'

function Pagination({offset,count,size,onPage}:{offset:number;count:number;size:number;onPage:(n:number)=>void}){
 return <div className="usage-actions"><button type="button" className="payment-refresh" disabled={offset===0} onClick={()=>onPage(Math.max(0,offset-size))}>Previous</button><span>{count===0?'0 records':offset>=count?'No records on this page':(offset+1)+'–'+Math.min(offset+size,count)+' of '+count}</span><button type="button" className="payment-refresh" disabled={offset+size>=count||offset+size>1000000} onClick={()=>onPage(offset+size)}>Next</button></div>
}
export default function UsageBillingPanel({organizationId}:{organizationId:string}){
 const [loaded,setAccount]=useState<Account|null>(null),[month,setMonth]=useState(localMonth),[preview,setPreview]=useState<Preview|null>(null)
 const [selected,setSelected]=useState(''),[detail,setDetail]=useState<Detail|null>(null),[offset,setOffset]=useState(0)
 const [error,setError]=useState(''),[previewError,setPreviewError]=useState(''),[detailError,setDetailError]=useState('')
 const [revision,setRevision]=useState(0)
 const [statementOffset,setStatementOffset]=useState(0),[receiptOffset,setReceiptOffset]=useState(0)
 const account=loaded?.organization_id===organizationId&&loaded.statement_offset===statementOffset&&loaded.receipt_offset===receiptOffset?loaded:null
 useEffect(()=>{let current=true;setAccount(null);setError('')
  paymentSettings<{account:Account}>('usage_account_page',{organization_id:organizationId,statement_offset:statementOffset,receipt_offset:receiptOffset}).then(r=>{if(current)setAccount(r.account)}).catch(e=>{if(current)setError(message(e))})
  return()=>{current=false}
 },[organizationId,revision,statementOffset,receiptOffset])
 useEffect(()=>{let current=true;setPreview(null);setPreviewError('')
  if(month)paymentSettings<{preview:Preview}>('usage_preview',{organization_id:organizationId,month:month+'-01'}).then(r=>{if(current)setPreview(r.preview)}).catch(e=>{if(current)setPreviewError(message(e))})
  return()=>{current=false}
 },[organizationId,month,revision])
 useEffect(()=>{let current=true;setDetail(null);setDetailError('')
  if(selected)paymentSettings<{statement:Detail}>('usage_statement_detail',{organization_id:organizationId,statement_id:selected,offset}).then(r=>{if(current)setDetail(r.statement)}).catch(e=>{if(current)setDetailError(message(e))})
  return()=>{current=false}
 },[organizationId,selected,offset,revision])
 return <article className="payment-setting-card">
  <div><h2>Usage account</h2><p>PalPluss transaction fees are separate from rent and subscription fees.</p></div>
  {error?<p role="alert" className="alert error">{error}</p>:account?<div className="payment-destination-status">
   <b>{account.outstanding>0?'Outstanding usage fees':account.credit>0?'Available usage credit':'No outstanding usage fees'}</b><strong>{money(account.outstanding||account.credit)}</strong>
  </div>:<p>Loading statement account…</p>}
  {account&&<dl><dt>Issued charges (all time)</dt><dd>{money(account.charges)}</dd><dt>Issued refunds</dt><dd>{money(account.refunds)}</dd><dt>Recorded payments</dt><dd>{money(account.paid)}</dd></dl>}
  <label>Usage month<input type="month" max={localMonth()} value={month} onChange={e=>setMonth(e.target.value)}/></label>
  {previewError?<p role="alert" className="alert error">{previewError}</p>:preview?<><dl>
   <dt>Verified charges</dt><dd>{money(preview.charges)}</dd><dt>Refunds</dt><dd>{money(preview.refunds)}</dd><dt>Net usage</dt><dd>{money(preview.net)}</dd>
  </dl><p>Provisional usage, not a bill.{preview.held_entries>0?' Some entries are still under review.':''}</p></>:<p>Loading monthly usage…</p>}
  {account&&<>
   <h2>Issued statements</h2>{account.statements.length===0?<p>No statements issued yet.</p>:<div className="usage-history">{account.statements.map(s=><button key={s.id} type="button" className="payment-refresh" onClick={()=>{setSelected(s.id);setOffset(0)}}>{monthLabel(s.period_start)} · {money(s.charges-s.refunds)} net usage</button>)}</div>}
   <Pagination offset={statementOffset} count={account.statement_count} size={account.page_size} onPage={n=>{setStatementOffset(n);setSelected('');setOffset(0)}}/>
   {selected&&<>{detailError?<p role="alert" className="alert error">{detailError}</p>:detail?<section className="payment-destination-status">
    <b>{monthLabel(detail.period_start)} statement</b><dl><dt>Opening balance</dt><dd>{money(detail.opening_balance)}</dd><dt>Charges</dt><dd>{money(detail.charges)}</dd><dt>Refunds</dt><dd>{money(detail.refunds)}</dd><dt>Balance at issuance</dt><dd>{money(detail.closing_balance)}</dd></dl>
    {detail.lines.length===0?<p>No usage entries.</p>:<ul className="usage-lines">{detail.lines.map(l=><li key={l.wallet_entry_id}><span>{dateLabel(l.occurred_at)} · {l.category==='charge'?'Charge':'Refund'}</span><b>{money(l.amount)}</b></li>)}</ul>}
    <div className="usage-actions"><button type="button" className="payment-refresh" disabled={offset===0} onClick={()=>setOffset(o=>Math.max(0,o-100))}>Previous</button><button type="button" className="payment-refresh" disabled={offset+100>=detail.line_count} onClick={()=>setOffset(o=>o+100)}>Next</button></div>
   </section>:<p>Loading statement…</p>}</>}
   <h2>Recorded payments to Meridian</h2>{account.receipts.length===0?<p>No usage payments recorded.</p>:<ul className="usage-lines">{account.receipts.map(r=><li key={r.id}><span>{dateLabel(r.received_at)} · {r.reference}</span><b>{money(r.amount)}</b></li>)}</ul>}
   <Pagination offset={receiptOffset} count={account.receipt_count} size={account.page_size} onPage={setReceiptOffset}/>
  </>}
  <button type="button" className="payment-refresh" onClick={()=>setRevision(n=>n+1)}>Refresh usage</button>
 </article>
}
