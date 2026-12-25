import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { TenantLease, TenantProfile } from '../data/tenantManagementRepository'
import {
  addMoveOutCharge, beginMoveOutInspection, editMoveOutCharge,
  fetchMoveOutWorkspace, removeMoveOutCharge, updateMoveOutInspection, finalizeMoveOut,
  processMoveOutInvoice, sendMoveOutInvoiceSms,
  type MoveOutCharge, type MoveOutWorkspace,
} from '../data/moveOutRepository'
import { Icon, dateLabel, initials, money, kenyaDate, Status } from './tenantUi'
import ResidentSheet from './ResidentSheet'
import { ChargeLedger, InspectionProgress, inspectionTimestamp, parseRepairAmount, projectedChargeSubtotal, RepairChargeRemovalSummary } from './MoveOutInspectionViews'
import { downloadMoveOutDraftPdf, printMoveOutDraft } from './moveOutDocuments'

type Props = { organizationId: string; profile: TenantProfile; lease: TenantLease; onRefresh: () => void }
type Step = 1|2|3|4|5|6|7

function Panel({ children, className='' }: {children:ReactNode;className?:string}) {
  return <section className={`ts-surface ts-info-card ${className}`}>{children}</section>
}
function Heading({icon,title,subtitle,aside}:{
  icon:string;title:string;subtitle:string;aside?:ReactNode
}) {
  return <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
    <div className="flex items-start gap-3">
      <span className="ts-card-icon"><Icon name={icon}/></span>
      <div><h3 className="font-['Newsreader'] text-[25px] leading-tight font-semibold text-[#10211c]">{title}</h3>
        <p className="text-[12px] text-[#737875] leading-6">{subtitle}</p></div>
    </div>{aside}
  </div>
}
function AmountRow({label,value,strong=false}: {label:string;value:number|null;strong?:boolean}) {
  return <div className={`flex justify-between items-center gap-4 py-2.5 text-[12px] ${strong?'border-t border-[#dcece2] mt-1 pt-4 font-extrabold text-[#10211c]':'text-[#506459]'}`}>
    <span>{label}</span><strong className="tabular-nums text-right">{money(value)}</strong>
  </div>
}
function Chip({children}: {children:ReactNode}) {
  return <span className="inline-flex items-center rounded-full bg-[#e2f2e8] px-3 py-1.5 text-[11px] font-extrabold text-[#1e6a59]">{children}</span>
}

export default function MoveOutSuite({organizationId,profile,lease,onRefresh}:Props) {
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
  const [smsConfirmation,setSmsConfirmation] = useState(false)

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
  const arrearSources = (workspace?.arrearSources ?? []).map(row => ({
    invoiceNumber: profile.invoices.find(invoice => invoice.id === row.source_invoice_id)?.invoice_number
      ?? row.source_invoice_id.slice(0,8),
    amount: row.amount,
  }))
  // Indicative only. The actual settlement must come from the server-side
  // invoice and payment ledger at the moment of processing, NOT this screen.
  const priorBalance = profile.balance
  const obligations = priorBalance === null ? null : priorBalance + subtotal
  const agreedDeposit = Math.max(0,Number(lease.deposit_amount))
  const applied = obligations === null ? null : Math.min(agreedDeposit,obligations)
  const refund = obligations === null ? null : Math.max(0,agreedDeposit-obligations)
  const payable = obligations === null ? null : Math.max(0,obligations-agreedDeposit)
  const complete = inspection?.status === 'completed'
  const step:Step = !inspection ? 1 : !complete&&urlStep>2 ? 2 : urlStep
  const canStart = ['active','notice_given','expired'].includes(lease.status)
  const finalInvoice = profile.invoices.find(i =>
    i.lease_id === lease.id && i.invoice_type === 'move_out' && i.status !== 'void',
  ) ?? null
  const financialReady = !!settlement && !!finalInvoice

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
    if (!inspection || !complete || !ack || busy || settlement) return
    setBusy(true);setError('')
    try {
      const result = await processMoveOutInvoice(inspection.id)
      setNotice(`Final invoice ${result.invoice_number ?? 'created'} processed and deposit allocations recorded.`)
      setStep(5)
      refresh()
      onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not process the final invoice.')
    } finally {setBusy(false)}
  }
  async function sendSms() {
    if (!settlement || busy) return
    setBusy(true);setError('')
    try {
      const result = await sendMoveOutInvoiceSms(settlement.invoice_id)
      setSmsConfirmation(false)
      setNotice(result.status === 'accepted'
        ? 'Move-out summary accepted by the SMS provider. Handset delivery is unconfirmed.'
        : `SMS status: ${result.status}. ${result.reason ?? ''}`)
      refresh()
    } catch(e) {
      setError(e instanceof Error ? e.message : 'Unable to send move-out statement.')
      setSmsConfirmation(false)
    } finally {setBusy(false)}
  }
  async function closeout() {
    if (!finalInvoice || !complete || !keysReturned || !vacated || busy) return
    setBusy(true);setError('')
    try {
      await finalizeMoveOut(lease.id, finalInvoice.id, confirmedDate)
      setCloseConfirmation(false)
      setNotice('Move-out finalized: lease terminated and unit marked vacant.')
      onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to finalize move-out.')
    } finally {setBusy(false)}
  }

  const doc = {
    invoiceNumber: finalInvoice?.invoice_number ?? 'DRAFT - Not issued',
    final: financialReady,
    arrearSources,
    tenantName: profile.tenant.full_name,
    phone: profile.tenant.phone,
    property: lease.propertyName,
    unit: lease.unitName,
    date: inspection?.inspection_date?.slice(0,10) ?? inspectionDate,
    charges,
    previousArrears: settlement?.arrears_total ?? priorBalance,
    deposit: settlement?.deposit_held ?? agreedDeposit,
    applied: settlement?.deposit_applied ?? applied,
    refundable: settlement?.deposit_refundable ?? refund,
    payable: settlement?.tenant_payable ?? payable,
  }

  if(loading)return <Panel><button className="mo-link" onClick={()=>setSearchParams({view:'overview'})}><Icon name="arrow_back"/> Back to resident record</button><p role="status" className="mo-muted">Loading inspection workspace…</p></Panel>
  if(loadError||!workspace?.schemaReady)return <section className="mo-card mo-empty" role="alert"><span className="mo-empty-icon mo-error"><Icon name="cloud_off"/></span><h3>Could not load inspection workspace</h3><p>{loadError||workspace?.error||'Inspection storage is unavailable.'}</p><button className="ra-button ra-primary" onClick={refresh}><Icon name="refresh"/> Retry</button><button className="mo-link" onClick={()=>setSearchParams({view:'overview'})}>Back to resident record</button></section>
  if(!inspection&&!canStart)return <section className="mo-card mo-empty"><span className="mo-empty-icon"><Icon name="person_off"/></span><h3>Inspection setup cannot start</h3><p>There is no active or eligible tenancy for this handover. Inspections must be linked to an eligible tenancy.</p><div className="mo-missing-actions"><Link className="ra-button ra-primary" to="/tenants"><Icon name="group"/> Select a tenant</Link><Link className="ra-button" to={'/properties/'+lease.propertyId}>View property units</Link></div></section>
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
  return (
    <div className={'mo-workspace'+(step===2?' mo-charge-workspace':'')}>
      <div className="mo-topline"><button className="mo-link" onClick={()=>step===2?setStep(1):setSearchParams({view:'overview'})} disabled={busy}><Icon name="arrow_back"/>{step===2?'Back to inspection setup':'Back to '+profile.tenant.full_name}</button><span><Icon name={complete?'lock':'assignment'}/> {complete?'Inspection completed'+(inspectionTimestamp(inspection?.completed_at)?' · '+inspectionTimestamp(inspection?.completed_at):''):step===2?'Proposed tenancy charges · Separate from landlord expenses':inspection?`Inspection in progress · ${charges.length} charges drafted`:'Handover workspace'}</span></div>
      <section className="mo-card mo-tenancy">
        <div className="mo-identity"><div className="mo-avatar">{initials(profile.tenant.full_name)}</div><div><h2>{profile.tenant.full_name}</h2><p>{lease.propertyName} · {lease.buildingName} · Unit {lease.unitName}</p><div className="mo-identity-status"><Status status={lease.status}/>{complete&&<span className="mo-badge mo-ok"><Icon name="lock"/> Completed</span>}{!lease.notice_date&&!complete&&<span>No formal move-out notice yet</span>}</div></div></div>
        <div className="mo-tenancy-metrics"><div><p>Agreed deposit</p><strong>{money(agreedDeposit)}</strong></div><div><p>{step===1?'Inspection status':complete?'Final repair charges':'Proposed subtotal'}</p>{step===1?<span className={'mo-badge '+(complete?'mo-ok':'mo-pending')}><Icon name={complete?'check_circle':inspection?'pending':'radio_button_unchecked'}/>{statusLabel}</span>:<strong>{money(subtotal)}</strong>}</div></div>
      </section>
      <InspectionProgress step={step} started={!!inspection} complete={complete} processed={financialReady} busy={busy} onStep={n=>setStep(n as Step)}/>
      {error && <div role="alert" className="mo-banner mo-error"><Icon name="error"/>{error}</div>}
      {notice && <div role="status" className="mo-banner mo-ok"><Icon name="check_circle"/>{notice}<button type="button" aria-label="Dismiss notification" onClick={()=>setNotice('')}><Icon name="close"/></button></div>}
      {step===1 && <div className="mo-setup-grid">
        <section className="mo-card mo-setup"><header className="mo-section-head"><div><h3>{complete?'1. Inspection setup (read-only)':inspection?'1. Inspection setup (resumed)':'1. Inspection setup'}</h3><p>{complete?'The completed inspection is locked. View its finalised repair charges.':inspection?'Update key handover notes or inspection date, or proceed to review itemised repair charges.':'Confirm the inspection date and record initial key or unit condition notes before adding proposed repair charges.'}</p></div>{inspectionTimestamp(inspection?.updated_at,true)&&<time className="mo-saved-time" dateTime={inspection?.updated_at??undefined}>Last saved {inspectionTimestamp(inspection?.updated_at,true)}</time>}</header>
          <div className="mo-setup-fields"><label>Inspection date<input type="date" value={inspectionDate} onChange={e=>setInspectionDate(e.target.value)} disabled={locked} required/></label><div><span className="mo-field-label">Inspection status</span><div className="mo-status-box"><span className={'mo-badge '+(complete?'mo-ok':'mo-pending')}><Icon name={complete?'lock':'pending'}/>{statusLabel}</span><small>{inspection?`${charges.length} proposed charges`:'Ready to begin'}</small>{inspectionTimestamp(inspection?.created_at)&&<small>Started {inspectionTimestamp(inspection?.created_at)}</small>}</div></div></div>
          <label className="mo-notes">Notes for keys or observed damage<textarea rows={4} maxLength={1000} value={inspectionNotes} onChange={e=>setInspectionNotes(e.target.value)} disabled={locked} placeholder="Record returned keys, access devices and observed damage…"/><small>{complete?'Inspection notes are locked.':'Optional during setup. You can update these notes before completing the inspection.'}</small></label>
          <footer className="mo-setup-actions">{!inspection?<><button className="ra-button" disabled={busy} onClick={()=>setSearchParams({view:'overview'})}>Cancel</button><button className="ra-button ra-primary" disabled={busy||!inspectionDate} onClick={()=>void start()}><Icon name="play_arrow"/>{busy?'Starting…':'Begin inspection'}</button></>:<>{!complete&&<button disabled={busy||!inspectionDate} className="ra-button" onClick={()=>void saveSetup(false)}><Icon name="save"/> Save changes</button>}<button disabled={busy||(!complete&&!inspectionDate)} className="ra-button ra-primary" onClick={()=>complete?setStep(2):void saveSetup(true)}>{complete?'View finalised charges':'Proceed to charges'}<Icon name="arrow_forward"/></button></>}</footer>
        </section>
        <aside className="mo-setup-aside"><div className="mo-banner mo-info"><Icon name="info"/><div><strong>{lease.notice_date?'Inspection and notice are separate':'Early handover allowed'}</strong><p>Starting an inspection prepares proposed charges without changing the lease, issuing an invoice, vacating the unit or deducting the deposit.</p></div></div><section className="mo-card mo-details"><h3>Tenancy details</h3><dl><div><dt>Property</dt><dd>{lease.propertyName}</dd></div><div><dt>Unit</dt><dd>{lease.buildingName} · {lease.unitName}</dd></div><div><dt>Lease status</dt><dd>{lease.status.replaceAll('_',' ')}</dd></div><div><dt>Agreed deposit</dt><dd>{money(agreedDeposit)}</dd></div></dl></section></aside>
      </div>}
      {step===2 && inspection && <ChargeLedger charges={charges} inspection={inspection} busy={busy} onAdd={openNewCharge} onEdit={openEditCharge} onRemove={c=>{if(!complete&&!busy){setChargeError('');setRemoveCharge(c)}}} onComplete={()=>{if(!complete&&!busy){setChargeError('');setCompleteConfirmation(true)}}} onReview={()=>setStep(3)}/>}

      {step===3 && <div className="grid lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)] gap-5">
        <div className="space-y-5">
          <Panel><Heading icon="account_tree" title="Previous arrears" subtitle="Outstanding amount from the existing tenant invoice records."/>
            <div className="rounded-xl bg-[#edf8f0] p-4">
              <AmountRow label="Indicative historical balance" value={priorBalance} strong/>
              {profile.invoices.filter(i=>i.status!=='void').slice(0,8).map(i=>
                <div key={i.id} className="flex justify-between gap-3 mt-3 text-[11px] text-[#67776d]">
                  <span>{i.invoice_number} · {dateLabel(i.billing_period_start)}</span><span>{money(i.outstanding_amount)}</span>
                </div>)}
            </div>
            <div className="ts-soft-notice"><Icon name="info"/>
              Previous invoice totals can include carried-forward debt. A server-side ledger must verify arrears from payments, invoice lines and source references before final processing.
            </div>
          </Panel>
          <Panel><Heading icon="handyman" title="Inspection deductions" subtitle="Recorded charges from the completed or draft inspection."/>
            {charges.map(c=><AmountRow key={c.id} label={c.title} value={c.amount}/>)}
            <AmountRow label="Inspection subtotal" value={subtotal} strong/>
          </Panel>
          <Panel><Heading icon="water_drop" title="Additional final charges" subtitle="Final utilities or rent require verified billing records before they can be included."/>
            <p className="ts-muted-note">No additional charges are invented. Any unbilled services will need a backed-up billing source and final meter readings.</p>
          </Panel>
        </div>
        <div className="space-y-5">
          <Panel><Heading icon="savings" title="Security deposit" subtitle="Held throughout the tenancy; applied only at the final settlement."/>
            <AmountRow label="Agreed security deposit" value={agreedDeposit}/>
            <AmountRow label="Indicative total obligations" value={obligations}/>
            <AmountRow label="Indicative deposit applied" value={applied}/>
            <div className="rounded-xl p-4 bg-[#e2f2e8] mt-3">
              <p className="text-[10px] uppercase font-extrabold text-[#1e6a59]">{payable!==null&&payable>0?'Indicative tenant payable':'Indicative deposit refundable'}</p>
              <strong className="block mt-1 text-2xl text-[#10211c]">{money(payable!==null&&payable>0?payable:refund)}</strong>
              <p className="mt-2 text-[11px] text-[#547061]">Refunds, if any, are handled manually outside Dwellio. No B2C integration.</p>
            </div>
          </Panel>
          <Panel><Heading icon="gpp_maybe" title="Review before issuing" subtitle="Do not lock financial records based on an unverified preview."/>
            <button className="ts-button ts-button--primary w-full" onClick={()=>setStep(4)}>
              Review processing <Icon name="arrow_forward"/></button>
            <p className="ts-muted-note mt-3">Actual arrears, deposit applications and invoice lines must be snapshotted by the backend when processed.</p>
          </Panel>
        </div>
      </div>}

      {step===4 && <Panel className="max-w-4xl mx-auto">
        <Heading icon="fact_check" title="Process final move-out invoice" subtitle="Review the charges, arrears and deposit before an official invoice is issued."/>
        <div className="ts-detail-grid ts-detail-grid--four">
          <div className="ts-detail"><div className="ts-detail-label">Inspection</div><div className="ts-detail-value">{complete?'Completed':'Not yet completed'}</div></div>
          <div className="ts-detail"><div className="ts-detail-label">Items</div><div className="ts-detail-value">{charges.length}</div></div>
          <div className="ts-detail"><div className="ts-detail-label">Charges</div><div className="ts-detail-value">{money(subtotal)}</div></div>
          <div className="ts-detail"><div className="ts-detail-label">Deposit</div><div className="ts-detail-value">{money(agreedDeposit)}</div></div>
        </div>
        <div className="ts-soft-notice"><Icon name="shield"/>
          {settlement
            ? 'An official invoice and deposit settlement have been recorded. The financial figures are locked.'
            : 'Processing uses your server-side invoices, payment allocations and actual security deposit. The operation is atomic and refuses unreconciled balances. Verify the SQL migrations are installed before proceeding.'}
        </div>
        <label className="text-[12px] mt-5 flex items-start gap-3 p-4 rounded-xl bg-[#edf8f0]">
          <input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>
          I have reviewed the inspection charges, outstanding invoices and security deposit.
        </label>
        <div className="flex flex-wrap gap-3 justify-end mt-5">
          <button type="button" className="ts-button ts-button--secondary" onClick={()=>setStep(3)}>Back to settlement</button>
          <button type="button" className="ts-button ts-button--primary"
            disabled={busy || !complete || !ack || !!settlement}
            onClick={()=>void processInvoice()}>
            <Icon name="verified"/> {busy?'Processing…':settlement?'Invoice processed':'Confirm & Process Invoice'}
          </button>
        </div>
      </Panel>}

      {step===5 && <div className="space-y-5">
        <Panel>
          <Heading icon="article" title="Final settlement statement" subtitle={financialReady?'Official settlement from your finalized invoice.':'Draft preview until the final invoice has been processed.'}/>
          <div className={`rounded-xl p-3 text-[12px] font-extrabold mb-4 ${financialReady?'bg-[#e2f2e8] text-[#1e6a59]':'bg-[#fff7df] text-[#795e13]'}`}>
            {financialReady?`FINALIZED · ${finalInvoice?.invoice_number}`:'DRAFT — NOT A FINAL INVOICE'}
          </div>
          <div className="flex flex-wrap justify-between gap-4 border-b border-[#dcece2] pb-5">
            <div><h3 className="font-['Newsreader'] text-3xl text-[#10211c]">Dwellio</h3><p className="text-[12px] text-[#737875]">{lease.propertyName}</p></div>
            <div className="text-right"><p className="ts-eyebrow">Move-out settlement statement</p><strong className="text-[12px]">{financialReady?finalInvoice?.invoice_number:'Not issued'}</strong>
              <p className="text-[11px] text-[#737875]">{dateLabel(inspection?.inspection_date?.slice(0,10)??inspectionDate)}</p></div>
          </div>
          <div className="mt-5 grid sm:grid-cols-2 gap-4">
            <div><p className="ts-eyebrow">Tenant</p><strong>{profile.tenant.full_name}</strong><p className="text-[12px] text-[#737875]">{profile.tenant.phone}</p></div>
            <div><p className="ts-eyebrow">Property / unit</p><strong>{lease.propertyName}</strong><p className="text-[12px] text-[#737875]">{lease.unitName}</p></div>
          </div>
          <div className="mt-6">{charges.map(c=><AmountRow key={c.id} label={c.title+(c.description?` — ${c.description}`:'')} value={c.amount}/>)}
            <AmountRow label="Inspection charges" value={subtotal} strong/>
            {arrearSources.map(src=><AmountRow key={src.invoiceNumber} label={`Unpaid source: ${src.invoiceNumber}`} value={src.amount}/>)}
            <AmountRow label="Previous arrears" value={doc.previousArrears}/>
            <AmountRow label="Security deposit" value={doc.deposit}/>
            <AmountRow label="Deposit applied" value={doc.applied}/>
            <AmountRow label="Tenant payable" value={doc.payable}/>
            <AmountRow label="Deposit refundable (manual)" value={doc.refundable}/>
          </div>
        </Panel>
        <div className="flex flex-wrap gap-3 justify-end">
          <button type="button" className="ts-button ts-button--secondary"
            onClick={()=>printMoveOutDraft(doc)}><Icon name="print"/> {financialReady?'Print invoice':'Print draft'}</button>
          <button type="button" className="ts-button ts-button--primary"
            onClick={()=>downloadMoveOutDraftPdf(doc)}><Icon name="download"/> {financialReady?'Download invoice PDF':'Download draft PDF'}</button>
          <button type="button" className="ts-button ts-button--secondary" onClick={()=>setStep(6)}>SMS preview <Icon name="arrow_forward"/></button>
        </div>
      </div>}

      {step===6 && <Panel>
        <Heading icon="sms" title="Final invoice via SMS" subtitle="One included SMS summarizes the amount owed and refundable deposit."/>
        <div className="grid sm:grid-cols-2 gap-4 mb-5">
          <div className="ts-detail"><div className="ts-detail-label">Recipient</div><div className="ts-detail-value">{profile.tenant.full_name}</div></div>
          <div className="ts-detail"><div className="ts-detail-label">Phone</div><div className="ts-detail-value">{profile.tenant.phone}</div></div>
        </div>
        <div className="rounded-xl bg-[#edf8f0] p-5 whitespace-pre-wrap font-mono text-[11px] leading-6 text-[#304c3e]">
          {financialReady
            ? 'Dwellio move-out: Amount owed KSh '+Number(doc.payable).toFixed(2)+'. Refundable deposit KSh '+Number(doc.refundable).toFixed(2)+'. Contact management for the full statement.'
            : 'Finalize the settlement to preview the SMS.'}
        </div>
        <div className="ts-soft-notice"><Icon name="info"/>
          The full statement remains available in the previous step. The SMS uses the finalized settlement and counts towards the monthly allowance. Provider acceptance does not guarantee handset delivery.
        </div>
        <div className="flex justify-end gap-3 mt-4">
          <button className="ts-button ts-button--primary"
            disabled={!financialReady || busy || (!!workspace?.smsDelivery && workspace.smsDelivery.status!=='failed')}
            title={!financialReady?'Process the official settlement first':'Only failed SMS submissions may be retried'}
            onClick={()=>setSmsConfirmation(true)}>
            <Icon name="send"/> {workspace?.smsDelivery?.status==='failed'?'Retry failed SMS':'Send finalized SMS'}
          </button>
          {workspace?.smsDelivery && <Chip>{`SMS: ${workspace.smsDelivery.status} · attempt ${workspace.smsDelivery.attempt_count}`}</Chip>}
          <button className="ts-button ts-button--secondary" onClick={()=>setStep(7)}>Continue to closeout <Icon name="arrow_forward"/></button>
        </div>
      </Panel>}

      {step===7 && <Panel className="max-w-4xl mx-auto">
        <Heading icon="lock_reset" title="Closeout & vacate" subtitle="Official termination is a separate, permission-checked operation after processing the final invoice."/>
        <div className="ts-detail-grid">
          <div className="ts-detail"><div className="ts-detail-label">Tenant</div><div className="ts-detail-value">{profile.tenant.full_name}</div></div>
          <div className="ts-detail"><div className="ts-detail-label">Lease status</div><div className="ts-detail-value">{lease.status.replaceAll('_',' ')}</div></div>
          <div className="ts-detail"><div className="ts-detail-label">Unit</div><div className="ts-detail-value">{lease.propertyName} · {lease.unitName}</div></div>
          <div className="ts-detail"><div className="ts-detail-label">Final invoice</div><div className="ts-detail-value">{finalInvoice?.invoice_number ?? 'Not processed'}</div></div>
        </div>
        <label className="block text-[12px] font-bold text-[#42594d] mt-5">Actual handover date
          <input type="date" value={confirmedDate} onChange={e=>setConfirmedDate(e.target.value)}
            className="mt-2 block rounded-xl border border-[#dcece2] p-3 bg-[#edf8f0]"/>
        </label>
        <div className="space-y-3 mt-5">
          <label className="flex gap-3 items-center text-[12px]"><input type="checkbox" checked={keysReturned} onChange={e=>setKeysReturned(e.target.checked)}/> Keys and access devices surrendered</label>
          <label className="flex gap-3 items-center text-[12px]"><input type="checkbox" checked={vacated} onChange={e=>setVacated(e.target.checked)}/> Tenant has physically vacated the unit</label>
        </div>
        <div className="ts-soft-notice"><Icon name="warning"/>
          Finalize Move-Out must atomically set leases.status to terminated, record terminated_at and move_out_date, and mark the unit vacant only when no conflicting occupancy or reservation exists. Outstanding debt and manual refund obligations must remain recorded.
        </div>
        <div className="flex flex-wrap justify-end gap-3 mt-6">
          <button className="ts-button ts-button--secondary" onClick={()=>setStep(5)}>View statement</button>
          <button className="ts-button ts-button--primary"
            disabled={busy || !complete || !keysReturned || !vacated || !finalInvoice || lease.status === 'terminated'}
            title={!finalInvoice?'A processed, non-void move-out invoice is required before closeout.':'Terminate lease and release the unit'}
            onClick={()=>setCloseConfirmation(true)}>
            <Icon name="lock_reset"/> {lease.status==='terminated'?'Tenancy closed':'Finalize Move-Out'}
          </button>
        </div>
      </Panel>}

      {smsConfirmation && <div className="ts-modal-shade">
        <div className="ts-modal" role="dialog" aria-modal="true" aria-label="Confirm move-out SMS">
          <div className="ts-modal-heading"><span className="ts-card-icon"><Icon name="sms"/></span>
            <div><p className="ts-eyebrow">Move-out SMS</p><h2>Send move-out summary?</h2></div>
            <button type="button" className="ts-icon-button" disabled={busy}
              onClick={()=>setSmsConfirmation(false)} aria-label="Close"><Icon name="close"/></button>
          </div>
          <p className="ts-muted-note">
            Send the final balance and refundable deposit to {profile.tenant.full_name} at {profile.tenant.phone}.
            No invoice portal link is included. All amounts come from the finalized backend snapshot.
          </p>
          <div className="ts-modal-actions">
            <button className="ts-button ts-button--secondary" disabled={busy}
              onClick={()=>setSmsConfirmation(false)}>Cancel</button>
            <button className="ts-button ts-button--primary" disabled={busy}
              onClick={()=>void sendSms()}>{busy?'Sending…':'Confirm SMS send'}</button>
          </div>
        </div>
      </div>}
      
      {closeConfirmation && <div className="ts-modal-shade">
        <div className="ts-modal" role="dialog" aria-modal="true" aria-label="Confirm tenancy termination">
          <div className="ts-modal-heading"><span className="ts-card-icon"><Icon name="lock_reset"/></span>
            <div><p className="ts-eyebrow">Final confirmation</p><h2>Terminate Lease & Vacate Unit?</h2></div>
            <button type="button" className="ts-icon-button" disabled={busy}
              onClick={()=>setCloseConfirmation(false)} aria-label="Close"><Icon name="close"/></button>
          </div>
          <p className="ts-muted-note">
            This authorized action sets the lease status to terminated, records its termination date and marks
            { ' ' }{lease.unitName} as vacant only if there is no conflicting live or reserved tenancy.
            Financial history, unpaid balances and any manual refund obligations remain recorded.
          </p>
          <div className="ts-soft-notice"><Icon name="shield"/>
            Inspection completed · Invoice {finalInvoice?.invoice_number ?? 'not available'} · Move-out date {dateLabel(confirmedDate)}
          </div>
          {error && <p role="alert" className="ts-form-error">{error}</p>}
          <div className="ts-modal-actions">
            <button className="ts-button ts-button--secondary" disabled={busy}
              onClick={()=>setCloseConfirmation(false)}>Cancel</button>
            <button className="ts-button ts-button--primary" disabled={busy}
              onClick={()=>void closeout()}>{busy?'Finalizing…':'Terminate Lease & Mark Unit Vacant'}</button>
          </div>
        </div>
      </div>}

      {showForm && inspection && !complete && <ResidentSheet title={editCharge?'Edit repair charge':'Add repair charge'} context={profile.tenant.full_name+' · '+lease.propertyName+' '+lease.unitName} busy={busy} onClose={()=>setShowForm(false)} footer={<><button type="button" disabled={busy} className="ra-button" onClick={()=>setShowForm(false)}>Cancel</button><button disabled={busy} className="ra-button ra-primary" form="mo-charge-form" type="submit">{busy?'Saving…':'Save charge'}</button></>}>
        <form id="mo-charge-form" className="mo-charge-form" noValidate onSubmit={e=>void saveCharge(e)}>
          {!editCharge&&<div className="ra-note"><Icon name="info"/><p>Tenancy handover charges are separate from landlord expenses.</p></div>}
          {chargeError&&<div className="ra-note ra-error" role="alert"><Icon name="error"/><div><strong>{chargeError}</strong>{amountInvalid&&<p>Enter a positive amount in KSh greater than 0.00 before saving.</p>}</div></div>}
          <label>Charge name<input disabled={busy} required maxLength={150} value={chargeTitle} onChange={e=>setChargeTitle(e.target.value)} placeholder="e.g. Repainting"/></label>
          <label>Amount (KSh)<span className="mo-currency-input"><span>KSh</span><input disabled={busy} inputMode="decimal" placeholder="0.00" value={chargeAmount} aria-invalid={amountInvalid} aria-describedby={amountInvalid?'mo-amount-error':undefined} onChange={e=>{setChargeAmount(e.target.value);setAmountInvalid(false);setChargeError('')}}/></span>{amountInvalid&&<small id="mo-amount-error" className="ra-invalid">Amount must be a positive number (e.g. 2,400.00).</small>}{!amountInvalid&&<small className="ra-muted">Must be a positive amount in KSh.</small>}</label>
          <label>Location & observed condition (optional)<textarea disabled={busy} rows={3} maxLength={1000} value={chargeDescription} onChange={e=>setChargeDescription(e.target.value)} placeholder="Location, damage, repair details…"/></label>
        </form>
      </ResidentSheet>}
      {removeCharge&&inspection&&!complete&&<ResidentSheet title={'Remove '+removeCharge.title+'?'} context={profile.tenant.full_name+' · '+lease.unitName} busy={busy} onClose={()=>setRemoveCharge(null)} footer={<><button className="ra-button" disabled={busy} onClick={()=>setRemoveCharge(null)}>Cancel</button><button className="ra-button ra-danger-solid" disabled={busy} onClick={async()=>{setBusy(true);setChargeError('');try{await removeMoveOutCharge(removeCharge.id);setRemoveCharge(null);setNotice('Charge removed.');refresh()}catch(e){setChargeError(e instanceof Error?e.message:'Could not remove charge.')}finally{setBusy(false)}}}>{busy?'Removing…':'Remove charge'}</button></>}>
        <RepairChargeRemovalSummary charges={charges} charge={removeCharge} tenantName={profile.tenant.full_name}/>{chargeError&&<p role="alert" className="ra-invalid">{chargeError}</p>}
      </ResidentSheet>}
      {completeConfirmation&&inspection&&!complete&&<ResidentSheet title="Complete inspection?" context={profile.tenant.full_name+' · '+lease.unitName} busy={busy} onClose={()=>setCompleteConfirmation(false)} footer={<><button className="ra-button" disabled={busy} onClick={()=>setCompleteConfirmation(false)}>Cancel</button><button className="ra-button ra-primary" disabled={busy} onClick={async()=>{setBusy(true);setChargeError('');try{await updateMoveOutInspection(inspection.id,{status:'completed'});setCompleteConfirmation(false);setNotice('Inspection marked completed.');refresh();onRefresh()}catch(e){setChargeError(e instanceof Error?e.message:'Could not complete inspection.')}finally{setBusy(false)}}}>{busy?'Completing…':'Complete inspection'}</button></>}>
        <div className="ra-panel"><strong>Proposed repair subtotal ({charges.length} items)</strong><span>{money(subtotal)}</span></div><div className="ra-note ra-warning"><Icon name="lock"/><p>Completing the inspection locks the charges. {charges.length===0?'This inspection will have zero repair deductions. ':''}No invoice or deposit settlement will be processed yet.</p></div>{chargeError&&<p role="alert" className="ra-invalid">{chargeError}</p>}
      </ResidentSheet>}
    </div>
  )
}
