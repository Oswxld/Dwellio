import type { TenantOnboardingInput, UnitOption } from '../../../lib/tenantLeases'
import type { PropertyStructure } from '../../properties/data/propertyStructureRepository'
import type { OnboardingErrors } from './tenantOnboardingValidation'

export function validateLeaseTerms(lease: TenantOnboardingInput['lease'], today: string): OnboardingErrors {
  const errors: OnboardingErrors = {}
  const validDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const date = new Date(value+'T00:00:00Z')
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value
  }
  if (!validDate(lease.start_date)) errors.start_date = 'Choose a valid lease start date.'
  if (!validDate(lease.end_date)) errors.end_date = 'Choose a valid lease end date.'
  else if (!errors.start_date && lease.end_date <= lease.start_date) errors.end_date = 'End date must be after start date.'
  else if (lease.end_date <= today) errors.end_date = 'End date must be after today.'
  const isMoney = (value: number) => Number.isFinite(value) && value <= 9999999999.99 && Math.abs(value - Math.round(value*100)/100) < 1e-9
  if (!isMoney(lease.rent_amount) || lease.rent_amount <= 0) errors.rent_amount = 'Enter a positive rent amount (up to 2 decimal places).'
  if (!isMoney(lease.deposit_amount) || lease.deposit_amount < 0) errors.deposit_amount = 'Deposit must be zero or positive (up to 2 decimal places).'
  if (!Number.isInteger(lease.due_day) || lease.due_day < 1 || lease.due_day > 31) errors.due_day = 'Enter a day between 1 and 31.'
  if (!Number.isInteger(lease.grace_period_days) || lease.grace_period_days < 0 || lease.grace_period_days > 90) errors.grace_period_days = 'Grace period must be between 0 and 90 days.'
  if (!['monthly','quarterly','yearly'].includes(lease.billing_frequency)) errors.billing_frequency = 'Select a billing frequency.'
  if (lease.notes.length > 2000) errors.notes = 'Lease notes must not exceed 2,000 characters.'
  return errors
}

export function selectLeaseUnit(lease: TenantOnboardingInput['lease'], unit: UnitOption, preserveTerms: boolean) {
  if(unit.status !== 'vacant') return lease
  return {...lease,unit_id:unit.id,rent_amount:preserveTerms ? lease.rent_amount : Number(unit.default_rent_amount ?? 0)}
}
export type VacantAlternative = {buildingId:string;buildingName:string;floorId:string;floorName:string;count:number}
export function availableAlternative(structure: PropertyStructure, currentFloorId: string, blockedUnitId?: string): VacantAlternative|null {
  const buildings = new Map(structure.buildings.map(b=>[b.id,b]))
  const counts = new Map<string,number>()
  for(const unit of structure.units) if(unit.status==='vacant' && unit.id!==blockedUnitId) counts.set(unit.floor_id,(counts.get(unit.floor_id)??0)+1)
  const choices=structure.floors.flatMap(f=>{
    const building=buildings.get(f.building_id), count=counts.get(f.id)??0
    return f.id!==currentFloorId && building && count>0 ? [{buildingId:building.id,buildingName:building.name,floorId:f.id,floorName:f.name,count}] : []
  }).sort((a,b)=>b.count-a.count)
  return choices[0]??null
}
export function maskedResidentPhone(phone:string) {
  const digits=phone.replace(/\D/g,'')
  return /^254[17]\d{8}$/.test(digits) ? `+254 ${digits.slice(3,6)} ••• ${digits.slice(-3)}` : '•••'
}
export const UNIT_CONFLICT_MESSAGE = 'Record or payment unavailable. Refresh your balance or contact management if a payment is still being verified.'
export const DUPLICATE_MESSAGE = 'Username, email or unit reservation already exists'
export function unitStatusDisplay(status:string) {
  if(status==='vacant') return {label:'Vacant',icon:'door_open',tone:'good',description:''}
  if(status==='reserved') return {label:'Reserved · Awaiting acceptance',icon:'schedule',tone:'warning',description:'Held for an existing tenant proposal awaiting acceptance.'}
  if(status==='occupied') return {label:'Occupied',icon:'person',tone:'neutral',description:'Active tenancy in place.'}
  return {label:'Unavailable',icon:'build',tone:'error',description:status==='under_maintenance'?'Under maintenance — unavailable for lease.':'This unit is unavailable for lease.'}
}
