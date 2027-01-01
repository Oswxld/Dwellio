import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import type { MoveOutClosure, MoveOutSmsDelivery, MoveOutSmsPreview } from '../data/moveOutRepository'
import { Icon, dateLabel, money, kenyaDate } from './tenantUi'
import { inspectionTimestamp } from './MoveOutInspectionViews'
import { documentIssue, documentProperty, documentRows, documentTitle, type MoveOutDocument } from './moveOutDocuments'
import './move-out-completion-stitch.css'

export function maskSmsPhone(phone:string|null|undefined){
  const n=phone?.replace(/[\s()-]/g,'')??''
  const m=/^(?:0|\+?254)([17])\d{5}(\d{3})$/.exec(n)
  return m?'+254 '+m[1]+'•• ••• '+m[2]:'Recipient unavailable'
}
export function FinalDocumentView({doc,busy,onPrint,onDownload,onNext,onBack}:{doc:MoveOutDocument;busy:boolean;onPrint:()=>void;onDownload:()=>void;onNext:()=>void;onBack:()=>void}){
  return <section className="mo-doc-view">
    {!doc.final&&<div role="note" className="mo-banner mo-pending"><Icon name="edit_document"/><div><strong>Draft preview only</strong><p>This statement is not an official invoice and cannot be used for unit closeout until processed.</p></div></div>}
    <article className={'mo-card mo-doc-paper'+(!doc.final?' mo-doc-draft':'')} aria-label={documentTitle(doc)}>
      {!doc.final&&<div className="mo-doc-watermark" aria-hidden="true">DRAFT</div>}
      <header className="mo-doc-head"><div><p className="mo-doc-org"><Icon name="domain"/>{doc.organizationName} · Dwellio</p><h2>{documentTitle(doc)}</h2><p>Statement reference: <strong>{doc.final?doc.invoiceNumber:'Unassigned (Draft)'}</strong></p></div><div className="mo-doc-status"><span className={'mo-badge '+(doc.final?'mo-ok':'mo-pending')}><Icon name={doc.final?'verified':'warning'}/>{doc.final?'Verified & Locked':'DRAFT'}</span><p>{doc.final?'Issued ':'Previewed '}{documentIssue(doc)}</p></div></header>
      <dl className="mo-doc-identity"><div><dt>Resident</dt><dd>{doc.tenantName}</dd></div><div><dt>Property &amp; Unit</dt><dd>{documentProperty(doc)}</dd></div><div><dt>{doc.final?'Deposit Held':'Agreed Deposit'}</dt><dd>{money(doc.deposit)}</dd></div></dl>
      <h3>{doc.final?'Settlement Breakdown':'Indicative Settlement Breakdown'}</h3>
      <dl className="mo-doc-rows">{documentRows(doc).map(r=><div key={r.label} className={r.sign==='='?'mo-doc-total':''}><dt>{r.sign} {r.label}</dt><dd>{r.sign==='='?'':r.sign+' '}{money(r.amount)}</dd></div>)}</dl>
      <div className="mo-doc-outcomes" data-owing={(doc.payable??0)>0}><div><p>{doc.final?'Payable by resident':'Indicative payable'}</p><strong>{money(doc.payable)}</strong></div><div><p>{doc.final?'Refundable to resident':'Indicative refundable'}</p><strong>{money(doc.refundable)}</strong></div></div>
      <footer>{doc.final?'Official record issued via Dwellio. Refund disbursement is handled manually outside Dwellio.':'DRAFT WORKSHEET — Figures are indicative only and subject to verification when the final move-out invoice is processed.'}</footer>
    </article>
    <div className="mo-completion-actions"><button className="ra-button" disabled={busy} onClick={onBack}>Back to {doc.final?'statement':'processing'}</button><button className="ra-button" disabled={busy} onClick={onPrint}><Icon name="print"/> {doc.final?'Print':'Print draft'}</button><button className="ra-button" disabled={busy} onClick={onDownload}><Icon name="download"/> {doc.final?'Download PDF':'Download draft PDF'}</button><button className="ra-button ra-primary" disabled={busy||!doc.final} onClick={onNext}>Continue to SMS <Icon name="arrow_forward"/></button></div>
  </section>
}
export type SmsViewState='ready'|'loading'|'sending'|'accepted'|'failed'|'unknown'|'blocked'
export function smsViewState(args:{delivery:MoveOutSmsDelivery|null;pending:boolean;uncertain:boolean;loading:boolean;preview:MoveOutSmsPreview|null}):SmsViewState {
  if(args.pending)return 'sending'
  if(args.delivery?.status==='accepted')return 'accepted'
  if(args.delivery?.status==='failed'&&!args.uncertain)return 'failed'
  if(args.uncertain||args.delivery?.status==='unknown'||args.delivery?.status==='sending')return 'unknown'
  if(args.loading)return 'loading'
  return args.preview?.can_send?'ready':'blocked'
}
export function SmsDeliveryView({state,preview,delivery,reference,tenantName,phone,error,busy,onSend,onRetry,onCheck,onContinue}:{state:SmsViewState;preview:MoveOutSmsPreview|null;delivery:MoveOutSmsDelivery|null;reference:string;tenantName:string;phone:string;error:string;busy:boolean;onSend:()=>void;onRetry:()=>void;onCheck:()=>void;onContinue:()=>void}){
  const recipient=state==='ready'||state==='failed'?preview?.recipient_mask??maskSmsPhone(delivery?.phone??phone):delivery?maskSmsPhone(delivery.phone):preview?.recipient_mask??maskSmsPhone(phone)
  return <section className="mo-completion-panel mo-sms" data-state={state} aria-label="SMS delivery">
    {state==='ready'&&preview&&<article className="mo-card mo-completion-card"><header><h2>Send settlement SMS</h2><p>Statement {reference}</p></header><div className="mo-completion-box"><p className="mo-muted">Masked recipient</p><strong>{tenantName} · {recipient}</strong></div><div className="mo-completion-box mo-sms-preview"><div><strong>Plain-text SMS preview</strong><small>{preview.message.length} characters · 1 SMS</small></div><p>{preview.message}</p></div><div className="mo-banner mo-info"><Icon name="shield"/><p>No inspection notes, private ID numbers, or itemised damage details are included.</p></div></article>}
    {state==='loading'&&<article className="mo-card mo-completion-card mo-completion-centered" role="status"><Icon name="hourglass_top"/><h2>Checking SMS preview…</h2></article>}
    {state==='sending'&&<article className="mo-card mo-completion-card mo-completion-centered" role="status" aria-live="polite"><span className="mo-empty-icon"><Icon name="hourglass_top"/></span><h2>Sending SMS…</h2><p>Submitting summary for <strong>{reference}</strong> to {recipient}.</p><div className="mo-banner mo-info"><Icon name="lock"/><p>Resend is locked while this request is in flight to prevent duplicate messages.</p></div></article>}
    {state==='accepted'&&<article role="status" className="mo-card mo-completion-card"><div className="mo-completion-head"><span className="mo-empty-icon"><Icon name="mark_chat_read"/></span><div><h2>Provider accepted SMS</h2><p>{inspectionTimestamp(delivery?.accepted_at,true)??'Acceptance recorded'} · Recipient {recipient}</p></div><span className="mo-badge mo-ok"><Icon name="check_circle"/> Provider accepted</span></div><div className="mo-banner mo-info"><Icon name="lock"/><p>Resend is disabled for this statement. Provider acceptance does not confirm handset delivery.{delivery?.environment==='sandbox'?' This was a sandbox submission.':''}</p></div></article>}
    {state==='failed'&&<article className="mo-card mo-completion-card"><div className="mo-banner mo-error" role="alert"><Icon name="sms_failed"/><div><strong>SMS could not be sent</strong><p>The gateway recorded a rejection for {maskSmsPhone(delivery?.phone)}. No accepted submission was recorded.</p></div></div><p className="mo-muted">Review the recipient and summary before retrying.</p>{preview?.can_send&&<div className="mo-completion-box mo-sms-preview"><strong>Plain-text preview · {recipient}</strong><p>{preview.message}</p></div>}</article>}
    {state==='unknown'&&<article role="alert" className="mo-card mo-completion-card"><div className="mo-completion-head"><span className="mo-empty-icon mo-pending"><Icon name="help"/></span><div><h2>Delivery status uncertain</h2><p>No definitive outcome is recorded for {recipient}.</p></div><span className="mo-badge mo-pending"><Icon name="schedule"/> Status uncertain</span></div><div className="mo-banner mo-pending"><Icon name="verified_user"/><p>Resending is held until an authoritative receipt or rejection is recorded. Checking the receipt refreshes the recorded result without sending another SMS.</p></div></article>}
    {state==='blocked'&&<article className="mo-card mo-completion-card"><h2>SMS unavailable</h2><p>{preview&&!preview.can_send?'The resident does not have a valid Kenyan mobile number. Update their contact details before sending.':'A verified statement and SMS preview are required.'}</p></article>}
    {error&&<div className="mo-banner mo-pending"  role="alert"><Icon name="info"/>{error}</div>}
    <div className="mo-completion-actions">
      {state==='ready'&&<button className="ra-button ra-primary" disabled={busy} onClick={onSend}><Icon name="send"/> Send SMS</button>}
      {state==='sending'&&<button className="ra-button" disabled><Icon name="sync"/> Sending…</button>}
      {state==='failed'&&<button className="ra-button ra-primary" disabled={busy||!preview?.can_send} onClick={onRetry}><Icon name="refresh"/> Retry SMS</button>}
      {state==='accepted'&&<button className="ra-button" disabled><Icon name="lock"/> Already sent</button>}
      {(state==='unknown'||state==='blocked'||state==='failed')&&<button className="ra-button" disabled={busy} onClick={onCheck}><Icon name="refresh"/> {state==='unknown'?'Check delivery receipt':'Refresh SMS status'}</button>}
      {state!=='sending'&&<button className={'ra-button '+(state==='accepted'?'ra-primary':'')} disabled={busy} onClick={onContinue}>{state==='ready'?<><span className="mo-wide">Skip SMS &amp; continue to closeout</span><span className="mo-small">Continue to closeout</span></>:'Continue to closeout'} <Icon name="arrow_forward"/></button>}
    </div>
  </section>
}
export function validCloseoutDate(value:string,startDate:string,today=kenyaDate()){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)return false
  return !!startDate&&value>=startDate.slice(0,10)&&value<=today
}
type CloseoutProps={doc:MoveOutDocument;leaseStatus:string;unit:string;startDate:string;date:string;keys:boolean;vacated:boolean;busy:boolean;complete:boolean;onDate:(d:string)=>void;onKeys:(b:boolean)=>void;onVacated:(b:boolean)=>void;onProcess:()=>void;onStatement:()=>void;onConfirm:()=>void}
export function CloseoutView(p:CloseoutProps){
  const eligible=['active','notice_given','expired'].includes(p.leaseStatus)
  const ready=p.doc.final&&p.complete&&eligible
  const confirmed=ready&&p.keys&&p.vacated&&validCloseoutDate(p.date,p.startDate)
  return <section className="mo-completion-panel mo-closeout">
    <article className="mo-card mo-completion-card"><div className="mo-completion-head"><div><h2>{ready?'Closeout Unit '+p.unit:'Closeout blocked until prerequisites are met'}</h2><p>{p.doc.tenantName} · {documentProperty(p.doc)}</p></div>{ready&&<span className="mo-badge mo-ok"><Icon name="verified"/> <span className="mo-wide">Invoice processed · </span>Non-void</span>}</div>
      {!ready?<div className="mo-banner mo-pending"><Icon name="block"/><div><strong>{p.doc.final?'Closeout cannot proceed':'Final move-out invoice is not processed'}</strong><p>{p.leaseStatus==='terminated'?'The lease is terminated but a matching closeout record could not be verified. Refresh the resident record.':!p.complete?'Complete the inspection and issue the final invoice first.':!p.doc.final?'A processed, non-void invoice is required before terminating the lease.':'This tenancy is not eligible for termination.'}</p>{!p.doc.final&&<button className="mo-link" onClick={p.onProcess}>Process invoice <Icon name="arrow_forward"/></button>}</div></div>:
      <div className="mo-completion-box mo-close-summary"><div><p className="mo-muted">Final move-out invoice</p><strong>{p.doc.invoiceNumber} · Processed (Non-void)</strong></div><label>Actual handover date<input type="date" value={p.date} min={p.startDate.slice(0,10)} max={kenyaDate()} disabled={p.busy} onChange={e=>p.onDate(e.target.value)}/></label></div>}
      <fieldset className="mo-close-confirmations" disabled={!ready||p.busy}><legend><span className="mo-wide">Required physical handover confirmations</span><span className="mo-small">Confirmations</span></legend><label><input type="checkbox" checked={p.keys} onChange={e=>p.onKeys(e.target.checked)}/> Keys and access devices surrendered by {p.doc.tenantName}</label><label><input type="checkbox" checked={p.vacated} onChange={e=>p.onVacated(e.target.checked)}/> Resident has physically vacated Unit {p.unit}</label></fieldset><p className="mo-muted">{confirmed?'Both checks are selected. Review the handover date before continuing.':'Confirm both checks and a valid handover date to enable lease termination.'}</p>
    </article>
    <div className="mo-completion-actions"><button className="ra-button" disabled={p.busy} onClick={p.onStatement}><Icon name="description"/> View statement</button><button className="ra-button ra-danger-solid" disabled={!confirmed||p.busy} onClick={p.onConfirm}><Icon name="domain_disabled"/> Terminate lease &amp; mark {p.unit} vacant</button></div>
  </section>
}
export function CloseoutConfirmation({doc,date,busy,error,onConfirm,onCancel}:{doc:MoveOutDocument;date:string;busy:boolean;error:string;onConfirm:()=>void;onCancel:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const element=dialog.current!
    element.showModal()
    return ()=>element.close()
  },[])
  return <dialog ref={dialog} className="mo-close-dialog" onCancel={event=>{event.preventDefault();if(!busy)onCancel()}} aria-labelledby="mo-close-question"><div className="mo-completion-head"><span className="mo-empty-icon mo-error"><Icon name="warning"/></span><div><h2 id="mo-close-question">Terminate lease and mark {doc.unit} vacant?</h2><p>{doc.tenantName} · {doc.property} {doc.unit} · {dateLabel(date)}</p></div></div><div className="mo-banner mo-error"><div><strong>Consequences:</strong><ul><li>Tenancy becomes <strong>Former</strong>.</li><li>Unit {doc.unit} is marked <strong>Vacant</strong> if no conflicting occupancy exists.</li><li>Statement <strong>{doc.invoiceNumber}</strong> and balances remain preserved.</li></ul></div></div>{error&&<p role="alert" className="ra-invalid">{error}</p>}<div className="mo-completion-actions"><button className="ra-button" disabled={busy} onClick={onCancel}>Cancel</button><button className="ra-button ra-danger-solid" disabled={busy} onClick={onConfirm}><Icon name="domain_disabled"/>{busy?'Finalizing…':'Terminate lease & mark vacant'}</button></div></dialog>
}
export function CloseoutComplete({doc,closure,propertyId,unitId,onStatement,onDownload}:{doc:MoveOutDocument;closure:MoveOutClosure;propertyId:string;unitId:string;onStatement:()=>void;onDownload:()=>void}){
  return <section className="mo-completion-panel mo-closed"><article className="mo-card mo-completion-card"><div className="mo-completion-head"><span className="mo-empty-icon"><Icon name="check_circle"/></span><div><h2>Lease terminated &amp; Unit {doc.unit} marked vacant</h2><p>Completed {inspectionTimestamp(closure.closed_at,true)??dateLabel(closure.confirmed_move_out_date)}</p></div></div><div className="mo-close-results"><div className="mo-completion-box"><p className="mo-muted">Resident record</p><strong>{doc.tenantName}</strong><span className="mo-badge mo-info"><Icon name="history"/> Former tenancy</span></div><div className="mo-completion-box"><p className="mo-muted">Unit status at closeout</p><strong>{doc.property} · Unit {doc.unit}</strong><span className="mo-badge mo-ok"><Icon name="door_open"/> Vacant</span></div></div></article><article className="mo-card mo-completion-card"><h3>Preserved statement history</h3><p>{doc.invoiceNumber} · {doc.payable&&doc.payable>0?'Payable '+money(doc.payable):doc.refundable?'Refundable '+money(doc.refundable):'Settled in full'}</p><div className="mo-completion-actions"><button className="ra-button" onClick={onStatement}><Icon name="description"/> View statement</button><button className="ra-button" onClick={onDownload}><Icon name="download"/> Download PDF</button></div></article><div className="mo-completion-actions"><Link className="ra-button" to={'/properties/'+propertyId+'?unit='+encodeURIComponent(unitId)}>View Unit {doc.unit} <Icon name="arrow_forward"/></Link><Link className="ra-button ra-primary" to="/tenants">Return to Tenants</Link></div></section>
}
