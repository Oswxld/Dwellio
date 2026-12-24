import { normalizeResidentPhone } from './tenantOnboardingValidation'

export type TenantContactInput = {full_name:string;email:string;phone:string}
export type TenantContactErrors = Partial<Record<keyof TenantContactInput,string>>
export function validateTenantContact(input:TenantContactInput):TenantContactErrors {
  const errors:TenantContactErrors={}
  const name=input.full_name.trim(), email=input.email.trim()
  if(name.length<2||name.length>150)errors.full_name='Enter a full name (2–150 characters).'
  if(email&&(email.length>320||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))errors.email='Enter a valid email address.'
  if(!normalizeResidentPhone(input.phone))errors.phone='Enter a valid Kenyan mobile number.'
  return errors
}
export function normalizeTenantContact(input:TenantContactInput) {
  const errors=validateTenantContact(input)
  if(Object.keys(errors).length)throw new Error(Object.values(errors)[0])
  return {full_name:input.full_name.trim(),email:input.email.trim().toLowerCase()||null,phone:normalizeResidentPhone(input.phone)!}
}
