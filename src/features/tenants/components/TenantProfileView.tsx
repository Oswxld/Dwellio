import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import TenantContactSheet from './TenantContactSheet'
import MoveOutSuite from './MoveOutSuite'
import { residentTenancies } from '../data/tenantProfilePresentation'
import { ResidentHeader, ResidentOverview, ResidentLeaseDetails, ResidentHistory, residentTabs, type ResidentTab as Tab } from './ResidentProfileSections'
import AccountStatementPanel from '../../finance/AccountStatementPanel'
import type {AccountStatement} from '../../finance/statementRepository'
import {InvoiceHistory} from './ResidentInvoiceHistory'
import {
  decideMoveOutRequest,
  type TenantProfile, type TenantMoveOutRequest, type TenantRecord,
} from '../data/tenantManagementRepository'
import {
  Icon, SectionHeading, Status,
  dateLabel,
} from './tenantUi'

type Props = {
  organizationId: string
  organizationName?:string
  profile: TenantProfile
  onRefresh: () => void
  onContactSaved?: (contact:Pick<TenantRecord,'full_name'|'email'|'phone'>) => void
}

export default function TenantProfileView({ organizationId, organizationName, profile, onRefresh, onContactSaved }: Props) {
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
  const [statement,setStatement]=useState<AccountStatement|null>(null)
  const liveSummary=tab==='invoices'&&statement?.tenant_id===profile.tenant.id&&statement.organization_id===organizationId?statement.summary:null
  const displayProfile=liveSummary&&profile.balance!==null&&!profile.balanceIssue?{...profile,balance:liveSummary.outstanding}:profile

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
      {tab!=='moveout'&&<ResidentHeader profile={displayProfile} lease={lease} former={!lease&&!!lastEnded} tab={tab} onEdit={startEdit} onTab={setTab} onRefresh={onRefresh}/>}
      {success && <div role="status" className="ts-toast-inline"><Icon name="check_circle"/>{success}<button type="button" className="ts-icon-button" aria-label="Dismiss notification" onClick={()=>setSuccess('')}><Icon name="close"/></button></div>}
      {tab === 'overview' && <ResidentOverview profile={profile} organizationId={organizationId} lease={lease} onEdit={startEdit} onReview={()=>setTab('requests')}/>}

      {tab === 'invoices' && (
        <div className="rb-stack">
          {profile.invoices.length>0&&<InvoiceHistory profile={profile} statementOutstanding={liveSummary?.outstanding}/>}
          <AccountStatementPanel scope={{mode:'landlord',organizationId,tenantId:profile.tenant.id}} onSummary={setStatement} onRefresh={onRefresh}/>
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

      {tab === 'moveout' && (inspectionLease ? <MoveOutSuite key={inspectionLease.id} organizationId={organizationId} organizationName={organizationName} profile={profile} lease={inspectionLease} onRefresh={onRefresh}/> :
        <section className="mo-card mo-empty"><Link className="mo-link" to="/tenants"><Icon name="arrow_back"/> Back to tenants</Link><span className="mo-empty-icon"><Icon name="person_off"/></span><h2>Inspection setup cannot start</h2><p>There is no active or eligible tenancy linked to this handover request. Inspections require a tenancy record so charges and settlement stay tied to the correct resident and unit.</p><div className="mo-missing-reasons"><strong>Why this happens</strong><ul><li>The resident may have no assigned unit.</li><li>The previous tenancy may already have ended.</li></ul></div><div className="mo-missing-actions"><Link className="ra-button ra-primary" to="/tenants"><Icon name="group"/> Select a tenant</Link><Link className="ra-button" to="/properties">View properties</Link></div></section>)}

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


