import type { ReactNode } from 'react'
import type { MoveOutCharge, MoveOutVerification, SettlementFigures } from '../data/moveOutRepository'
import { Icon, money } from './tenantUi'
import { inspectionTimestamp, projectedChargeSubtotal } from './MoveOutInspectionViews'
import './move-out-settlement-stitch.css'

type Draft = {arrears_total:number|null;inspection_total:number;additional_total:number;deposit_held:number|null;deposit_applied:number|null;tenant_payable:number|null;deposit_refundable:number|null}
export function indicativeFigures(arrears:number|null,charges:number,agreed:number|null):Draft {
  const cents=(v:number|null)=>v!==null&&Number.isFinite(v)&&v>=0?Math.round(v*100):null
  const a=cents(arrears),c=cents(charges)??0,d=cents(agreed)
  const total=a===null?null:a+c
  return {arrears_total:a===null?null:a/100,inspection_total:c/100,additional_total:0,deposit_held:d===null?null:d/100,
    deposit_applied:total===null||d===null?null:Math.min(d,total)/100,tenant_payable:total===null||d===null?null:Math.max(0,total-d)/100,
    deposit_refundable:total===null||d===null?null:Math.max(0,d-total)/100}
}
function Row({label,amount,kind=''}:{label:ReactNode;amount:number|null;kind?:string}){
  return <div className={'mo-set-row '+kind}><span>{label}</span><strong>{amount!==null&&(kind==='credit'?'− ':kind==='debit'?'+ ':'')}{money(amount)}</strong></div>
}
function Figures({figures:f,charges,indicative=false,locked=false}:{figures:Draft;charges:MoveOutCharge[];indicative?:boolean;locked?:boolean}){
  const total=f.arrears_total===null?null:(Math.round(f.arrears_total*100)+Math.round(f.inspection_total*100)+Math.round(f.additional_total*100))/100
  return <div className="mo-set-figures">
    <Row kind="debit" label={indicative?'+ Previous arrears':'+ Verified arrears'} amount={f.arrears_total}/>
    <Row kind="debit" label="+ Inspection charges" amount={f.inspection_total}/>
    {!!charges.length&&projectedChargeSubtotal(charges)===f.inspection_total&&<div className="mo-set-items">{charges.map(c=><Row key={c.id} label={<>{c.title}{!locked&&!indicative&&c.description&&<small>{c.description}</small>}</>} amount={c.amount}/>)}</div>}
    {f.additional_total>0&&<Row kind="debit" label="+ Additional verified charges" amount={f.additional_total}/>}
    <Row kind="mo-set-total" label="= Total obligations" amount={total}/>
    <Row kind="credit" label={<><span>− {indicative?'Agreed':'Verified'} deposit applied</span><small>of {money(f.deposit_held)} {indicative?'agreed':'held'}</small></>} amount={f.deposit_applied}/>
    <div className="mo-set-outcomes">
      <div className={f.tenant_payable&&f.tenant_payable>0?'mo-set-owing':''}><p>{indicative?'Indicative resident payable':locked?'Actual payable':'Resident payable'}</p><strong>{money(f.tenant_payable)}</strong></div>
      <div className={f.deposit_refundable&&f.deposit_refundable>0?'mo-set-refund':''}><p>{indicative?'Potential deposit refundable':locked?'Actual refundable':'Deposit refundable'}</p><strong>{money(f.deposit_refundable)}</strong></div>
    </div>
  </div>
}
function Actions({children}:{children:ReactNode}){return <footer className="mo-set-actions">{children}</footer>}
export function SettlementWorksheet({figures,charges,onContinue,busy,onBack}:{onBack:()=>void;figures:Draft;charges:MoveOutCharge[];onContinue:()=>void;busy:boolean}){
  return <div className="mo-set-grid"><section className="mo-card mo-set-card">
    <header className="mo-section-head"><div><h3><span className="mo-wide">3. </span>Settlement preview</h3><p className="mo-wide">Indicative move-out settlement worksheet</p></div><span className="mo-badge mo-pending"><Icon name="info"/> Indicative only</span></header>
    <Figures figures={figures} charges={charges} indicative/>
    <div className="mo-banner mo-info mo-draft-note"><Icon name="info"/>Actual deposit availability and arrears require verification before issuing the final invoice. Unsupported final utilities are excluded.</div>
    <Actions><button className="ra-button mo-wide" onClick={onBack} disabled={busy}>Back to charges</button><button className="ra-button ra-primary" onClick={onContinue} disabled={busy}>Continue to process invoice <Icon name="arrow_forward"/></button></Actions>
  </section><aside className="mo-set-aside"><div className="mo-banner mo-info"><Icon name="info"/><div><strong>Verification required</strong><p>Actual arrears and available deposit must be verified against the ledger before issuing a final invoice. The agreed deposit is not proof of funds held.</p></div></div><div className="mo-banner mo-info"><Icon name="water_drop"/><div><strong>Final utilities excluded</strong><p>Unverified utilities and other final charges are excluded. Refunds are handled manually outside Dwellio.</p></div></div></aside></div>
}
export function ProcessInvoiceView({verification,loading,error,interrupted,complete,completedAt,charges,busy,ack,onAck,onBack,onCharges,onRetry,onProcess,onLocked}:{verification:MoveOutVerification|null;loading:boolean;error:string;interrupted:boolean;complete:boolean;completedAt:string|null;charges:MoveOutCharge[];busy:boolean;ack:boolean;onAck:(v:boolean)=>void;onBack:()=>void;onCharges:()=>void;onRetry:()=>void;onProcess:()=>void;onLocked:()=>void}){
  const changed = verification?.status==='ready' && projectedChargeSubtotal(charges)!==verification.figures.inspection_total
  const ready=verification?.status==='ready'&&!changed&&!loading&&!error&&!interrupted&&complete
  const processed=verification?.status==='processed'
  if(processed)return <AlreadyProcessed number={verification.invoice_number} issuedAt={verification.issued_at} onView={onLocked} onBack={onBack}/>
  if(interrupted)return <section className="mo-card mo-set-card mo-interrupted">
    <div className="mo-banner mo-pending" role="alert"><Icon name="sync_problem"/><div>
      <h3>Confirmation interrupted</h3><p>Processing interrupted before we could confirm whether the invoice was issued. Check the existing record before retrying.</p>
      {error&&<p>{error}</p>}
    </div></div>
    <Actions><button className="ra-button" disabled={loading||busy} onClick={onBack}>Back to settlement</button>
      <button className="ra-button ra-primary" disabled={loading||busy} onClick={onRetry}><Icon name="refresh"/>{loading?'Checking existing record…':'Check existing record & retry'}</button></Actions>
  </section>
  return <div className="mo-set-grid"><section className="mo-card mo-set-card">
    <header className="mo-section-head"><div><h3>{ready?'Ready to process':loading?'Verifying settlement':'Move-out invoice cannot be processed yet'}</h3><p>Verify the actual ledger and inspection before issuing.</p></div><span className={'mo-badge '+(ready?'mo-ok':'mo-pending')}><Icon name={ready?'check_circle':'pending'}/>{ready?'Ready to issue':loading?'Checking':'Not ready'}</span></header>
    {ready?<div className="mo-verified-inspection"><div><strong>Completed inspection</strong><p>{inspectionTimestamp(completedAt)}</p></div>
      <span>{charges.length} {charges.length===1?'item':'items'}</span></div>:
    <div className="mo-set-checks">
      <div><Icon name={complete?'check_circle':'warning'}/><section><strong>{complete?'Inspection completed':'Incomplete inspection'}</strong><p>{complete?(inspectionTimestamp(completedAt)??'Repair charges locked'):'Complete and lock the repair charges first.'}</p></section>{!complete&&<button className="mo-link" onClick={onCharges} disabled={busy}>Go to charges</button>}</div>
      <div><Icon name={ready?'check_circle':'pending'}/><section><strong>{ready?'Ledger balance verified':'Ledger verification '+(loading?'in progress':'required')}</strong><p>{ready?'Outstanding arrears reconciled.':'Only verified outstanding amounts can be included.'}</p></section></div>
      <div><Icon name={ready?'check_circle':'pending'}/><section><strong>{ready?'Held deposit verified':'Deposit verification '+(loading?'in progress':'unavailable')}</strong><p>{ready?'Actual held deposit reconciled.':'The agreed amount cannot be used as proof of deposit.'}</p></section></div>
    </div>}
    {loading&&<div className="mo-banner mo-info" role="status"><Icon name="hourglass_top"/> Checking ledger and recorded deposit…</div>}
    {changed&&<div className="mo-banner mo-pending" role="alert"><Icon name="warning"/><div><strong>Inspection totals changed</strong><p>Reload the charges before issuing this invoice.</p><button className="ra-button" onClick={onCharges}>Go to charges</button></div></div>}
    {(error||verification?.status==='blocked')&&<div className="mo-banner mo-pending" role="alert"><Icon name="warning"/><div><strong>Processing blocked</strong>{error&&<p>{error}</p>}{verification?.status==='blocked'&&verification.issues.map((issue,i)=><p key={i}>{issue}</p>)}<button className="ra-button" disabled={loading||busy} onClick={onRetry}><Icon name="refresh"/> Retry verification</button></div></div>}
    {ready&&<><Figures figures={verification.figures} charges={charges}/><div className="mo-banner mo-ok"><Icon name="verified"/><div><strong>All checks passed</strong><p>Held deposit verified · {inspectionTimestamp(verification.verified_at,true)}. The server will recheck all balances when issuing.</p></div></div><label className="mo-set-ack"><input type="checkbox" checked={ack} disabled={busy} onChange={e=>onAck(e.target.checked)}/> I have reviewed the verified settlement.</label></>}
    <Actions><button className="ra-button" disabled={busy} onClick={onBack}>Back to settlement</button><button className="ra-button ra-primary" disabled={!ready||!ack||busy} onClick={onProcess}><Icon name={busy?'hourglass_top':'verified'}/>{busy?'Processing…':'Process final move-out invoice'}</button></Actions>
  </section><aside className="mo-set-aside"><div className="mo-banner mo-info"><Icon name="lock"/><div><strong>Protected ledger</strong><p>Issuing locks the settlement, records deposit allocations and prevents duplicate invoices. No refund or SMS is sent automatically.</p></div></div></aside></div>
}
export function AlreadyProcessed({number,issuedAt,onView,onBack}:{number:string;issuedAt:string|null;onView:()=>void;onBack:()=>void}){
  return <section className="mo-card mo-set-card mo-issued"><header className="mo-section-head"><h3>Final invoice already processed</h3><span className="mo-badge mo-ok"><Icon name="lock"/> Issued</span></header><div className="mo-banner mo-info"><Icon name="lock"/><div><strong>Statement {number}</strong><p>{inspectionTimestamp(issuedAt)?'Issued on '+inspectionTimestamp(issuedAt)+'. ':''}Duplicate processing is blocked to protect the ledger.</p></div></div><Actions><button className="ra-button" onClick={onBack}>Back to settlement</button><button className="ra-button" disabled aria-disabled="true"><Icon name="block"/> Process final move-out invoice</button><button className="ra-button ra-primary" onClick={onView}>View locked statement <Icon name="arrow_forward"/></button></Actions></section>
}
export function LockedStatement({number,issuedAt,figures,charges,onContinue,onBack,backLabel='Back to settlement'}:{backLabel?:string;number:string;issuedAt:string|null;figures:SettlementFigures;charges:MoveOutCharge[];onContinue:()=>void;onBack:()=>void}){
  return <div className="mo-set-grid"><section className="mo-card mo-set-card"><header className="mo-section-head"><div><h3>Final move-out statement</h3><p>{number}{inspectionTimestamp(issuedAt,true)?' · Issued '+inspectionTimestamp(issuedAt,true):''}</p></div><span className="mo-badge mo-ok"><Icon name="lock"/> Locked</span></header><Figures figures={figures} charges={charges} locked/><div className="mo-banner mo-info"><Icon name="info"/><div><strong>{figures.tenant_payable>0?'Outstanding balance remains on the ledger':figures.deposit_refundable>0?'Manual deposit refund':'Settlement recorded'}</strong><p>{figures.tenant_payable>0?'The resident still owes the amount shown.':figures.deposit_refundable>0?'Arrange the refund outside Dwellio. No automatic payout has been made.':'There is no remaining payable balance or deposit refund.'}</p></div></div><Actions><button className="ra-button" onClick={onBack}>{backLabel}</button><button className="ra-button ra-primary" onClick={onContinue}>Continue to documents <Icon name="arrow_forward"/></button></Actions></section><aside className="mo-set-aside"><div className="mo-banner mo-ok"><Icon name="check_circle"/><div><strong>Official locked statement</strong><p>Amounts come from the recorded settlement, not the current balance or a draft estimate.</p></div></div></aside></div>
}
