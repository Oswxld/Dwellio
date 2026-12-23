import { supabase } from './supabase'
import { paymentSettings } from './paymentSettings'
import type { DashboardProperty, DashboardSummary } from '../types/dashboard'

export async function getDashboardSummary(organizationId: string): Promise<DashboardSummary> {
  const { data, error } = await supabase.rpc('get_landlord_dashboard_summary', {
    p_organization_id: organizationId,
  })


  if (error) throw error
  return data as DashboardSummary
}

/** Count pending notices only for leases belonging to the current workspace. */
export async function getDashboardMoveOutCount(organizationId: string): Promise<number> {
  const { count, error } = await supabase.from('move_out_requests')
    .select('id, leases!inner(organization_id, deleted_at)', { count: 'exact', head: true })
    .eq('leases.organization_id', organizationId)
    .is('leases.deleted_at', null)
    .eq('status', 'pending')
  if (error || count === null) throw error ?? new Error('Notice count unavailable')
  return count
}

export async function getDashboardProperties(organizationId: string): Promise<DashboardProperty[]> {
  const { data, error } = await supabase
    .from('properties')
    .select('id, name, address, city, county')
    .eq('organization_id', organizationId)
    .neq('status', 'deleted')
    .is('deleted_at', null)
    .order('name')

  if (error) throw error
  return (data ?? []) as DashboardProperty[]
}


export type PropertyFinancials = {
  property_id: string
  property_name: string
  archived: boolean
  invoice_count: number
  expected: number
  collected: number
  outstanding: number
  arrears: number
  total_outstanding: number
  balance_mismatch_count: number
  collection_rate: number | null
}

export type DashboardFinancials = {
  organization_id: string
  period_start: string
  as_of: string
  currency: 'KES'
  invoice_count: number
  assessed: number
  credits: number
  deposits: number
  expected: number
  outstanding: number
  collected: number
  collection_rate: number | null
  balance_mismatch_count: number
  total_outstanding: number
  arrears: number
  undated_outstanding: number
  cash_received: number
  cash_reversed: number
  cash_net: number
  receipt_count: number
  reversal_count: number
  properties: PropertyFinancials[]
}

const numericFields = ['invoice_count','expected','collected','outstanding','arrears','total_outstanding','balance_mismatch_count'] as const
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const validRate = (value: unknown) => value === null || (isNumber(value) && value >= 0 && value <= 100)

/** Current invoice-cohort balances and separate calendar cash flow. No legacy fallback. */
export async function getDashboardFinancials(organizationId: string, month: string): Promise<DashboardFinancials> {
  const periodStart = month + '-01'
  const {financials: result} = await paymentSettings<{financials: DashboardFinancials}>('financial_dashboard',{
    organization_id: organizationId, month: periodStart,
  })
  if (!result || result.organization_id !== organizationId || result.period_start !== periodStart ||
      result.currency !== 'KES' || !/^\d{4}-\d{2}-\d{2}$/.test(result.as_of) ||
      !numericFields.every(field => isNumber(result[field])) ||
      !(['assessed','credits','deposits','undated_outstanding','cash_received','cash_reversed','cash_net','receipt_count','reversal_count'] as const)
        .every(field => isNumber(result[field])) ||
      !validRate(result.collection_rate) || !Array.isArray(result.properties) ||
      !result.properties.every(p => p && typeof p.property_id === 'string' && typeof p.property_name === 'string' &&
        typeof p.archived === 'boolean' && numericFields.every(field => isNumber(p[field])) && validRate(p.collection_rate))) {
    throw new Error('The financial report returned incomplete or inconsistent data.')
  }
  return result
}
