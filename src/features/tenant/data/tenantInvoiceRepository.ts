import { tenantRequest } from '../../../lib/tenantSession'

export type TenantInvoice = {
  id: string
  invoice_number: string
  status: string
  issued_at: string | null
  created_at: string
  due_date: string | null
  period_start: string
  period_end: string
  invoice_type: string
  property_name: string
  unit_name: string
  tenant_name?: string
  current_charges: number
  previous_balance: number
  total_payable: number
  total_receivable: number
  total_paid: number
  total_deposit_applied: number
  total_credits: number
  total_debits: number
  outstanding_amount: number
}

export type TenantInvoiceChargeDetail = {
  id: string
  meter_id: string | null
  previous_reading: number | null
  current_reading: number | null
  consumption: number | null
  rate: number | null
}

export type TenantInvoiceCharge = {
  id: string
  charge_type: string
  description: string
  amount: number
  quantity?: number | null
  unit_rate?: number | null
  details: TenantInvoiceChargeDetail[]
}

export type TenantInvoiceBalanceSource = {
  source_invoice_id: string
  invoice_number: string
  period_start: string
  amount: number
}

export type TenantInvoicePayment = {
  payment_id: string
  amount_allocated: number
  reference: string | null
  paid_at: string | null
  method: string | null
  reversed?: boolean
  reversed_at?: string | null
  reversal_reference?: string | null
  net_amount?: number
}

export type TenantInvoiceDetail = {
  invoice: TenantInvoice & { tenant_name: string }
  charges: TenantInvoiceCharge[]
  balance_sources: TenantInvoiceBalanceSource[]
  payments: TenantInvoicePayment[]
}

export async function fetchMyTenantInvoices(): Promise<TenantInvoice[]> {
  // Paginate rather than silently omitting old invoices from history.
  const invoices: TenantInvoice[] = []
  const limit = 100
  for (let offset = 0; offset <= 10000; offset += limit) {
    const result = await tenantRequest<{ invoices: TenantInvoice[] }>('invoices', { limit, offset })
    if (!Array.isArray(result.invoices)) throw new Error('Invalid invoice response.')
    invoices.push(...result.invoices)
    if (result.invoices.length < limit) return invoices
  }
  throw new Error('Invoice history is too large to load in one view. Please contact management.')
}

export async function fetchMyTenantInvoiceDetail(id: string): Promise<TenantInvoiceDetail | null> {
  return (await tenantRequest<{ detail: TenantInvoiceDetail }>('invoice_detail', { invoice_id: id })).detail
}

