import {useId} from 'react'
import type {TenantInvoice,TenantProfile} from '../data/tenantManagementRepository'
import {Icon,Status,dateLabel,money,monthLabel} from './tenantUi'
import './resident-billing-stitch.css'

const cents=(v:number)=>Math.round(v*100)
export function carriedBalanceEquation(profile:TenantProfile){
  if(profile.balance===null||profile.balanceIssue)return null
  const live=profile.invoices.filter(i=>i.status!=='void')
  // Show a concrete equation only if the original recorded outstanding balances
  // and current invoice exactly reconcile, not the amount carried at issuance.
  if(live.length!==2)return null
  const latest=[...live].sort((a,b)=>b.billing_period_start.localeCompare(a.billing_period_start))[0]
  const prior=live.find(i=>i.id!==latest.id)!
  if(cents(latest.previous_balance)<=0||!latest.carriedFrom.length||latest.carriedFrom.some(s=>s.source_invoice_id!==prior.id||s.informational!==true))return null
  if(cents(latest.carriedFrom.reduce((n,s)=>n+s.amount,0))!==cents(latest.previous_balance))return null
  if(cents(latest.outstanding_amount+prior.outstanding_amount)!==cents(profile.balance))return null
  return {prior,latest,total:profile.balance}
}
export function InvoiceHistory({profile,statementOutstanding}:{profile:TenantProfile;statementOutstanding?:number}){
  const prefix=useId()
  const rows=[...profile.invoices].sort((a,b)=>b.billing_period_start.localeCompare(a.billing_period_start)||a.id.localeCompare(b.id))
  const stale=statementOutstanding!==undefined&&profile.balance!==null&&cents(profile.balance)!==cents(statementOutstanding)
  const eq=stale?null:carriedBalanceEquation(profile)
  const hasCarried=rows.some(i=>i.previous_balance>0)
  const target=(id:string)=>prefix+'-invoice-'+id
  return <section className="rb-history" aria-label="Historical invoices">
    {hasCarried&&<div className="rb-trace-notice" role="note"><Icon name="info"/><div>
      <h3>{eq?'Why recorded outstanding is '+money(eq.total):'Carried-forward balances'}</h3>
      <p>Printed invoice totals can include amounts owed on earlier invoices. Brought-forward amounts are not added twice to the ledger balance.</p>
      {stale&&<p>Historical invoice records and the refreshed statement differ. Refresh the resident record to reconcile the latest figures.</p>}
      {profile.balanceIssue&&<p>{profile.balanceIssue}</p>}
      {eq&&<div className="rb-equation"><div><small>{monthLabel(eq.prior.billing_period_start)} owing</small><strong>{money(eq.prior.outstanding_amount)}</strong></div><span>+</span><div><small>{monthLabel(eq.latest.billing_period_start)} owing</small><strong>{money(eq.latest.outstanding_amount)}</strong></div><span>=</span><div><small>Recorded owing</small><strong>{money(eq.total)}</strong></div></div>}
    </div></div>}
    <section className="rb-card"><header className="rb-card-head"><div><h2>Historical invoices</h2><p>Read-only record of issued invoices and carried balances.</p></div><span className="rb-count">{rows.length} invoice{rows.length===1?'':'s'} shown</span></header>
      {rows.length===0?<div className="rb-empty"><Icon name="receipt_long"/><h3>No invoices yet</h3><p>Finalized invoices will appear after billing is completed.</p></div>:<div className="rb-invoice-list">{rows.map(i=><article id={target(i.id)} tabIndex={-1} className="rb-invoice" key={i.id}>
        <div className="rb-invoice-heading"><div><h3>{monthLabel(i.billing_period_start)} <span>· {i.invoice_number}</span></h3><p>{i.issued_at?'Issued '+dateLabel(i.issued_at)+' · ':''}Due {dateLabel(i.due_date)}</p></div><Status status={i.status}/></div>
        <div className="rb-invoice-metrics">
          <div><small>New charges</small><strong>{money(i.current_charges)}</strong></div>
          {i.previous_balance>0?<><div><small>Brought forward</small><strong>{money(i.previous_balance)}</strong></div><div><small>Printed total</small><strong>{money(i.total_payable)}</strong></div></>:<><div><small>Paid</small><strong>{money(i.paid_amount)}</strong></div><div><small>Still owing</small><strong className={i.outstanding_amount>0?'rb-debt':''}>{money(i.outstanding_amount)}</strong></div></>}
        </div>
        {i.previous_balance>0&&<>
          <div className="rb-outstanding-row"><span>Recorded invoice outstanding</span><strong>{money(i.outstanding_amount)}</strong></div>
          <div className="rb-source"><Icon name="subdirectory_arrow_right"/><div><h4>Carried-forward balance origins</h4>
            {i.carriedFrom.length?i.carriedFrom.map((s,index)=>{const source=rows.find(r=>r.id===s.source_invoice_id);return <div className="rb-source-row" key={index}><span>{source?monthLabel(source.billing_period_start)+' · ':''}{s.invoice_number} · {money(s.amount)}{s.informational===false?' · Requires reconciliation':''}</span>{source&&<button type="button" className="rb-link" onClick={()=>{const el=document.getElementById(target(source.id));el?.focus({preventScroll:true});el?.scrollIntoView({block:'start'})}}>View {source.invoice_number} <Icon name="arrow_downward"/></button>}</div>}):<p>Source invoice links are unavailable for this carried balance.</p>}
            {i.carriedFrom.length>0&&i.carriedFrom.every(s=>s.informational===true)&&<p>The carried balance is a reference to earlier invoices, not a new receivable.</p>}
            {i.chargeLines?.length&&cents(i.chargeLines.reduce((n,l)=>n+l.amount,0))===cents(i.current_charges)?<p>New charges: {i.chargeLines.map(l=>l.description+' '+money(l.amount)).join(' + ')}.</p>:null}
          </div></div>
        </>}
      </article>)}</div>}
    </section>
  </section>
}
