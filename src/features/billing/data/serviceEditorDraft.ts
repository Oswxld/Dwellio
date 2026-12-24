import type { ManagedBillingMethod, ManagedBillingApplicability, ManagedBillingService, ManagedBillingUnit } from './billingServicesRepository'
export type ServiceFormState = {
  name:string
  billingMethod:ManagedBillingMethod
  applicability:ManagedBillingApplicability
  isActive:boolean
  rate:string
  effectiveFrom:string
}
export function missingUnits(units:ManagedBillingUnit[],service?:ManagedBillingService|null){
  const configured=new Set(service?.meteredUnitIds??[])
  return units.filter(unit=>!configured.has(unit.id))
}
export function initialOpenings(units:ManagedBillingUnit[],service?:ManagedBillingService|null){
  return Object.fromEntries(missingUnits(units,service).map(u=>[u.id,'0']))
}
function decimal(value:string,places:number,max:number){
  if(!new RegExp('^\\d+(?:\\.\\d{1,'+places+'})?$').test(value.trim()))return false
  const number=Number(value)
  return Number.isFinite(number)&&number>=0&&number<=max
}
export function validateService(form:ServiceFormState){
  if(!form.name.trim())return 'Enter a billing service name.'
  if(!decimal(form.rate,2,9999999999.99))return 'Enter a valid non-negative rate with up to 2 decimal places.'
  if(!/^\d{4}-\d{2}-\d{2}$/.test(form.effectiveFrom))return 'Choose a valid effective date.'
  const date=new Date(form.effectiveFrom+'T00:00:00Z')
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==form.effectiveFrom)return 'Choose a valid effective date.'
  return ''
}
export function validateOpenings(units:ManagedBillingUnit[],service:ManagedBillingService|null,values:Record<string,string>){
  const bad=missingUnits(units,service).find(u=>!decimal(values[u.id]??'',3,99999999999.999))
  return bad?'Enter a valid non-negative opening reading for '+bad.name+' (up to 3 decimal places).':''
}
export function openingPayload(form:ServiceFormState,units:ManagedBillingUnit[],service:ManagedBillingService|null,values:Record<string,string>){
  if(form.billingMethod==='fixed')return []
  const invalid=validateOpenings(units,service,values)
  if(invalid)throw Error(invalid)
  return missingUnits(units,service).map(u=>({unitId:u.id,value:Number(values[u.id])}))
}
