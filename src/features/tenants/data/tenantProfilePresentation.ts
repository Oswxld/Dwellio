import type { TenantLease, TenantProfile, TenantMoveOutRequest } from './tenantManagementRepository'
import type { StatementEntry } from '../../finance/statementRepository'
import { dateLabel, daysUntil, kenyaDate, leaseStatus, money, monthLabel } from '../components/tenantUi'

const currentStatuses = ['active', 'notice_given']
const upcomingStatuses = ['not_moved_in_yet', 'pending_confirmation', 'pending_acceptance']
const acceptedStatuses = ['active', 'notice_given', 'not_moved_in_yet', 'expired', 'terminated']
const endedStatuses = ['expired', 'terminated']

export function residentTenancies(profile: TenantProfile) {
  const leases = [...profile.leases].sort((a,b) => b.start_date.localeCompare(a.start_date) || a.id.localeCompare(b.id))
  const current = leases.find(l => currentStatuses.includes(l.status)) ?? leases.find(l => upcomingStatuses.includes(l.status)) ?? null
  const history = leases.filter(l => acceptedStatuses.includes(l.status))
  const lastEnded = history.find(l => endedStatuses.includes(l.status)) ?? null
  return { current, history, lastEnded }
}

export function tenancyProgress(lease: TenantLease, today = kenyaDate()) {
  const total = daysUntil(lease.end_date, lease.start_date) + 1
  const elapsed = daysUntil(today, lease.start_date) + 1
  if (!Number.isFinite(total) || total < 1 || !Number.isFinite(elapsed)) return null
  const counted = Math.min(total, Math.max(0, elapsed))
  const remaining = Math.max(0, daysUntil(lease.end_date, today))
  return { total, elapsed: counted, remaining, percent: Math.round(counted / total * 100), before: elapsed < 1, ended: daysUntil(lease.end_date, today) < 0, today }
}

export function noticeForLease(profile: TenantProfile, lease: TenantLease | null) {
  if (!lease) return null
  const requests = profile.requests.filter(r => r.lease_id === lease.id).sort((a,b) => b.submitted_at.localeCompare(a.submitted_at))
  return requests.find(r => r.status === 'pending') ?? requests.find(r => r.status === 'accepted') ?? null
}

export function maskIdentification(value: string | null | undefined) {
  const v = value?.trim() ?? ''
  if (!v) return null
  return v.length <= 2 ? '••' : '••••' + v.slice(-2)
}

export function identificationLabel(type: string) {
  return type === 'national_id' ? 'National ID' : type === 'passport' ? 'Passport' : 'Identification'
}

export function frequencyLabel(value: string) {
  const text = value.replaceAll('_', ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function eventDateLabel(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dateLabel(value)
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('en-KE', {day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Nairobi'}).format(parsed) : '—'
}

type Activity = { id: string; date: string; title: string; detail: string; icon: string; tone: string }
export function residentActivity(profile: TenantProfile, entries: StatementEntry[] = []): Activity[] {
  const notices: Activity[] = profile.requests.map((r: TenantMoveOutRequest) => ({
    id:'notice:'+r.id, date:r.submitted_at, title:'Move-out notice submitted',
    detail:eventDateLabel(r.submitted_at)+' · Planned '+dateLabel(r.proposed_move_out_date),
    icon:'move_item',tone:'warning',
  }))
  const invoices: Activity[] = profile.invoices.filter(i=>i.status!=='void'&&i.status!=='draft').map(i=>{
    const overdue=i.status==='overdue'
    const date=overdue&&i.due_date?i.due_date:i.billing_period_start
    return {id:'invoice:'+i.id,date,title:monthLabel(i.billing_period_start)+' invoice '+leaseStatus(i.status).toLowerCase(),
      detail:(overdue&&i.due_date?'Due '+dateLabel(i.due_date):monthLabel(i.billing_period_start))+' · '+money(overdue?i.outstanding_amount:i.total_payable),
      icon:'receipt_long',tone:overdue?'error':'neutral'}
  })
  const payments: Activity[] = entries.filter(e=>e.kind==='payment'||e.kind==='reversal').map(e=>({
    id:'ledger:'+e.id,date:e.occurred_at,title:e.kind==='reversal'?'Payment reversal':e.details.reversed?'Payment recorded · reversed':'Payment recorded',
    detail:eventDateLabel(e.occurred_at)+' · '+money(Math.abs(e.amount)),icon:e.kind==='reversal'?'undo':'payments',
    tone:e.kind==='reversal'||e.details.reversed?'warning':'good',
  }))
  return [...notices,...invoices,...payments].filter(e=>Number.isFinite(Date.parse(e.date))).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)||a.id.localeCompare(b.id)).slice(0,3)
}
