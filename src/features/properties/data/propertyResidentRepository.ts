import { supabase } from '../../../lib/supabase'
import type { PropertyUnit } from './propertyStructureRepository'

type ResidentLease = {
  id:string; unit_id:string; tenant_id:string; rent_amount:number|string;
  billing_frequency:string; status:string; start_date:string
}
export type PropertyResident = {
  leaseId:string; tenantId:string; fullName:string; rent:number|null;
  billingFrequency:string; startDate:string; status:string
}
export type PropertyResidentIndex=Record<string,PropertyResident|null>

const occupying=['active','notice_given']
const reserved=['not_moved_in_yet','pending_acceptance','pending_confirmation']
function batches<T>(items:T[]){const out:T[][]=[];for(let i=0;i<items.length;i+=80)out.push(items.slice(i,i+80));return out}

/** Only current/reserved leases for the already verified property units, in this organization. */
export async function fetchPropertyResidents(organizationId:string,units:PropertyUnit[]):Promise<PropertyResidentIndex>{
  const relevant=units.filter(u=>u.status==='occupied'||u.status==='reserved')
  if(!relevant.length)return {}
  const leases:ResidentLease[]=[]
  for(const batch of batches(relevant.map(u=>u.id))){
    const {data,error}=await supabase.from('leases').select('id, unit_id, tenant_id, rent_amount, billing_frequency, status, start_date')
      .eq('organization_id',organizationId).in('unit_id',batch).in('status',[...occupying,...reserved]).is('deleted_at',null)
    if(error)throw error
    leases.push(...(data??[]) as ResidentLease[])
  }
  const tenantNames=new Map<string,string>()
  for(const batch of batches([...new Set(leases.map(l=>l.tenant_id))])){
    const {data,error}=await supabase.from('tenants').select('id, full_name').eq('organization_id',organizationId).in('id',batch).is('deleted_at',null)
    if(error)throw error
    for(const t of data??[])tenantNames.set(t.id,t.full_name)
  }
  const result:PropertyResidentIndex={}
  for(const unit of relevant){
    const candidates=leases.filter(l=>l.unit_id===unit.id&&(unit.status==='occupied'?occupying:reserved).includes(l.status))
    // Ambiguous or missing associations are deliberately not guessed.
    if(candidates.length!==1){result[unit.id]=null;continue}
    const lease=candidates[0],fullName=tenantNames.get(lease.tenant_id)
    if(!fullName){result[unit.id]=null;continue}
    const rent=Number(lease.rent_amount)
    result[unit.id]={leaseId:lease.id,tenantId:lease.tenant_id,fullName,rent:Number.isFinite(rent)&&rent>=0?rent:null,billingFrequency:lease.billing_frequency,startDate:lease.start_date,status:lease.status}
  }
  return result
}
export function currentBillingMonth(){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit'}).formatToParts(new Date())
  const y=Number(parts.find(p=>p.type==='year')?.value),m=Number(parts.find(p=>p.type==='month')?.value)
  const start=new Date(Date.UTC(y,m-1,1)),next=new Date(Date.UTC(y,m,1))
  return {start:start.toISOString().slice(0,10),next:next.toISOString().slice(0,10),label:start.toLocaleDateString('en-KE',{month:'long',year:'numeric',timeZone:'UTC'})}
}
export async function fetchResidentMonthStatus(resident:PropertyResident,unitId:string){
  const period=currentBillingMonth()
  const {data,error}=await supabase.from('invoices').select('id,status')
    .eq('lease_id',resident.leaseId).eq('tenant_id',resident.tenantId).eq('unit_id',unitId)
    .eq('invoice_type','regular').neq('status','void').gte('billing_period_start',period.start).lt('billing_period_start',period.next).limit(2)
  if(error)throw error
  const rows=data??[]
  if(rows.length>1)return 'Multiple invoices · view ledger'
  if(!rows.length)return 'No regular invoice found'
  const labels:Record<string,string>={paid:'Paid',partially_paid:'Partially paid',issued:'Issued',overdue:'Overdue'}
  return labels[rows[0].status]??'Status unavailable'
}
