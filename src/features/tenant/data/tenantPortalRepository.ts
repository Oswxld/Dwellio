import { tenantRequest } from '../../../lib/tenantSession'

export type TenantPortalSnapshot = {
  tenant: {
    id: string
    full_name: string
    email: string | null
    phone: string
    identification_type: string
    masked_identification_number: string | null
    date_of_birth: string | null
    status: string
  }
  organization: { id: string; name: string; slug: string }
  lease: {
    id: string
    status: string
    start_date: string
    end_date: string
    notice_date: string | null
    move_out_date: string | null
    rent_amount: number
    deposit_amount: number
    due_day: number
    billing_frequency: string
    grace_period_days: number
    property_name: string
    property_address: string | null
    property_city: string | null
    building_name: string
    floor_name: string
    floor_number: number
    unit_name: string
  } | null
  emergency_contact: {
    full_name: string
    relationship: string
    phone: string
  } | null
  outstanding_balance: number | null
}

export type TenantMoveOutRequest = {
  id: string
  lease_id: string
  proposed_move_out_date: string
  status: 'pending' | 'accepted' | 'declined'
  reason: string | null
  decision_reason: string | null
  submitted_at: string
  reviewed_at: string | null
}

export async function fetchTenantPortal(): Promise<TenantPortalSnapshot | null> {
  return (await tenantRequest<{ portal: TenantPortalSnapshot }>('portal')).portal
}

export async function fetchTenantMoveOutRequests(leaseId: string): Promise<TenantMoveOutRequest[]> {
  return (await tenantRequest<{ requests: TenantMoveOutRequest[] }>('move_out_requests', { lease_id: leaseId })).requests
}

export async function submitTenantMoveOutRequest(leaseId: string, proposedDate: string, reason: string): Promise<string> {
  const result = await tenantRequest<{ request: { request_id: string } }>('submit_move_out', {
    lease_id: leaseId, proposed_date: proposedDate, reason: reason.trim() || null,
  })
  return result.request.request_id
}

export async function respondTenantLease(leaseId: string, decision: 'accept' | 'decline') {
  return (await tenantRequest<{ lease: { lease_id: string; status: string } }>('respond_lease', {
    lease_id: leaseId, decision,
  })).lease
}
