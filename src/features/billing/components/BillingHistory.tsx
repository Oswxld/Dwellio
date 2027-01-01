import {useEffect, useRef, useState} from 'react'
import type {BillingDashboardData, FinalizedInvoiceRow} from '../data/types'
import {fetchHistoricalInvoice} from '../data/billingRepository'

export function CycleIcon({name}:{name:string}){
  return <span aria-hidden="true" className="material-symbols-outlined">{name}</span>
}
const amount=(n:number)=>'KSh '+n.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})
function status(row:FinalizedInvoiceRow){
  if(row.status==='paid'||row.outstanding_amount===0)return 'Paid'
  return row.total_paid>0?'Part-paid':'Unpaid'
}

function HistoricalInvoice({row,close}:{row:FinalizedInvoiceRow;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [record,setRecord]=useState<Awaited<ReturnType<typeof fetchHistoricalInvoice>>>()
  const [failed,setFailed]=useState(false)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    const node=dialog.current!
    node.showModal()
    return ()=>node.close()
  },[])
  useEffect(()=>{
    let active=true
    setFailed(false)
    fetchHistoricalInvoice(row).then(data=>{if(active)setRecord(data)})
      .catch(()=>{if(active)setFailed(true)})
    return ()=>{active=false}
  },[row,retry])
  return <dialog ref={dialog} className="bc-dialog" aria-labelledby="bc-number" onCancel={close}>
    <div className="bc-row"><span className="bc-badge"><CycleIcon name="lock"/>Historical invoice</span>
      <button className="bc-btn" aria-label="Close invoice" onClick={close}><CycleIcon name="close"/></button></div>
    <h2 id="bc-number">{row.invoice_number}</h2>
    <p>{row.tenantName} · Unit {row.unitName} · {status(row)}</p>
    {failed?<div role="alert">Invoice details could not be loaded. <button className="bc-btn" onClick={()=>setRetry(n=>n+1)}>Retry</button></div>:
      !record?<p role="status">Loading invoice…</p>:<>
      <dl>
        {record.charges.map(c=><div className="bc-row" key={c.id}><dt>{c.description}</dt><dd>{amount(Number(c.amount))}</dd></div>)}
        {row.previous_balance!==0&&<div className="bc-row"><dt>Previous balance</dt><dd>{amount(row.previous_balance)}</dd></div>}
        <div className="bc-row"><dt>Total billed</dt><dd>{amount(row.total_invoiced)}</dd></div>
        <div className="bc-row"><dt>Outstanding</dt><dd>{amount(row.outstanding_amount)}</dd></div>
      </dl>
      {record.receipts.length>0&&<section><h3>Settlement recorded</h3>{record.receipts.map(r=><p key={r.id}>{r.method.replaceAll('_',' ')} {r.reference&&'· Ref '+r.reference} · {new Date(r.date).toLocaleDateString('en-KE',{dateStyle:'medium',timeZone:'Africa/Nairobi'})} · {amount(r.amount)}</p>)}</section>}
      <p>Historical records cannot be edited or re-sent.</p></>}
  </dialog>
}

export default function BillingHistory({dashboard,invoices,month,current,jump,previous,viewPrevious}:{
  dashboard:BillingDashboardData;invoices:FinalizedInvoiceRow[];month:string;current:string;jump:()=>void;previous:string;viewPrevious:()=>void
}){
  const [drafts,setDrafts]=useState(!invoices.length)
  const [selected,setSelected]=useState<FinalizedInvoiceRow|null>(null)
  const billed=new Set(invoices.map(i=>i.bill_draft_id))
  const remaining=dashboard.drafts.filter(d=>!billed.has(d.id))
  const total=invoices.reduce((sum,i)=>sum+Math.round(i.total_invoiced*100),0)/100
  return <>
    <section className="bc-card bc-row bc-history"><div><h2>{month} · Read-only historical cycle</h2>
      <p>Draft generation, rate edits and invoice messaging are disabled for historical cycles.</p></div>
      <button className="bc-btn" onClick={jump}>Jump to {current}</button>
    </section>
    {!dashboard.drafts.length&&!invoices.length?<section className="bc-card bc-empty">
      <CycleIcon name="event_busy"/><h2>No records for {month}</h2><p>This month has no drafts or finalised invoices.</p>
      {previous&&<button className="bc-btn" onClick={viewPrevious}>View {previous}</button>}
    </section>:<>
      <dl className="bc-stats">
        <div><dt>Unapproved drafts</dt><dd>{remaining.filter(d=>d.status!=='approved').length}</dd></div>
        <div><dt>Approved drafts</dt><dd>{remaining.filter(d=>d.status==='approved').length}</dd></div>
        <div><dt>Finalised invoices</dt><dd>{invoices.length} · {amount(total)}</dd></div>
      </dl>
      <section className="bc-card">
        <div className="bc-tabs">
          <button aria-pressed={!drafts} onClick={()=>setDrafts(false)}>Finalised invoices ({invoices.length})</button>
          <button aria-pressed={drafts} onClick={()=>setDrafts(true)}>Historical draft records ({dashboard.drafts.length})</button>
        </div>
        {drafts?dashboard.drafts.map(d=><div key={d.id} className="bc-item"><strong>Unit {d.unitName} · {d.tenantName}</strong><span>{d.status}</span><strong>{amount(d.total_payable)}</strong></div>):
          invoices.map(i=><div className="bc-item" key={i.id}><div><strong>{i.invoice_number}</strong><p>Unit {i.unitName} · {i.tenantName}</p></div>
            <span className={'bc-badge '+(status(i)==='Paid'?'':'bc-warn')}>{status(i)}</span><strong>{amount(i.total_invoiced)}</strong>
            <button className="bc-btn" onClick={()=>setSelected(i)}>View invoice</button></div>)}
        {!drafts&&!invoices.length&&<p>No finalised invoices.</p>}
      </section>
    </>}
    {selected&&<HistoricalInvoice row={selected} close={()=>setSelected(null)}/>}
  </>
}
