// Run with Node 24+ (native TS stripping).
import assert from 'node:assert/strict'
import { normalizeResidentPhone, validateTenantIdentity, validateIdentification, validateEmergency } from '../../../src/features/tenants/data/tenantOnboardingValidation.ts'
const form={username:'amina.n',tenant:{full_name:'Amina Njeri',email:'',phone:'0712345218',identification_type:'national_id',identification_number:'12345678',date_of_birth:''},emergency_contact:{full_name:'Contact Name',relationship:'Brother',phone:'0112345678'},lease:{}}
assert.equal(normalizeResidentPhone('+254 712 345 218'),'+254712345218')
assert.equal(normalizeResidentPhone('0712345218'),'+254712345218')
assert.equal(normalizeResidentPhone('0112345678'),'+254112345678')
assert.equal(normalizeResidentPhone('0712'),null)
assert.equal(normalizeResidentPhone('+254 212345678'),null)
assert.deepEqual(validateTenantIdentity(form),{})
assert.deepEqual(Object.keys(validateTenantIdentity({...form,username:'!',tenant:{...form.tenant,phone:'0712',email:'a@@b.co'}})).sort(),['email','phone','username'])
assert.deepEqual(validateIdentification(form,'2026-12-24'),{})
assert.ok(validateIdentification({...form,tenant:{...form.tenant,date_of_birth:'2027-01-01'}},'2026-12-24').date_of_birth)
assert.deepEqual(validateEmergency(form),{})
assert.ok(validateEmergency({...form,emergency_contact:{...form.emergency_contact,relationship:'',phone:'+254 712 345 218'}}).relationship)
assert.ok(validateEmergency({...form,emergency_contact:{...form.emergency_contact,phone:'+254 712 345 218'}}).contact_phone)
console.log('PASS: 12 tenant-onboarding validation assertions')
