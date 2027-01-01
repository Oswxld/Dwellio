import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { TenantLease, TenantProfile } from '../data/tenantManagementRepository'
import {
  addMoveOutCharge, beginMoveOutInspection, editMoveOutCharge,
  fetchMoveOutWorkspace, removeMoveOutCharge, updateMoveOutInspection, finalizeMoveOut,
  processMoveOutInvoice, sendMoveOutInvoiceSms, fetchMoveOutVerification, validSettlementFigures,
  fetchMoveOutSmsPreview, fetchMoveOutSmsDelivery,
  type MoveOutVerification, type MoveOutSmsDelivery, type MoveOutSmsPreview,
  type MoveOutCharge, type MoveOutWorkspace,
} from '../data/moveOutRepository'
import { Icon, initials, money, kenyaDate, Status } from './tenantUi'
import ResidentSheet from './ResidentSheet'
import { ChargeLedger, InspectionProgress, inspectionTimestamp, parseRepairAmount, projectedChargeSubtotal, RepairChargeRemovalSummary } from './MoveOutInspectionViews'
import { AlreadyProcessed, LockedStatement, ProcessInvoiceView, SettlementWorksheet, indicativeFigures } from './MoveOutSettlementViews'
import { downloadMoveOutDraftPdf, printMoveOutDraft, type MoveOutDocument } from './moveOutDocuments'
import { FinalDocumentView, SmsDeliveryView, CloseoutView, CloseoutConfirmation, CloseoutComplete, smsViewState, validCloseoutDate } from './MoveOutCompletionViews'

type Props = { organizationId: string; organizationName?: string; profile: TenantProfile; lease: TenantLease; onRefresh: () => void }
type Step = 1|2|3|4|5|6|7

function Panel({ children, className='' }: {children:ReactNode;className?:string}) {
  return <section className={`ts-surface ts-info-card ${className}`}>{children}</section>
}
export default function MoveOutSuite({organizationId,organizationName,profile,lease,onRefresh}:Props) {
  const [searchParams,setSearchParams] = useSearchParams()
  const requestedStep=Number(searchParams.get('step'))
  const urlStep:Step=Number.isInteger(requestedStep) && requestedStep >= 1 && requestedStep <= 7
    ? requestedStep as Step : 1
  function setStep(value:Step) {
    setSearchParams({view:'moveout',step:String(value)})
  }
  const [workspace,setWorkspace] = useState<MoveOutWorkspace|null>(null)
  const [loading,setLoading] = useState(true)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [loadError,setLoadError] = useState('')
  const [chargeError,setChargeError] = useState('')
  const [amountInvalid,setAmountInvalid] = useState(false)
  const [removeCharge,setRemoveCharge] = useState<MoveOutCharge|null>(null)
  const [completeConfirmation,setCompleteConfirmation] = useState(false)
  const [notice,setNotice] = useState('')
  const [revision,setRevision] = useState(0)
  const [inspectionDate,setInspectionDate] = useState(kenyaDate())
  const [inspectionNotes,setInspectionNotes] = useState('')
  const [showForm,setShowForm] = useState(false)
  const [editCharge,setEditCharge] = useState<MoveOutCharge|null>(null)
  const [chargeTitle,setChargeTitle] = useState('')
  const [chargeAmount,setChargeAmount] = useState('')
  const [chargeDescription,setChargeDescription] = useState('')
  const [ack,setAck] = useState(false)
  const [keysReturned,setKeysReturned] = useState(false)
  const [vacated,setVacated] = useState(false)
  const [confirmedDate,setConfirmedDate] = useState(kenyaDate())
  const [closeConfirmation,setCloseConfirmation] = useState(false)
  const [smsPreview,setSmsPreview]=useState<MoveOutSmsPreview|null>(null)
  const [smsRow,setSmsRow]=useState<MoveOutSmsDelivery|null>(null)
  const [smsLoading,setSmsLoading]=useState(false)
  const [smsError,setSmsError]=useState('')
  const [smsPending,setSmsPending]=useState(false)
  const [uncertainFloor,setUncertainFloor]=useState<number|null>(null)
  const smsLock=useRef(false)
  const closeLock=useRef(false)

  const refresh = useCallback(() => {setLoading(true);setRevision(v => v+1)},[])
  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError('')
    fetchMoveOutWorkspace(lease.id)
      .then(data => {
        if (!active) return
        setWorkspace(data)
        setError('')
        if (data.inspection) {
          setInspectionDate(data.inspection.inspection_date?.slice(0,10) ?? kenyaDate())
          setInspectionNotes(data.inspection.notes ?? '')
        }
      })
      .catch(e => {if(active){setWorkspace(null);setLoadError(e instanceof Error?e.message:'Unable to load inspection.')}})
      .finally(() => {if(active)setLoading(false)})
    return () => {active=false}
  },[lease.id,revision])

  const inspection = workspace?.inspection ?? null
  const charges = workspace?.charges ?? []
  const subtotal = useMemo(() => projectedChargeSubtotal(charges),[charges])
  const settlement = workspace?.settlement ?? null
  // Estimates never authorize posting. Only the server verification does.
  const priorBalance = profile.balanceIssue ? null : profile.balance
  const agreedDeposit = Number.isFinite(Number(lease.deposit_amount))&&lease.deposit_amount!=null ? Math.max(0,Number(lease.deposit_amount)) : null
  const draft=indicativeFigures(priorBalance,subtotal,agreedDeposit)
  const {deposit_applied:applied,deposit_refundable:refund,tenant_payable:payable}=draft
  const complete = inspection?.status === 'completed'
  const canStart = ['active','notice_given','expired'].includes(lease.status)
  const finalInvoice = profile.invoices.find(i =>
    i.id===settlement?.invoice_id&&i.lease_id === lease.id && i.tenant_id===profile.tenant.id && i.invoice_type === 'move_out' && i.status !== 'void',
  ) ?? null
  const financialReady = complete && !!settlement && settlement.lease_id===lease.id && settlement.inspection_id===inspection?.id && !!finalInvoice && validSettlementFigures(settlement)
  const step:Step = !inspection ? 1 : urlStep===3 && !complete ? 2 : urlStep
  // Keep a premature settlement link from jumping ahead after a refresh.
  useEffect(()=>{
    if(inspection && !complete && urlStep===3) {
      setSearchParams({view:'moveout',step:'2'},{replace:true})
    }
  },[inspection,complete,urlStep,setSearchParams])
  const [verification,setVerification]=useState<MoveOutVerification|null>(null)
  const [verifyLoading,setVerifyLoading]=useState(false)
  const [verifyError,setVerifyError]=useState('')
  const [verifyRevision,setVerifyRevision]=useState(0)
  const [interrupted,setInterrupted]=useState(false)
  const [showLocked,setShowLocked]=useState(false)
  const issueLock=useRef(false)
  const inspectionId=inspection?.id
  const tenantId=profile.tenant.id
  const verifyScope=useMemo(()=>inspectionId?({inspectionId,leaseId:lease.id,tenantId,organizationId}):null,[inspectionId,lease.id,tenantId,organizationId])
  useEffect(()=>{setShowLocked(false);setInterrupted(false);setVerification(null);setAck(false)},[lease.id,tenantId,organizationId])
  useEffect(()=>{
    setAck(false)
    setVerification(null);setVerifyError('')
    if(step!==4||!verifyScope||settlement||loading){setVerifyLoading(false);return}
    let active=true
    setVerifyLoading(true)
    fetchMoveOutVerification(verifyScope).then(result=>{
      if(active){setVerification(result);setInterrupted(false)}
    }).catch(e=>{if(active)setVerifyError(e instanceof Error?e.message:'Verification unavailable.')})
      .finally(()=>{if(active)setVerifyLoading(false)})
    return ()=>{active=false}
  },[step,verifyScope,settlement,loading,verifyRevision])
  function retryVerification(){
    if(busy||verifyLoading)return
    setAck(false);setVerifyLoading(true);setVerifyRevision(v=>v+1)
  }
  function viewLocked(){
    setShowLocked(true)
    if(!financialReady){refresh();onRefresh()}
  }

  async function mutation(run:()=>Promise<void>,message:string) {
    setBusy(true);setError('')
    try {await run();setNotice(message);refresh();onRefresh()}
    catch(e){setError(e instanceof Error?e.message:'Unable to save changes.')}
    finally {setBusy(false)}
  }
  async function start() {
    if(!canStart||busy||inspection||!workspace?.schemaReady||!inspectionDate)return
    await mutation(()=>beginMoveOutInspection({
      organizationId,leaseId:lease.id,tenantId:profile.tenant.id,unitId:lease.unit_id,date:inspectionDate,notes:inspectionNotes,
    }),'Inspection created. You can now add itemised charges.')
  }
  function openNewCharge() {
    if(!inspection||complete||busy)return
    setChargeError('');setAmountInvalid(false);setEditCharge(null);setChargeTitle('');setChargeAmount('');setChargeDescription('');setShowForm(true);setError('')
  }
  function openEditCharge(charge:MoveOutCharge) {
    if(!inspection||complete||busy)return
    setChargeError('');setAmountInvalid(false);setEditCharge(charge);setChargeTitle(charge.title);setChargeAmount(String(charge.amount));
    setChargeDescription(charge.description ?? '');setShowForm(true);setError('')
  }
  async function saveCharge(event:FormEvent) {
    event.preventDefault()
    if (!inspection || complete || busy)return
    const amount=parseRepairAmount(chargeAmount)
    setAmountInvalid(amount===null)
    if(amount===null || !chargeTitle.trim()) {
      const form = event.currentTarget as HTMLFormElement
      form.querySelector<HTMLInputElement>(amount===null?'[name="amount"]':'[name="chargeTitle"]')?.focus()
      setChargeError(amount===null?'Check the charge amount':'Enter a charge name.');return
    }
    setBusy(true);setChargeError('');setError('')
    try {
      if(editCharge)await editMoveOutCharge(editCharge.id,chargeTitle,amount,chargeDescription)
      else await addMoveOutCharge(inspection.id,chargeTitle,amount,chargeDescription)
      setShowForm(false);setNotice('Inspection charge saved.');refresh()
    }catch(e){setChargeError(e instanceof Error?e.message:'Could not save charge.')}
    finally{setBusy(false)}
  }
  async function processInvoice() {
    if (!inspection || !verifyScope || !complete || !ack || busy || settlement || interrupted || issueLock.current || verifyLoading || verifyError || verification?.status!=='ready' || verification.figures.inspection_total!==subtotal) return
    issueLock.current=true
    setBusy(true);setError('');setAck(false)
    let attempted=false
    try {
      // Re-read before submission; changed amounts require a fresh review.
      const checked=await fetchMoveOutVerification(verifyScope)
      setVerification(checked)
      if(checked.status==='processed'){setShowLocked(true);refresh();onRefresh();return}
      if(checked.status!=='ready')return
      if(JSON.stringify(checked.figures)!==JSON.stringify(verification.figures)){
        setNotice('Verified amounts changed. Review the updated settlement before issuing.');return
      }
      attempted=true
      const result = await processMoveOutInvoice(inspection.id)
      setShowLocked(true);setInterrupted(false)
      setNotice(result.already_processed?'Final invoice already exists. Showing the recorded settlement.':'Final invoice processed and deposit allocations recorded.')
      refresh()
      onRefresh()
    } catch (e) {
      if(attempted){setInterrupted(true);setVerification(null)}
      else{setVerification(null);setVerifyError(e instanceof Error?e.message:'Verification unavailable.')}
    } finally {issueLock.current=false;setBusy(false)}
  }
  const finalInvoiceId=financialReady?finalInvoice?.id:null
  const recordedDelivery=smsRow?.invoice_id===finalInvoiceId?smsRow:workspace?.smsDelivery?.invoice_id===finalInvoiceId?workspace.smsDelivery:null
  const preview=smsPreview?.invoice_id===finalInvoiceId?smsPreview:null
  const uncertain=uncertainFloor!==null
  const smsState=smsViewState({delivery:recordedDelivery,pending:smsPending,uncertain,loading:smsLoading,preview})
  const closure=financialReady&&lease.status==='terminated'&&workspace?.closure?.invoice_id===finalInvoiceId&&workspace.closure.lease_id===lease.id&&workspace.closure.inspection_id===inspection?.id?workspace.closure:null
  useEffect(()=>{
    setSmsPreview(null);setSmsRow(null);setUncertainFloor(null);setSmsError('')
    setKeysReturned(false);setVacated(false);setConfirmedDate(kenyaDate());setCloseConfirmation(false)
  },[finalInvoiceId,lease.id,organizationId])
  useEffect(()=>{
    if(step!==6||!finalInvoiceId||loading)return
    let active=true
    setSmsLoading(true);setSmsError('')
    fetchMoveOutSmsPreview(finalInvoiceId,organizationId).then(result=>{if(active)setSmsPreview(result)})
      .catch(e=>{if(active){setSmsPreview(null);setSmsError(e instanceof Error?e.message:'Could not load SMS preview.')}})
      .finally(()=>{if(active)setSmsLoading(false)})
    return ()=>{active=false}
  },[step,finalInvoiceId,organizationId,loading])

  async function checkSms() {
    if(!finalInvoiceId||smsLock.current||busy)return
    smsLock.current=true;setBusy(true);setSmsError('')
    try {
      const row=await fetchMoveOutSmsDelivery(finalInvoiceId)
      // A missing receipt cannot clear a previously recorded send.
      if(!row && recordedDelivery && recordedDelivery.status!=='failed'){
        setSmsError('The receipt is unavailable. Resending remains locked.')
        return
      }
      setSmsRow(row)
      if(row?.status==='accepted'||(row?.status==='failed'&&(uncertainFloor===null||row.attempt_count>uncertainFloor)))setUncertainFloor(null)
      else if(uncertainFloor!==null)setSmsError('No definitive result for the latest attempt is recorded yet. Resending remains locked.')
      try {setSmsPreview(await fetchMoveOutSmsPreview(finalInvoiceId,organizationId))}
      catch(e){setSmsPreview(null);setSmsError(e instanceof Error?e.message:'SMS preview unavailable.')}
    }catch(e){setSmsError(e instanceof Error?e.message:'Could not check delivery status.')}
    finally{smsLock.current=false;setBusy(false)}
  }
  async function sendSms() {
    if(!finalInvoiceId||!preview?.can_send||busy||smsLock.current||!['ready','failed'].includes(smsState))return
    smsLock.current=true;setBusy(true);setSmsError('')
    let floor=recordedDelivery?.attempt_count??0
    let attempted=false
    try{
      const fresh=await fetchMoveOutSmsPreview(finalInvoiceId,organizationId)
      setSmsPreview(fresh)
      if(!fresh.can_send||fresh.message!==preview.message||fresh.recipient_mask!==preview.recipient_mask){setSmsError('The recipient or summary changed. Review the updated preview before sending.');return}
      const before=await fetchMoveOutSmsDelivery(finalInvoiceId)
      setSmsRow(before)
      if(before&&before.status!=='failed')return
      floor=before?.attempt_count??floor
      attempted=true;setSmsPending(true)
      const result=await sendMoveOutInvoiceSms(finalInvoiceId)
      const row=await fetchMoveOutSmsDelivery(finalInvoiceId)
      setSmsRow(row)
      if(row?.status==='accepted'||(row?.status==='failed'&&row.attempt_count>(before?.attempt_count??floor)))setUncertainFloor(null)
      else if(result.status==='skipped'&&(!row||row.status==='failed'))setSmsError(result.reason||'SMS was not submitted. Review the status before retrying.')
      else setUncertainFloor(before?.attempt_count??floor)
    }catch(e){
      if(attempted){setUncertainFloor(floor);setSmsError('The submission outcome is uncertain. Check the recorded receipt before retrying.')}
      else setSmsError(e instanceof Error?e.message:'Could not verify the SMS preview.')
    }finally{smsLock.current=false;setSmsPending(false);setBusy(false)}
  }
  useEffect(()=>{
    if(step!==7)setCloseConfirmation(false)
  },[step])
  async function closeout() {
    if(!closeConfirmation||step!==7||!financialReady||!finalInvoice||!complete||!canStart||closure||!keysReturned||!vacated||!validCloseoutDate(confirmedDate,lease.start_date)||busy||closeLock.current)return
    closeLock.current=true;setBusy(true);setError('')
    try {
      await finalizeMoveOut(lease.id,finalInvoice.id,confirmedDate)
      setCloseConfirmation(false)
      setNotice('Closeout recorded. Reloading the verified tenancy record.')
      refresh();onRefresh()
    }catch(e){setError(e instanceof Error?e.message:'Could not verify closeout. Refresh the resident record before retrying.')}
    finally{closeLock.current=false;setBusy(false)}
  }

  const doc:MoveOutDocument={
    invoiceNumber:finalInvoice?.invoice_number??'Unassigned (Draft)',
    final:financialReady,
    organizationName:organizationName||'Dwellio',
    tenantName:profile.tenant.full_name,
    property:lease.propertyName,building:lease.buildingName,unit:lease.unitName,
    date:inspection?.inspection_date?.slice(0,10)??inspectionDate,
    issuedAt:finalInvoice?.issued_at??null,
    previousArrears:financialReady?settlement!.arrears_total:priorBalance,
    inspectionTotal:financialReady?settlement!.inspection_total:subtotal,
    additionalTotal:financialReady?settlement!.additional_total:0,
    deposit:financialReady?settlement!.deposit_held:agreedDeposit,
    applied:financialReady?settlement!.deposit_applied:applied,
    refundable:financialReady?settlement!.deposit_refundable:refund,
    payable:financialReady?settlement!.tenant_payable:payable,
  }
  function printDocument(){try{printMoveOutDraft(doc)}catch(e){setError(e instanceof Error?e.message:'Could not open the print sheet.')}}
  function downloadDocument(){try{downloadMoveOutDraftPdf(doc)}catch(e){setError(e instanceof Error?e.message:'Could not prepare the PDF.')}}
  if(loading)return <Panel><button className="mo-link" onClick={()=>setSearchParams({view:'overview'})}><Icon name="arrow_back"/> Back to resident record</button><p role="status" className="mo-muted">Loading inspection workspace…</p></Panel>
  if(loadError||!workspace?.schemaReady)return <section className="mo-card mo-empty" role="alert"><span className="mo-empty-icon mo-error"><Icon name="cloud_off"/></span><h3>Could not load inspection workspace</h3><p>{loadError||workspace?.error||'Inspection storage is unavailable.'}</p><button className="ra-button ra-primary" onClick={refresh}><Icon name="refresh"/> Retry</button><button className="mo-link" onClick={()=>setSearchParams({view:'overview'})}>Back to resident record</button></section>
  if(!inspection&&!canStart)return <section className="mo-card mo-empty"><span className="mo-empty-icon"><Icon name="person_off"/></span><h3>Inspection setup cannot start</h3><p>There is no active or eligible tenancy for this handover. Inspections must be linked to an eligible tenancy.</p><div className="mo-missing-reasons"><strong>Why this happens</strong><ul><li>The resident may have no assigned unit.</li><li>The previous tenancy may already have ended.</li></ul></div><div className="mo-missing-actions"><Link className="ra-button ra-primary" to="/tenants"><Icon name="group"/> Select a tenant</Link><Link className="ra-button" to={'/properties/'+lease.propertyId}>View property units</Link></div></section>
  const statusLabel=complete?'Inspection completed':inspection?'In progress':'Not started'
  const locked=complete||busy
  async function saveSetup(next:boolean) {
    if(!inspection||locked||!inspectionDate)return
    setBusy(true);setError('')
    try {
      await updateMoveOutInspection(inspection.id,{inspected_at:inspectionDate,notes:inspectionNotes||null})
      setNotice('Inspection details saved.')
      if(next)setStep(2)
      refresh()
    } catch(e){setError(e instanceof Error?e.message:'Unable to save inspection details.')}
    finally{setBusy(false)}
  }
  const issued = !!settlement || step===4 && verification?.status==='processed'
  const reviewingStatement = financialReady && (step===3 || (step===4 && showLocked))
  const stageLabel = reviewingStatement?'Locked':issued?'Issued':step===3?'Indicative':'Draft review'
  return (
    <div className={'mo-workspace'+(step===2?' mo-charge-workspace':step>=5?' mo-completion-workspace':step===3||step===4?' mo-finance-workspace':step===1&&inspection&&!complete?' mo-resuming':'')}>
      {step>=5&&<div className="mo-completion-nav">
        {step===7?<><span>Stage 7 of 7 · Closeout</span>{!closure&&<button className="ra-button" disabled={busy} onClick={()=>setStep(5)}><Icon name="description"/> View statement</button>}</>:
          <><button className="mo-link" disabled={busy} onClick={()=>{if(step===5)setShowLocked(financialReady);setStep(step===5?4:5)}}><Icon name="arrow_back"/>{step===6?'Documents':financialReady?'Statement':'Processing'}</button><span>Stage {step} of 7 · {step===5?'Documents':'SMS'}</span></>}
      </div>}
      <div className="mo-topline"><button className="mo-link" onClick={()=>step===2?setStep(1):step===4?setStep(3):step===3?setStep(2):step>=5?setStep((step-1) as Step):setSearchParams({view:'overview'})} disabled={busy}><Icon name="arrow_back"/>{step===2?'Back to inspection setup':step===4?'Back to settlement':step===3?'Back to charges':step===5?'Back to statement':step===6?'Back to documents':step===7?'Back to SMS':'Back to '+profile.tenant.full_name}</button><span><Icon name={complete?'lock':'assignment'}/> {complete?'Inspection completed'+(inspectionTimestamp(inspection?.completed_at)?' · '+inspectionTimestamp(inspection?.completed_at):''):step===2?'Proposed tenancy charges · Separate from landlord expenses':inspection?`Inspection in progress · ${charges.length} ${charges.length===1?'charge':'charges'} drafted`:'Handover workspace'}</span></div>
      <section className="mo-card mo-tenancy">
        <div className="mo-identity"><div className="mo-avatar">{initials(profile.tenant.full_name)}</div><div><h2>{profile.tenant.full_name}</h2><p>{lease.propertyName} · {lease.buildingName} · Unit {lease.unitName}</p><div className="mo-identity-status"><Status status={lease.status}/>{complete&&<span className="mo-badge mo-ok"><Icon name="lock"/> Completed</span>}{!lease.notice_date&&!complete&&<span>No formal move-out notice yet</span>}</div></div></div>
        <div className="mo-tenancy-metrics"><div><p>Agreed deposit</p><strong>{money(agreedDeposit)}</strong></div><div><p>{step===3||step===4?'Worksheet status':step===1?'Inspection status':complete?'Final repair charges':'Proposed subtotal'}</p>{step===3||step===4?<span className={'mo-badge '+(issued?'mo-ok':'mo-pending')}>{stageLabel}</span>:step===1?<span className={'mo-badge '+(complete?'mo-ok':'mo-pending')}><Icon name={complete?'check_circle':inspection?'pending':'radio_button_unchecked'}/>{statusLabel}</span>:<strong>{money(subtotal)}</strong>}</div></div>
      </section>
      {step===2 && <section className="mo-card mo-mobile-handover">
        <div><h2>{profile.tenant.full_name}</h2>
          <span className={'mo-badge '+(complete?'mo-ok':'mo-pending')}><Icon name={complete?'lock':'pending'}/>{complete?'Completed':'Step 2/7'}</span>
        </div>
        <p>{lease.propertyName} · {lease.unitName} · Deposit {money(agreedDeposit,true)}</p>
      </section>}
      {(step===3||step===4)&&<section className="mo-card mo-mobile-handover">
        <div><h2>{profile.tenant.full_name}</h2>
          <span className={'mo-badge '+(issued?'mo-ok':'mo-pending')}><Icon name={issued?'lock':step===3?'schedule':'edit_note'}/>{stageLabel}</span>
        </div>
        <p>{lease.propertyName} · {lease.unitName}{step===3&&!issued?' · Deposit '+money(agreedDeposit,true):''}</p>
      </section>}
      <InspectionProgress step={step} started={!!inspection} complete={complete} processed={financialReady} smsDone={recordedDelivery?.status==='accepted'} closed={!!closure} busy={busy} onStep={n=>{
        if(step===1 && n===2 && inspection && !complete) {
          if(!inspectionDate) {document.querySelector<HTMLInputElement>('.mo-setup input[type=date]')?.reportValidity();return}
          if(inspectionNotes!==(inspection.notes??'') || inspectionDate!==inspection.inspection_date?.slice(0,10)) {
            void saveSetup(true)
            return
          }
        }
        setStep(n as Step)
      }}/>
      {error && <div role="alert" className="mo-banner mo-error"><Icon name="error"/>{error}</div>}
      {notice && <div role="status" className="mo-banner mo-ok"><Icon name="check_circle"/>{notice}<button type="button" aria-label="Dismiss notification" onClick={()=>setNotice('')}><Icon name="close"/></button></div>}
      {step===1 && <div className="mo-setup-grid">
        <section className="mo-card mo-setup"><header className="mo-section-head"><div><h3>{complete?'1. Inspection setup (read-only)':inspection?<><span className="mo-wide">1. Inspection setup (resumed)</span><span className="mo-small">Resume setup</span></>:'1. Inspection setup'}</h3><p>{complete?'The completed inspection is locked. View its finalised repair charges.':inspection?'Update key handover notes or inspection date, or proceed to review itemised repair charges.':'Confirm the inspection date and record initial key or unit condition notes before adding proposed repair charges.'}</p></div>{inspectionTimestamp(inspection?.updated_at,true)&&<time className="mo-saved-time" dateTime={inspection?.updated_at??undefined}>Last saved {inspectionTimestamp(inspection?.updated_at,true)}</time>}{inspection&&!complete&&inspectionTimestamp(inspection.created_at)&&<span className="mo-small">Started {inspectionTimestamp(inspection.created_at)}</span>}</header>
          <div className="mo-setup-fields"><label>Inspection date<input type="date" value={inspectionDate} onChange={e=>setInspectionDate(e.target.value)} disabled={locked} required/></label><div><span className="mo-field-label">Inspection status</span><div className="mo-status-box"><span className={'mo-badge '+(complete?'mo-ok':'mo-pending')}><Icon name={complete?'lock':'pending'}/>{statusLabel}</span><small>{inspection?`${charges.length} proposed ${charges.length===1?'charge':'charges'}`:'Ready to begin'}</small>{inspectionTimestamp(inspection?.created_at)&&<small>Started {inspectionTimestamp(inspection?.created_at)}</small>}</div></div></div>
          <label className="mo-notes">Notes for keys or observed damage<textarea rows={4} maxLength={1000} value={inspectionNotes} onChange={e=>setInspectionNotes(e.target.value)} disabled={locked} placeholder="Record returned keys, access devices and observed damage…"/><small>{complete?'Inspection notes are locked.':'Optional during setup. You can update these notes before completing the inspection.'}</small></label>
          <footer className="mo-setup-actions">{!inspection?<><button className="ra-button" disabled={busy} onClick={()=>setSearchParams({view:'overview'})}>Cancel</button><button className="ra-button ra-primary" disabled={busy||!inspectionDate} onClick={()=>void start()}><Icon name="play_arrow"/>{busy?'Starting…':'Begin inspection'}</button></>:<>{!complete&&<button disabled={busy||!inspectionDate} className="ra-button" onClick={()=>void saveSetup(false)}><Icon name="save"/> Save changes</button>}<button disabled={busy||(!complete&&!inspectionDate)} className="ra-button ra-primary" onClick={()=>complete?setStep(2):void saveSetup(true)}>{complete?'View finalised charges':'Proceed to charges'}<Icon name="arrow_forward"/></button></>}</footer>
        </section>
        <aside className="mo-setup-aside"><div className="mo-banner mo-info"><Icon name="info"/><div><strong>{lease.notice_date?'Inspection and notice are separate':'Early handover allowed'}</strong><p>Starting an inspection prepares proposed charges without changing the lease, issuing an invoice, vacating the unit or deducting the deposit.</p></div></div><section className="mo-card mo-details"><h3>Tenancy details</h3><dl><div><dt>Property</dt><dd>{lease.propertyName}</dd></div><div><dt>Unit</dt><dd>{lease.buildingName} · {lease.unitName}</dd></div><div><dt>Lease status</dt><dd>{lease.status.replaceAll('_',' ')}</dd></div><div><dt>Agreed deposit</dt><dd>{money(agreedDeposit)}</dd></div></dl></section></aside>
      </div>}
      {step===2 && inspection && <ChargeLedger charges={charges} inspection={inspection} busy={busy} onAdd={openNewCharge} onEdit={openEditCharge} onRemove={c=>{if(!complete&&!busy){setChargeError('');setRemoveCharge(c)}}} onComplete={()=>{if(!complete&&!busy){setChargeError('');setCompleteConfirmation(true)}}} onReview={()=>setStep(3)}/>}

      {step===3 && (financialReady&&settlement&&finalInvoice
        ? <LockedStatement number={finalInvoice.invoice_number} issuedAt={finalInvoice.issued_at??null} figures={settlement} charges={charges} backLabel="Back to charges" onBack={()=>setStep(2)} onContinue={()=>setStep(5)}/>
        : settlement ? <section className="mo-card mo-set-card"><h3>Recorded settlement</h3><p>The linked statement needs to be reloaded.</p><button className="ra-button ra-primary" onClick={()=>setStep(4)}>View recorded settlement</button></section> : <SettlementWorksheet onBack={()=>setStep(2)} figures={draft} charges={charges} busy={busy} onContinue={()=>setStep(4)}/>)}
      {step===4 && (financialReady&&settlement&&finalInvoice
        ? showLocked
          ? <LockedStatement number={finalInvoice.invoice_number} issuedAt={finalInvoice.issued_at??null} figures={settlement} charges={charges} onBack={()=>setStep(3)} onContinue={()=>setStep(5)}/>
          : <AlreadyProcessed number={finalInvoice.invoice_number} issuedAt={finalInvoice.issued_at??null} onBack={()=>setStep(3)} onView={viewLocked}/>
        : settlement
          ? <section className="mo-card mo-set-card" role="alert"><h3>Recorded settlement unavailable</h3><p>The settlement exists but its linked statement could not be verified. Processing is blocked to protect the ledger.</p><button className="ra-button ra-primary" onClick={viewLocked}><Icon name="refresh"/> Reload locked statement</button></section>
          : <ProcessInvoiceView verification={verification} loading={verifyLoading} error={verifyError} interrupted={interrupted} complete={complete} completedAt={inspection?.completed_at??null} charges={charges} busy={busy} ack={ack} onAck={setAck} onBack={()=>setStep(3)} onCharges={()=>{setStep(2);refresh()}} onRetry={retryVerification} onProcess={()=>void processInvoice()} onLocked={viewLocked}/>)}

      {step===5 && (settlement&&!financialReady
        ? <section className="mo-card mo-completion-card" role="alert"><h2>Recorded statement unavailable</h2><p>The linked invoice could not be verified. The official document remains blocked.</p><button className="ra-button ra-primary" onClick={()=>{refresh();onRefresh()}}><Icon name="refresh"/> Reload statement</button></section>
        : <FinalDocumentView doc={doc} busy={busy} onPrint={printDocument} onDownload={downloadDocument} onBack={()=>{setShowLocked(financialReady);setStep(4)}} onNext={()=>setStep(6)}/>)}
      {step===6 && <SmsDeliveryView state={financialReady?smsState:'blocked'} preview={preview} delivery={recordedDelivery} reference={doc.invoiceNumber} tenantName={doc.tenantName} phone={profile.tenant.phone} error={smsError} busy={busy||smsLoading} onSend={()=>void sendSms()} onRetry={()=>void sendSms()} onCheck={()=>finalInvoiceId?void checkSms():setStep(4)} onContinue={()=>setStep(7)}/>}
      {step===7 && (closure
        ? <CloseoutComplete doc={doc} closure={closure} propertyId={lease.propertyId} unitId={lease.unit_id} onStatement={()=>setStep(5)} onDownload={downloadDocument}/>
        : <CloseoutView doc={doc} leaseStatus={lease.status} unit={lease.unitName} startDate={lease.start_date} date={confirmedDate} keys={keysReturned} vacated={vacated} busy={busy} complete={complete} onDate={setConfirmedDate} onKeys={setKeysReturned} onVacated={setVacated} onProcess={()=>setStep(4)} onStatement={()=>setStep(5)} onConfirm={()=>{setError('');setCloseConfirmation(true)}}/>)}
      {step===7&&!closure&&financialReady&&canStart&&closeConfirmation&&<CloseoutConfirmation doc={doc} date={confirmedDate} busy={busy} error={error} onConfirm={()=>void closeout()} onCancel={()=>setCloseConfirmation(false)}/>}

      {showForm && inspection && !complete && <ResidentSheet title={editCharge?'Edit repair charge':'Add repair charge'} context={profile.tenant.full_name+' · '+lease.propertyName+' '+lease.unitName} busy={busy} onClose={()=>setShowForm(false)} footer={<><button type="button" disabled={busy} className="ra-button" onClick={()=>setShowForm(false)}>Cancel</button><button disabled={busy} className="ra-button ra-primary" form="mo-charge-form" type="submit">{busy?'Saving…':'Save charge'}</button></>}>
        <form id="mo-charge-form" className="mo-charge-form" noValidate onSubmit={e=>void saveCharge(e)}>
          {!editCharge&&<div className="ra-note"><Icon name="info"/><p>Tenancy handover charges are separate from landlord expenses.</p></div>}
          {chargeError&&<div className="ra-note ra-error" role="alert"><Icon name="error"/><div><strong>{chargeError}</strong>{amountInvalid&&<p>Enter a positive amount in KSh greater than 0.00 before saving.</p>}</div></div>}
          <label>Charge name<input name="chargeTitle" disabled={busy} required maxLength={150} value={chargeTitle} onChange={e=>setChargeTitle(e.target.value)} placeholder="e.g. Repainting"/></label>
          <label>Amount (KSh)<span className="mo-currency-input"><span aria-hidden="true">KSh</span><input required name="amount" disabled={busy} inputMode="decimal" placeholder="0.00" value={chargeAmount} aria-invalid={amountInvalid} aria-describedby={amountInvalid?'mo-amount-error':undefined} onChange={e=>{setChargeAmount(e.target.value);setAmountInvalid(false);setChargeError('')}}/></span>{amountInvalid&&<small id="mo-amount-error" className="ra-invalid"><Icon name="warning"/> Amount must be a positive number (e.g. 2,400.00).</small>}{!amountInvalid&&<small className="ra-muted">Must be a positive amount in KSh.</small>}</label>
          <label>Location & observed condition (optional)<textarea disabled={busy} rows={3} maxLength={1000} value={chargeDescription} onChange={e=>setChargeDescription(e.target.value)} placeholder="Location, damage, repair details…"/></label>
        </form>
      </ResidentSheet>}
      {removeCharge&&inspection&&!complete&&<ResidentSheet title={'Remove '+removeCharge.title+'?'} context={profile.tenant.full_name+' · '+lease.unitName} busy={busy} onClose={()=>setRemoveCharge(null)} footer={<><button className="ra-button" disabled={busy} onClick={()=>setRemoveCharge(null)}>Cancel</button><button className="ra-button ra-danger-solid" disabled={busy} onClick={async()=>{setBusy(true);setChargeError('');try{await removeMoveOutCharge(removeCharge.id);setRemoveCharge(null);setNotice('Charge removed.');refresh()}catch(e){setChargeError(e instanceof Error?e.message:'Could not remove charge.')}finally{setBusy(false)}}}>{busy?'Removing…':'Remove charge'}</button></>}>
        <RepairChargeRemovalSummary charges={charges} charge={removeCharge} tenantName={profile.tenant.full_name}/>{chargeError&&<p role="alert" className="ra-invalid">{chargeError}</p>}
      </ResidentSheet>}
      {completeConfirmation&&inspection&&!complete&&<ResidentSheet title="Complete inspection?" context={profile.tenant.full_name+' · '+lease.unitName} busy={busy} onClose={()=>setCompleteConfirmation(false)} footer={<><button className="ra-button" disabled={busy} onClick={()=>setCompleteConfirmation(false)}>Cancel</button><button className="ra-button ra-primary" disabled={busy} onClick={async()=>{setBusy(true);setChargeError('');try{await updateMoveOutInspection(inspection.id,{status:'completed'});setCompleteConfirmation(false);setNotice('Inspection marked completed.');refresh();onRefresh()}catch(e){setChargeError(e instanceof Error?e.message:'Could not complete inspection.')}finally{setBusy(false)}}}>{busy?'Completing…':'Complete inspection'}</button></>}>
        <div className="ra-panel"><strong>Proposed repair subtotal ({charges.length} {charges.length===1?'item':'items'})</strong><span>{money(subtotal)}</span></div><div className="ra-note ra-warning"><Icon name="lock"/><p>Completing the inspection locks the charges. {charges.length===0?'This inspection will have zero repair deductions. ':''}No invoice or deposit settlement will be processed yet.</p></div>{chargeError&&<p role="alert" className="ra-invalid">{chargeError}</p>}
      </ResidentSheet>}
    </div>
  )
}
