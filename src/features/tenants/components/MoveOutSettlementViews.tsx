import type { ReactNode } from 'react'
import type { MoveOutCharge, MoveOutVerification, SettlementFigures } from '../data/moveOutRepository'
import { Icon, money } from './tenantUi'
import { inspectionTimestamp } from './MoveOutInspectionViews'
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
  return <div className={'mo-set-row '+kind}><span>{label}</span><strong>{money(amount)}</strong></div>
}
function Figures({figures:f,charges,indicative=false}:{figures:Draft;charges:MoveOutCharge[];indicative?:boolean}){
  const total=f.arrears_total===null?null:(Math.round(f.arrears_total*100)+Math.round(f.inspection_total*100)+Math.round(f.additional_total*100))/100
  return <div className="mo-set-figures">
    <Row label="+ Previous arrears" amount={f.arrears_total}/>
    <Row label="+ Inspection charges" amount={f.inspection_total}/>
    {!!charges.length&&<div className="mo-set-items">{charges.map(c=><Row key={c.id} label={c.title} amount={c.amount}/>)}</div>}
    {f.additional_total>0&&<Row label="+ Additional verified charges" amount={f.additional_total}/>}
    <Row kind="mo-set-total" label="= Total obligations" amount={total}/>
    <Row label={<><span>− {indicative?'Indicative':'Verified'} deposit applied</span><small>of {money(f.deposit_held)} {indicative?'agreed':'held'}</small></>} amount={f.deposit_applied}/>
    <div className="mo-set-outcomes">
      <div className={f.tenant_payable&&f.tenant_payable>0?'mo-set-owing':''}><p>{indicative?'Indicative resident payable':'Resident payable'}</p><strong>{money(f.tenant_payable)}</strong></div>
      <div className="mo-set-refund"><p>{indicative?'Potential deposit refundable':'Deposit refundable'}</p><strong>{money(f.deposit_refundable)}</strong></div>
    </div>
  </div>
}
function Actions({children}:{children:ReactNode}){return <footer className="mo-set-actions">{children}</footer>}
export function SettlementWorksheet({figures,charges,onContinue,busy}:{figures:Draft;charges:MoveOutCharge[];onContinue:()=>void;busy:boolean}){
  return <div className="mo-set-grid"><section className="mo-card mo-set-card">
    <header className="mo-section-head"><div><h3>3. Settlement review</h3><p>Indicative move-out settlement worksheet</p></div><span className="mo-badge mo-pending"><Icon name="info"/> Indicative only</span></header>
    <Figures figures={figures} charges={charges} indicative/>
    <Actions><button className="ra-button ra-primary" onClick={onContinue} disabled={busy}>Review processing <Icon name="arrow_forward"/></button></Actions>
  </section><aside className="mo-set-aside"><div className="mo-banner mo-info"><Icon name="info"/><div><strong>Indicative only</strong><p>Actual arrears and available deposit must be verified against the ledger before issuing a final invoice. The agreed deposit is not proof of funds held.</p></div></div><div className="mo-banner mo-info"><Icon name="water_drop"/><div><strong>Final utilities</strong><p>Unverified utilities and other final charges are excluded. Refunds are handled manually outside Dwellio.</p></div></div></aside></div>
}
export function ProcessInvoiceView({verification,loading,error,interrupted,complete,completedAt,charges,busy,ack,onAck,onBack,onCharges,onRetry,onProcess,onLocked}:{verification:MoveOutVerification|null;loading:boolean;error:string;interrupted:boolean;complete:boolean;completedAt:string|null;charges:MoveOutCharge[];busy:boolean;ack:boolean;onAck:(v:boolean)=>void;onBack:()=>void;onCharges:()=>void;onRetry:()=>void;onProcess:()=>void;onLocked:()=>void}){
  const ready=verification?.status==='ready'&&!loading&&!error&&!interrupted&&complete
  const processed=verification?.status==='processed'
  if(processed)return <AlreadyProcessed number={verification.invoice_number} issuedAt={verification.issued_at} onView={onLocked} onBack={onBack}/>
  return <div className="mo-set-grid"><section className="mo-card mo-set-card">
    <header className="mo-section-head"><div><h3>4. Process final move-out invoice</h3><p>Verify the actual ledger and inspection before issuing.</p></div><span className={'mo-badge '+(ready?'mo-ok':'mo-pending')}><Icon name={ready?'check_circle':'pending'}/>{ready?'Ready to issue':loading?'Checking':'Not ready'}</span></header>
    {interrupted?<div className="mo-banner mo-pending" role="alert"><Icon name="warning"/><div><strong>Processing interrupted</strong><p>We could not confirm whether the invoice was issued. Check the existing record before retrying. Duplicate processing is blocked.</p><button className="ra-button" disabled={loading||busy} onClick={onRetry}><Icon name="refresh"/> Check existing record &amp; retry</button></div></div>:
    <div className="mo-set-checks">
      <div><Icon name={complete?'check_circle':'warning'}/><section><strong>{complete?'Inspection completed':'Incomplete inspection'}</strong><p>{complete?(inspectionTimestamp(completedAt)??'Repair charges locked'):'Complete and lock the repair charges first.'}</p></section>{!complete&&<button className="mo-link" onClick={onCharges} disabled={busy}>Go to charges</button>}</div>
      <div><Icon name={ready?'check_circle':'pending'}/><section><strong>{ready?'Ledger balance verified':'Ledger verification '+(loading?'in progress':'required')}</strong><p>{ready?'Outstanding arrears reconciled.':'Only verified outstanding amounts can be included.'}</p></section></div>
      <div><Icon name={ready?'check_circle':'pending'}/><section><strong>{ready?'Held deposit verified':'Deposit verification '+(loading?'in progress':'unavailable')}</strong><p>{ready?'Actual held deposit reconciled.':'The agreed amount cannot be used as proof of deposit.'}</p></section></div>
    </div>}
    {loading&&<div className="mo-banner mo-info" role="status"><Icon name="hourglass_top"/> Checking ledger and recorded deposit…</div>}
    {!interrupted&&(error||verification?.status==='blocked')&&<div className="mo-banner mo-pending" role="alert"><Icon name="warning"/><div><strong>Processing blocked</strong>{error&&<p>{error}</p>}{verification?.status==='blocked'&&verification.issues.map((issue,i)=><p key={i}>{issue}</p>)}<button className="ra-button" disabled={loading||busy} onClick={onRetry}><Icon name="refresh"/> Retry verification</button></div></div>}
    {ready&&<><Figures figures={verification.figures} charges={charges}/><div className="mo-banner mo-ok"><Icon name="verified"/><div><strong>All checks passed</strong><p>Verified {inspectionTimestamp(verification.verified_at,true)}. The server will recheck all balances when issuing.</p></div></div><label className="mo-set-ack"><input type="checkbox" checked={ack} disabled={busy} onChange={e=>onAck(e.target.checked)}/> I have reviewed the verified settlement.</label></>}
    <Actions><button className="ra-button" disabled={busy} onClick={onBack}>Back to settlement</button><button className="ra-button ra-primary" disabled={!ready||!ack||busy} onClick={onProcess}><Icon name={busy?'hourglass_top':'verified'}/>{busy?'Processing…':'Process final move-out invoice'}</button></Actions>
  </section><aside className="mo-set-aside"><div className="mo-banner mo-info"><Icon name="lock"/><div><strong>Protected ledger</strong><p>Issuing locks the settlement, records deposit allocations and prevents duplicate invoices. No refund or SMS is sent automatically.</p></div></div></aside></div>
}
export function AlreadyProcessed({number,issuedAt,onView,onBack}:{number:string;issuedAt:string|null;onView:()=>void;onBack:()=>void}){
  return <section className="mo-card mo-set-card"><header className="mo-section-head"><h3>Final invoice already processed</h3><span className="mo-badge mo-ok"><Icon name="lock"/> Issued</span></header><div className="mo-banner mo-info"><Icon name="lock"/><div><strong>Statement {number}</strong><p>{inspectionTimestamp(issuedAt)?'Issued on '+inspectionTimestamp(issuedAt)+'. ':''}Duplicate processing is blocked to protect the ledger.</p></div></div><Actions><button className="ra-button" onClick={onBack}>Back to settlement</button><button className="ra-button" disabled><Icon name="block"/> Process final move-out invoice</button><button className="ra-button ra-primary" onClick={onView}>View locked statement <Icon name="arrow_forward"/></button></Actions></section>
}
export function LockedStatement({number,issuedAt,figures,charges,onContinue,onBack}:{number:string;issuedAt:string|null;figures:SettlementFigures;charges:MoveOutCharge[];onContinue:()=>void;onBack:()=>void}){
  return <div className="mo-set-grid"><section className="mo-card mo-set-card"><header className="mo-section-head"><div><h3>Final move-out statement</h3><p>{number}{inspectionTimestamp(issuedAt,true)?' · Issued '+inspectionTimestamp(issuedAt,true):''}</p></div><span className="mo-badge mo-ok"><Icon name="lock"/> Locked</span></header><Figures figures={figures} charges={charges}/><div className="mo-banner mo-info"><Icon name="info"/><div><strong>{figures.tenant_payable>0?'Outstanding balance remains on the ledger':figures.deposit_refundable>0?'Manual deposit refund':'Settlement recorded'}</strong><p>{figures.tenant_payable>0?'The resident still owes the amount shown.':figures.deposit_refundable>0?'Arrange the refund outside Dwellio. No automatic payout has been made.':'There is no remaining payable balance or deposit refund.'}</p></div></div><Actions><button className="ra-button" onClick={onBack}>Back to settlement</button><button className="ra-button ra-primary" onClick={onContinue}>Continue to documents <Icon name="arrow_forward"/></button></Actions></section><aside className="mo-set-aside"><div className="mo-banner mo-ok"><Icon name="check_circle"/><div><strong>Official locked statement</strong><p>Amounts come from the recorded settlement, not the current balance or a draft estimate.</p></div></div></aside></div>
}
