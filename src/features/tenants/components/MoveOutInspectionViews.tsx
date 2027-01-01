import type { MoveOutCharge, MoveOutInspection } from '../data/moveOutRepository'
import { Icon, money } from './tenantUi'
import './move-out-inspection-stitch.css'

export const inspectionStages = ['Inspection','Charges','Settlement','Process invoice','Documents','SMS','Closeout'] as const
export function inspectionTimestamp(value: string | null | undefined, includeTime = false): string | null {
  if (!value) return null
  const instant = new Date(value)
  if (!Number.isFinite(instant.getTime())) return null
  const day = instant.toLocaleDateString('en-KE',{timeZone:'Africa/Nairobi',day:'numeric',month:'short',year:'numeric'})
  if (!includeTime) return day
  const time = instant.toLocaleTimeString('en-GB',{timeZone:'Africa/Nairobi',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  return day+' · '+time+' EAT'
}
export function projectedChargeSubtotal(charges: MoveOutCharge[], excludedId?: string): number {
  return charges.filter(c=>c.id!==excludedId).reduce((sum,c)=>sum+Math.round(c.amount*100),0)/100
}
export function RepairChargeRemovalSummary({charges,charge,tenantName}:{charges:MoveOutCharge[];charge:MoveOutCharge;tenantName:string}) {
  return <>
    <p>This removes <strong>{charge.title} ({money(charge.amount)})</strong> from {tenantName}’s proposed repair charges.</p>
    {charge.description&&<p className="ra-muted">{charge.description}</p>}
    <div className="ra-panel mo-removal-total"><span>Updated subtotal</span><strong>{money(projectedChargeSubtotal(charges,charge.id))}</strong></div>
    <div className="ra-note ra-warning"><Icon name="warning"/><p>Landlord expenses and existing invoices are not affected.</p></div>
  </>
}
export function parseRepairAmount(input: string): number | null {
  const value = input.trim()
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)) return null
  const amount = Number(value.replaceAll(',',''))
  return Number.isFinite(amount) && amount > 0 && Number.isSafeInteger(Math.round(amount*100)) ? amount : null
}
export function InspectionProgress({step, started, complete, processed, smsDone=false, closed=false, busy, onStep}:{
  step:number;started:boolean;complete:boolean;processed:boolean;smsDone?:boolean;closed?:boolean;busy:boolean;onStep:(step:number)=>void
}) {
  return <nav className="mo-progress" aria-label="Handover progress">
    <div className="mo-progress-caption"><strong>Step {step} of 7 · {inspectionStages[step-1]}</strong>{step<7&&<span>Next: {inspectionStages[step]}</span>}</div>
    <ol>{inspectionStages.map((label,i)=>{
      const n=i+1, done=(n===1&&started)||(n===2&&complete)||(n===3&&(processed||(step===4&&complete)))||(n===4&&processed)||(n===5&&processed&&step>5)||(n===6&&smsDone)||(n===7&&closed)
      const enabled=n===1||(n===2&&started)||(n===3&&complete)||(n===4&&started)||(n===5&&started)||(n===6&&processed)||(n===7&&started)
      return <li key={label}><button type="button" aria-label={label} aria-current={n===step?'step':undefined} className={n===step?'current':done?'done':''} disabled={!enabled||busy} onClick={()=>onStep(n)}><span className="mo-stage-number">{done&&n!==step?<Icon name="check"/>:n}</span><span className="mo-stage-label">{label}</span></button></li>
    })}</ol>
  </nav>
}
export function ChargeLedger({charges,inspection,busy,onAdd,onEdit,onRemove,onComplete,onReview}:{
  charges:MoveOutCharge[];inspection:MoveOutInspection;busy:boolean;onAdd:()=>void;onEdit:(charge:MoveOutCharge)=>void;onRemove:(charge:MoveOutCharge)=>void;onComplete:()=>void;onReview:()=>void
}) {
  const complete=inspection.status==='completed'
  const subtotal=projectedChargeSubtotal(charges)
  return <section className={'mo-card mo-ledger'+(charges.length===0?' mo-ledger-empty':'')+(complete?' mo-ledger-locked':'')}>
    <header className="mo-section-head"><div><h3>
        <span className="mo-wide">{complete?'Finalised repair charges (read-only)':'2. Repair charges'}</span>
        <span className="mo-small">{complete?'Finalised charges':'Repair charges'}</span>
      </h3>{!complete&&<p className="mo-small">Proposed against tenancy (not expenses)</p>}<p className="mo-wide">{complete?(inspectionTimestamp(inspection.completed_at)?'Inspection was completed on '+inspectionTimestamp(inspection.completed_at)+'. Items are locked for deposit settlement.':'Items are locked for deposit settlement.'):'Itemised charges proposed against the tenancy. Separate from landlord expenses.'}</p></div>
      {complete?<><span className="mo-badge mo-ok mo-wide"><Icon name="lock"/> Locked</span><span className="mo-small">Read-only</span></>:charges.length>0&&<button className="ra-button ra-primary" disabled={busy} onClick={onAdd}><Icon name="add"/> Add charge</button>}
    </header>
    {charges.length===0?<div className="mo-empty"><span className="mo-empty-icon"><Icon name="checklist"/></span><h3>{complete?'No repair charges recorded':'No repair charges added'}</h3><p>{complete?'The completed inspection has zero repair deductions.':'Add itemised charges for damage found during the walkthrough, or complete the inspection with zero deductions.'}</p>{!complete&&<button disabled={busy} className="ra-button" onClick={onAdd}><Icon name="add"/> Add charge</button>}</div>:
      <ul className="mo-charge-list">{charges.map(c=><li key={c.id}><div className="mo-charge-description"><h4>{c.title}</h4>{c.description&&<p>{c.description}</p>}</div><strong className="mo-charge-money"><span className="mo-wide">{money(c.amount)}</span><span className="mo-small">{money(c.amount,true)}</span></strong>{!complete&&<div className="mo-charge-actions"><button disabled={busy} onClick={()=>onEdit(c)} aria-label={'Edit '+c.title}><Icon name="edit"/> Edit</button><button disabled={busy} onClick={()=>onRemove(c)} aria-label={'Remove '+c.title}><Icon name="delete"/> Remove</button></div>}</li>)}</ul>}
    <footer className="mo-ledger-footer"><div><p>{complete?<><span className="mo-wide">Total proposed deductions ({charges.length} {charges.length===1?'item':'items'})</span><span className="mo-small">Final subtotal</span></>:<><span className="mo-desktop-subtotal">Proposed repair subtotal</span><span className="mo-mobile-subtotal">Subtotal</span> ({charges.length} {charges.length===1?'item':'items'})</>}</p><strong>{money(subtotal)}</strong>{!complete&&<p className="mo-lock-hint">Completing the inspection locks these items for settlement review.</p>}</div>
      <button disabled={busy} className="ra-button ra-primary" onClick={complete?onReview:onComplete}>{!complete&&<Icon name="task_alt"/>}{complete?'Review settlement':'Complete inspection'}{complete&&<Icon name="arrow_forward"/>}</button>
    </footer>
  </section>
}
