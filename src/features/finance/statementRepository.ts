import { paymentSettings } from '../../lib/paymentSettings'
import { tenantRequest } from '../../lib/tenantSession'

export type StatementKind = 'invoice' | 'payment' | 'credit' | 'debit' | 'deposit' | 'reversal'
type Allocation = {
  id:string; invoice_id:string; invoice_number:string; property_name:string; unit_name:string;
  amount:number; allocated_at:string; status:string
}
export type StatementEntry = {
  id:string; kind:StatementKind; occurred_at:string; amount:number; reference:string|null
  invoice_id:string|null; property_name:string|null; unit_name:string|null
  details: {
    status?:string; billing_period_start?:string; due_date?:string|null; carried_forward?:number
    debits?:number; credits?:number; deposits?:number; net_allocated?:number; outstanding?:number
    method?:string; reversed?:boolean; reversed_at?:string|null; net_amount?:number
    allocated_gross?:number; allocation_count?:number; unapplied?:number; allocations?:Allocation[]
    original_payment_id?:string; original_receipt?:string|null
  }
}
const summaryFields = ['invoice_count','assessed','credits','deposits','expected','allocated_net','outstanding','arrears',
  'undated_outstanding','balance_mismatch_count','cash_received','cash_reversed','cash_net','unapplied_cash'] as const
export type StatementSummary = Record<(typeof summaryFields)[number],number>
export type AccountStatement = {
  tenant_id:string; organization_id:string; tenant_name:string; as_of:string; currency:'KES'
  period_start:string|null; limit:number; offset:number; activity_count:number; summary:StatementSummary; entries:StatementEntry[]
}
export type StatementScope =
  | {mode:'tenant';organizationId:string;tenantId:string}
  | {mode:'landlord';organizationId:string;tenantId:string}
const isNumber=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
const text=(x:unknown):x is string=>typeof x==='string'
const nullable=(x:unknown)=>x===null||text(x)
const validDate=(x:unknown)=>text(x)&&Number.isFinite(Date.parse(x))
const kinds:StatementKind[]=['invoice','payment','credit','debit','deposit','reversal']
function validEntry(e:StatementEntry):boolean{
 if(!e||!text(e.id)||!kinds.includes(e.kind)||!validDate(e.occurred_at)||!isNumber(e.amount)||!nullable(e.reference)
  ||!nullable(e.invoice_id)||!nullable(e.property_name)||!nullable(e.unit_name)||!e.details||typeof e.details!=='object')return false
 const d=e.details
 if(e.kind==='invoice')return [d.carried_forward,d.debits,d.credits,d.deposits,d.net_allocated,d.outstanding].every(isNumber)&&text(d.status)&&validDate(d.billing_period_start)
 if(e.kind==='payment')return typeof d.reversed==='boolean'&&[d.net_amount,d.allocated_gross,d.allocation_count,d.unapplied].every(isNumber)&&text(d.method)
  &&Array.isArray(d.allocations)&&d.allocations.every(a=>a&&text(a.id)&&text(a.invoice_id)&&text(a.invoice_number)&&text(a.property_name)&&text(a.unit_name)&&isNumber(a.amount)&&validDate(a.allocated_at)&&text(a.status))
 if(e.kind==='reversal')return text(d.original_payment_id)&&nullable(d.original_receipt)
 return true
}
export async function fetchAccountStatement(scope:StatementScope,month:string|null,offset:number,limit=25):Promise<AccountStatement>{
 if(!Number.isInteger(limit)||limit<1||limit>50)throw new Error('Invalid statement page size.')
 const period=month?month+'-01':null
 const args={month:period,limit,offset}
 const result=scope.mode==='tenant'
  ?await tenantRequest<{statement:AccountStatement}>('statement',args)
  :await paymentSettings<{statement:AccountStatement}>('landlord_tenant_statement',{...args,organization_id:scope.organizationId,tenant_id:scope.tenantId})
 const s=result?.statement
 if(!s||s.tenant_id!==scope.tenantId||s.organization_id!==scope.organizationId||s.period_start!==period||s.limit!==limit||s.offset!==offset
 ||s.currency!=='KES'||!validDate(s.as_of)||!text(s.tenant_name)||!isNumber(s.activity_count)||s.activity_count<0
 ||!s.summary||!summaryFields.every(k=>isNumber(s.summary[k]))||!Array.isArray(s.entries)||s.entries.length>limit||!s.entries.every(validEntry))
  throw new Error('The statement returned incomplete or inconsistent data.')
 return s
}
