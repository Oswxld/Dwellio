import type { TenantOnboardingInput } from '../../../lib/tenantLeases'

export type OnboardingErrors = Record<string, string>
export function normalizeResidentPhone(value: string): string | null {
  const phone = value.trim().replace(/[\s()-]/g, '')
  if (/^0[17]\d{8}$/.test(phone)) return '+254' + phone.slice(1)
  if (/^\+?254[17]\d{8}$/.test(phone)) return '+' + phone.replace(/^\+/, '')
  return null
}
export function validateTenantIdentity(form: TenantOnboardingInput): OnboardingErrors {
  const errors: OnboardingErrors = {}
  const name = form.tenant.full_name.trim(), email = form.tenant.email.trim()
  if (name.length < 2 || name.length > 150) errors.full_name = 'Enter a full name (2–150 characters).'
  if (email && (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) errors.email = 'Enter a valid email address.'
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(form.username.trim().toLowerCase())) errors.username = 'Use 3–64 letters, numbers, dots, underscores or hyphens, starting with a letter or number.'
  if (!normalizeResidentPhone(form.tenant.phone)) errors.phone = 'Enter a valid Kenyan mobile number.'
  return errors
}
export function validateIdentification(form: TenantOnboardingInput, today: string): OnboardingErrors {
  const errors: OnboardingErrors = {}
  const id = form.tenant.identification_number.trim()
  if (id.length < 2 || id.length > 80) errors.identification_number = 'Enter a valid identification number (2–80 characters).'
  if (form.tenant.date_of_birth && (!/^\d{4}-\d{2}-\d{2}$/.test(form.tenant.date_of_birth) || form.tenant.date_of_birth > today)) errors.date_of_birth = 'Date of birth cannot be in the future.'
  return errors
}
export function validateEmergency(form: TenantOnboardingInput): OnboardingErrors {
  const errors: OnboardingErrors = {}
  const contact = form.emergency_contact, name = contact.full_name.trim()
  if (name.length < 2 || name.length > 150) errors.contact_name = 'Enter the contact’s full name.'
  if (!['Brother','Sister','Parent','Spouse','Other'].includes(contact.relationship)) errors.relationship = `Choose how this contact is related to ${form.tenant.full_name.trim() || 'the resident'}.`
  const phone = normalizeResidentPhone(contact.phone)
  if (!phone) errors.contact_phone = 'Enter a valid Kenyan mobile number.'
  else if (phone === normalizeResidentPhone(form.tenant.phone)) errors.contact_phone = 'Use a different phone number from the resident’s.'
  return errors
}
