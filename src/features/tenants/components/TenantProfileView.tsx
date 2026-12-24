import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import TenantContactSheet from './TenantContactSheet'
import MoveOutSuite from './MoveOutSuite'
import { residentTenancies } from '../data/tenantProfilePresentation'
import { ResidentHeader, ResidentOverview, ResidentLeaseDetails, ResidentHistory, NoCurrentTenancy, residentTabs, type ResidentTab as Tab } from './ResidentProfileSections'
import AccountStatementPanel from '../../finance/AccountStatementPanel'
import {
  decideMoveOutRequest,
  type TenantProfile, type TenantMoveOutRequest, type TenantInvoice, type TenantRecord,
} from '../data/tenantManagementRepository'
import {
  Icon, Detail, SectionHeading, Status,
  dateLabel, money, monthLabel,
} from './tenantUi'

type Props = {
  organizationId: string
  profile: TenantProfile
  onRefresh: () => void
  onContactSaved?: (contact:Pick<TenantRecord,'full_name'|'email'|'phone'>) => void
}

function InvoiceRow({ invoice }: { invoice: TenantInvoice }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <article className="ts-invoice">
      <button type="button" className="ts-invoice-trigger" aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}>
        <div className="ts-invoice-ident">
          <span className="ts-invoice-icon"><Icon name="receipt_long"/></span>
          <div><strong>{invoice.invoice_number}</strong>
            <p>{monthLabel(invoice.billing_period_start)} · Due {dateLabel(invoice.due_date)}</p>
          </div>
        </div>
        <div className="ts-invoice-amount"><strong>{money(invoice.outstanding_amount,true)}</strong><small>Recorded outstanding</small></div>
        <Status status={invoice.status}/>
        <Icon name={expanded ? 'expand_less' : 'expand_more'}/>
      </button>
      {expanded && (
        <div className="ts-invoice-body">
          <div className="ts-detail-grid ts-detail-grid--four">
            <Detail label="New charges" value={money(invoice.current_charges)}/>
            <Detail label="Balance brought forward" value={money(invoice.previous_balance)}/>
            <Detail label="Total invoiced" value={money(invoice.total_payable)}/>
            <Detail label="Paid amount" value={money(invoice.paid_amount)}/>
          </div>
          <div className="ts-source-panel">
            <div className="ts-source-heading"><Icon name="account_tree"/><strong>Carried-forward balance origins</strong></div>
            {invoice.carriedFrom.length > 0 ? (
              invoice.carriedFrom.map((source,index) => (
                <div key={index} className="ts-source-line">
                  <span><Icon name="subdirectory_arrow_right"/> {source.invoice_number}</span>
                  <strong>{money(source.amount)}</strong>
                </div>
              ))
            ) : (
              <p>{invoice.previous_balance > 0
                ? 'Source invoice links are not available for this carried balance.'
                : 'No balance carried forward for this invoice.'}</p>
            )}
            <p className="ts-muted-note">Carried balances originated on older invoices; they are not new charges for the current month.</p>
          </div>
        </div>
      )}
    </article>
  )
}

export default function TenantProfileView({ organizationId, profile, onRefresh, onContactSaved }: Props) {
  const [searchParams,setSearchParams] = useSearchParams()
  const fromUrl = searchParams.get('view')
  const tab:Tab = residentTabs.some(t => t.id === fromUrl) ? fromUrl as Tab : 'overview'
  const {current:lease,lastEnded} = residentTenancies(profile)
  const inspectionLease = lease ?? lastEnded
  const requests = profile.requests
  const pending = requests.filter(r => r.status === 'pending')
  const [editOpen, setEditOpen] = useState(false)
  const [reviewRequest, setReviewRequest] = useState<TenantMoveOutRequest | null>(null)
  const [reviewDecision, setReviewDecision] = useState<'accepted'|'declined'>('accepted')
  const [reviewReason, setReviewReason] = useState('')
  const [reviewing,setReviewing] = useState(false)
  const [modalError,setModalError] = useState('')
  const [success,setSuccess] = useState('')

  function setTab(next:Tab) { setSearchParams({view:next}) }
  function startEdit() { setSuccess('');setEditOpen(true) }
  function startReview(request:TenantMoveOutRequest,decision:'accepted'|'declined') {
    setReviewRequest(request)
    setReviewDecision(decision)
    setReviewReason('')
    setModalError('')
  }
  async function submitReview(event: React.FormEvent) {
    event.preventDefault()
    if(!reviewRequest || reviewing) return
    if (reviewDecision === 'declined' && !reviewReason.trim()) {
      setModalError('A reason is required when declining a move-out request.')
      return
    }
    setReviewing(true)
    setModalError('')
    try {
      await decideMoveOutRequest(reviewRequest.id,reviewDecision,reviewReason.trim() || null)
      setReviewRequest(null)
      setSuccess(reviewDecision === 'accepted'
        ? 'Notice accepted. The move-out inspection and final settlement are still pending.'
        : 'Request declined. The tenant will be notified.')
      onRefresh()
    } catch(error) {
      setModalError(error instanceof Error ? error.message : 'Could not review this request.')
    } finally { setReviewing(false) }
  }

  return (
    <div className="rp-page">
      <ResidentHeader profile={profile} lease={lease} former={!lease&&!!lastEnded} tab={tab} onEdit={startEdit} onTab={setTab}/>
      {success && <div role="status" className="ts-toast-inline"><Icon name="check_circle"/>{success}<button type="button" className="ts-icon-button" aria-label="Dismiss notification" onClick={()=>setSuccess('')}><Icon name="close"/></button></div>}
      {tab === 'overview' && <ResidentOverview profile={profile} organizationId={organizationId} lease={lease} onEdit={startEdit} onReview={()=>setTab('requests')}/>}

      {tab === 'invoices' && (
        <div className="ts-stack-lg">
          <AccountStatementPanel scope={{mode:'landlord',organizationId,tenantId:profile.tenant.id}}/>
          <section className="ts-surface ts-info-card">
            <SectionHeading eyebrow="Invoice register" title="Historical invoices & carried balances"
              aside={<span className="ts-counter">{profile.invoices.length} invoices</span>}/>
            {profile.invoices.length ? <div className="ts-invoice-list">
              {profile.invoices.map(i => <InvoiceRow key={i.id} invoice={i}/>)}
            </div> : <div className="ts-empty-state ts-empty-state--compact">
              <Icon name="receipt_long"/><h3>No invoices yet</h3><p>Finalized invoices will appear here when billing is completed.</p>
            </div>}
          </section>
        </div>
      )}

      {tab === 'lease' && <ResidentLeaseDetails lease={lease} profile={profile} onHistory={()=>setTab('history')}/>}

      {tab === 'requests' && (
        <section className="ts-surface ts-info-card">
          <SectionHeading eyebrow="Notice & departures" title="Move-out requests"
            aside={<span className="ts-counter">{pending.length} pending</span>}/>
          <p className="ts-muted-note">Accepting a request records notice on the lease. Inspection, deposits and final settlement remain separate later steps.</p>
          {requests.length ? <div className="ts-request-list">
            {requests.map(r => (
              <article className="ts-request-card" key={r.id}>
                <div className="ts-request-top">
                  <span className="ts-attention-icon ts-attention-icon--mint"><Icon name="outbox"/></span>
                  <div><p className="ts-eyebrow">Requested departure</p><h3>{dateLabel(r.proposed_move_out_date)}</h3>
                    <p className="ts-muted-note">Submitted {dateLabel(r.submitted_at)}</p></div>
                  <Status status={r.status}/>
                </div>
                <div className="ts-request-reason">
                  <span>Tenant's reason</span><p>{r.reason || 'No reason given.'}</p>
                </div>
                {r.decision_reason && <p className="ts-muted-note">Decision note: {r.decision_reason}</p>}
                {r.status === 'pending' && (
                  <div className="ts-request-actions">
                    <button type="button" className="ts-button ts-button--primary" onClick={() => startReview(r,'accepted')}>
                      <Icon name="check_circle"/> Accept request
                    </button>
                    <button type="button" className="ts-button ts-button--danger" onClick={() => startReview(r,'declined')}>
                      <Icon name="cancel"/> Decline
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div> : <div className="ts-empty-state ts-empty-state--compact"><Icon name="move_up"/><h3>No move-out requests</h3><p>Tenant-submitted notices will appear here for review.</p></div>}
          <div className="ts-hint-card"><Icon name="assignment_turned_in"/><div><strong>Inspection & settlement</strong><p>Review the inspection and final settlement separately after an accepted notice.</p><button type="button" className="ts-link-action" onClick={()=>setTab('moveout')}>Open inspection & settlement <Icon name="arrow_forward"/></button></div></div>
        </section>
      )}

      {tab === 'moveout' && (inspectionLease ? <MoveOutSuite key={inspectionLease.id} organizationId={organizationId} profile={profile} lease={inspectionLease} onRefresh={onRefresh}/> :
        <NoCurrentTenancy profile={profile} onHistory={()=>setTab('history')}/>)}

      {tab === 'history' && <ResidentHistory profile={profile}/>}

      {editOpen && <TenantContactSheet organizationId={organizationId} tenant={profile.tenant}
        context={profile.tenant.full_name+(lease?' · Unit '+lease.unitName:'')}
        onClose={()=>setEditOpen(false)} onSaved={contact=>{
          setEditOpen(false);setSuccess('Tenant contact details updated.')
          if(onContactSaved)onContactSaved(contact);else onRefresh()
        }}/>}

      {reviewRequest && (
        <div className="ts-modal-shade">
          <form onSubmit={e => void submitReview(e)} className="ts-modal" role="dialog" aria-modal="true" aria-label="Review move-out request">
            <div className="ts-modal-heading"><span className="ts-card-icon"><Icon name={reviewDecision==='accepted'?'verified':'cancel'}/></span><div>
              <p className="ts-eyebrow">Landlord authorization</p><h2>{reviewDecision==='accepted'?'Accept move-out notice?':'Decline move-out notice?'}</h2></div>
              <button type="button" disabled={reviewing} className="ts-icon-button" onClick={()=>setReviewRequest(null)} aria-label="Close"><Icon name="close"/></button>
            </div>
            <p className="ts-muted-note">Proposed departure: <strong>{dateLabel(reviewRequest.proposed_move_out_date)}</strong>.</p>
            <div className="ts-soft-notice"><Icon name="info"/>
              <span>{reviewDecision==='accepted'
                ? 'Acceptance updates the lease to Notice given. It does not issue a final invoice, deduct any deposit or mark the unit vacant.'
                : 'Declining preserves the lease status and notifies the tenant with your reason.'}</span>
            </div>
            <div className="ts-form-stack"><label>{reviewDecision==='declined'?'Reason for declining (required)':'Decision note (optional)'}
              <textarea rows={3} required={reviewDecision==='declined'} maxLength={1000} value={reviewReason} onChange={e=>setReviewReason(e.target.value)}/>
            </label></div>
            {modalError && <p role="alert" className="ts-form-error">{modalError}</p>}
            <div className="ts-modal-actions">
              <button type="button" className="ts-button ts-button--secondary" onClick={()=>setReviewRequest(null)} disabled={reviewing}>Cancel</button>
              <button type="submit" className={`ts-button ${reviewDecision==='declined'?'ts-button--danger':'ts-button--primary'}`} disabled={reviewing}>
                {reviewing?'Saving…':reviewDecision==='declined'?'Confirm decline':'Confirm acceptance'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}


