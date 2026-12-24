// Node 24+: pure unit/lease/conflict recovery validations.
import assert from 'node:assert/strict'
import { validateLeaseTerms, selectLeaseUnit, maskedResidentPhone, availableAlternative, unitStatusDisplay } from '../../../src/features/tenants/data/tenantOnboardingFinal.ts'

const lease={unit_id:'a12',start_date:'2026-01-01',end_date:'2026-12-31',rent_amount:12000,deposit_amount:12000,due_day:5,grace_period_days:3,billing_frequency:'monthly',notes:'Retained private lease terms'}
const today='2026-12-24'
assert.deepEqual(validateLeaseTerms(lease,today),{})
assert.deepEqual(Object.keys(validateLeaseTerms({...lease,end_date:'2025-12-15',rent_amount:0,deposit_amount:-500,due_day:32,grace_period_days:95},today)).sort(),['deposit_amount','due_day','end_date','grace_period_days','rent_amount'])
assert.ok(validateLeaseTerms({...lease,start_date:'2026-02-30'},today).start_date)
assert.ok(validateLeaseTerms({...lease,end_date:today},today).end_date)
assert.ok(validateLeaseTerms({...lease,rent_amount:NaN},today).rent_amount)
assert.ok(validateLeaseTerms({...lease,rent_amount:100.001},today).rent_amount)
assert.ok(validateLeaseTerms({...lease,rent_amount:10000000000},today).rent_amount)
assert.deepEqual(validateLeaseTerms({...lease,rent_amount:9999999999.99,deposit_amount:0},today),{})
const alternative={id:'a15',name:'A15',floor_id:'f2',status:'vacant',default_rent_amount:12500}
assert.deepEqual(selectLeaseUnit(lease,alternative,true),{...lease,unit_id:'a15'})
assert.deepEqual(selectLeaseUnit(lease,alternative,false),{...lease,unit_id:'a15',rent_amount:12500})
assert.equal(selectLeaseUnit(lease,{...alternative,status:'reserved'},false),lease)
assert.equal(maskedResidentPhone('+254712345218'),'+254 712 ••• 218')
assert.equal(maskedResidentPhone('bad'),'•••')
assert.equal(unitStatusDisplay('reserved').tone,'warning')
assert.equal(unitStatusDisplay('occupied').tone,'neutral')
assert.equal(unitStatusDisplay('under_maintenance').tone,'error')
const structure={buildings:[{id:'b1',name:'Block A'},{id:'b2',name:'Block B'}],floors:[{id:'f1',building_id:'b1',name:'Ground'},{id:'f2',building_id:'b2',name:'Second'}],units:[{id:'x',floor_id:'f1',status:'occupied'},alternative,{id:'a16',floor_id:'f2',status:'vacant'}]}
assert.deepEqual(availableAlternative(structure,'f1'),{buildingId:'b2',buildingName:'Block B',floorId:'f2',floorName:'Second',count:2})
assert.equal(availableAlternative(structure,'f1','a15').count,1)
assert.equal(availableAlternative(structure,'f2'),null)
console.log('PASS: 19 Stitch 12 validation and conflict recovery assertions')
