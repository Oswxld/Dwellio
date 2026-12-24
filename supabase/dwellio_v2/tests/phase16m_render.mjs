// Static render assertions, no network or browser needed.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-key'
const server=await createServer({server:{middlewareMode:true},appType:'custom'})
try {
 const {TenantCredentialHandoff,TenantSummary}=await server.ssrLoadModule('/src/pages/TenantOnboardingPage.tsx')
 const {UnitCards}=await server.ssrLoadModule('/src/features/tenants/components/TenantOnboardingUnitCards.tsx')
 const form={username:'fixture-name',tenant:{full_name:'Fixture Tenant',email:'',phone:'+254712345218',identification_type:'national_id',identification_number:'PRIVATE-ID',date_of_birth:'2000-01-01'},emergency_contact:{full_name:'Fixture Contact',relationship:'Brother',phone:'+254712345219'},lease:{unit_id:'a12',start_date:'2026-01-01',end_date:'2026-12-31',rent_amount:12000,deposit_amount:12000,due_day:5,grace_period_days:3,billing_frequency:'monthly',notes:''}}
 const receipt={organization_code:'fixture-org',username:'fixture-name',temporary_password:'TEST-PRIVATE-SECRET',tenant_id:'t',lease_id:'l',organization_id:'o',lease_status:'pending_confirmation',unit_status:'reserved'}
 const handoff=renderToStaticMarkup(React.createElement(TenantCredentialHandoff,{receipt,form,unitName:'A12',propertyName:'Fixture Plaza',orgName:'Fixture Org',onDone(){}}))
 assert.match(handoff,/Tenant created/)
 assert.match(handoff,/Reveal/)
 assert.match(handoff,/Copy login details/)
 assert.match(handoff,/•••• •••• ••••/)
 assert.doesNotMatch(handoff,/TEST-PRIVATE-SECRET|PRIVATE-ID|2000-01-01/)
 const summary=renderToStaticMarkup(React.createElement(TenantSummary,{form,org:{name:'Fixture Org',slug:'fixture-org'},step:6,errors:{},location:'Fixture Plaza · A12',conflict:{name:'A12',id:'a12',location:'Fixture Plaza'}}))
 assert.match(summary,/All fields preserved/)
 assert.doesNotMatch(summary,/PRIVATE-ID|TEST-PRIVATE-SECRET/)
 const item=(id,status)=>({id,name:id.toUpperCase(),floor_id:'floor',status,default_rent_amount:12000})
 const cards=renderToStaticMarkup(React.createElement(UnitCards,{propertyId:'prop',propertyName:'Fixture Plaza',buildingName:'A',floorId:'floor',floorName:'Second',items:[item('a12','vacant'),item('a13','reserved'),item('a14','occupied'),item('a15','under_maintenance')],selectedId:'a12',conflict:null,onSelect(){},onAlternative(){},onRefresh(){}}))
 assert.match(cards,/Vacant · Selected/)
 assert.match(cards,/1 vacant of 4/)
 assert.equal((cards.match(/disabled=""/g)||[]).length,3)
 const conflictCards=renderToStaticMarkup(React.createElement(UnitCards,{propertyId:'prop',propertyName:'Fixture Plaza',buildingName:'A',floorId:'floor',floorName:'Second',items:[item('a12','vacant'),item('a13','reserved')],selectedId:'a12',conflict:{id:'a12',name:'A12',location:'A',status:'reserved'},onSelect(){},onAlternative(){},onRefresh(){}}))
 assert.match(conflictCards,/No vacant units/)
 assert.match(conflictCards,/just reserved/)
 assert.doesNotMatch(conflictCards,/Vacant · Selected/)
 console.log('PASS: static render of vacancy cards, race conflict, preserved summary and concealed handoff')
} finally {await server.close()}
