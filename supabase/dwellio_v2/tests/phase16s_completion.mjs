import assert from 'node:assert/strict'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {writeFileSync} from 'node:fs'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-key'
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
 const {FinalDocumentView,SmsDeliveryView,CloseoutView,smsViewState,maskSmsPhone,validCloseoutDate}=await server.ssrLoadModule('/src/features/tenants/components/MoveOutCompletionViews.tsx')
 const {documentTotal,createMoveOutPdf,moveOutPrintHtml}=await server.ssrLoadModule('/src/features/tenants/components/moveOutDocuments.ts')
 const noop=()=>{}
 const render=(C,p)=>renderToStaticMarkup(React.createElement(C,p))
 const doc={invoiceNumber:'FMO-2026-12-004',final:true,organizationName:'SKL Homes',tenantName:'Brian Otieno',property:'Ridge Court',building:'Block B',unit:'B04',date:'2026-12-24',issuedAt:'2026-12-24T13:15:00Z',previousArrears:4000,inspectionTotal:3000,additionalTotal:0,deposit:12000,applied:7000,refundable:5000,payable:0}
 assert.equal(documentTotal(doc),7000)
 const docRender=d=>render(FinalDocumentView,{doc:d,busy:false,onPrint:noop,onDownload:noop,onNext:noop,onBack:noop})
 let html=docRender(doc)
 assert.match(html,/Verified &amp; Locked/);assert.match(html,/16:15 EAT/);assert.match(html,/KSh 5,000.00/);assert.match(html,/KSh 0.00/)
 html=docRender({...doc,final:false});assert.match(html,/DRAFT/);assert.match(html,/disabled=""[^>]*>Continue to SMS/)
 const printed=moveOutPrintHtml(doc)
 assert.match(printed,/size:A4/)
 assert.match(printed,/Official Verified Record/)
 assert.match(printed,/KSh 5,000.00/)
 assert.match(printed,/KSh 7,000.00/)
 const draftPrint=moveOutPrintHtml({...doc,final:false})
 assert.match(draftPrint,/class="watermark">DRAFT/)
 assert.doesNotMatch(draftPrint,/Official Verified Record|FMO-2026-12-004/)
 assert.match(moveOutPrintHtml({...doc,tenantName:'<script>bad</script>'}),/&lt;script&gt;bad/)
 const pdf=await createMoveOutPdf(doc).arrayBuffer()
 assert.match(Buffer.from(pdf).toString(),/%PDF-1.4/);assert.match(Buffer.from(pdf).toString(),/KSh 5,000.00/);assert.match(Buffer.from(await createMoveOutPdf({...doc,final:false}).arrayBuffer()).toString(),/\(DRAFT\)/)
 if(process.env.PDF_FIXTURE)writeFileSync(process.env.PDF_FIXTURE,Buffer.from(pdf))
 const preview={invoice_id:'i',organization_id:'o',message:'SKL Homes: Final statement is ready.',recipient_mask:'+254 7•• ••• 418',can_send:true}
 const row={invoice_id:'i',phone:'+254712345418',status:'failed',attempt_count:1,attempted_at:'2026-12-24T13:15:00Z'}
 const state=(p={})=>smsViewState({delivery:null,pending:false,uncertain:false,loading:false,preview,...p})
 assert.equal(state(),'ready');assert.equal(state({pending:true}),'sending');assert.equal(state({delivery:row}),'failed')
 assert.equal(state({delivery:row,uncertain:true}),'unknown');assert.equal(state({delivery:{...row,status:'sending'}}),'unknown')
 assert.equal(state({delivery:{...row,status:'accepted'}}),'accepted');assert.equal(state({preview:null}),'blocked')
 assert.equal(maskSmsPhone('0712345418'),'+254 7•• ••• 418')
 for(const state of ['ready','loading','sending','accepted','failed','unknown','blocked']){
   html=render(SmsDeliveryView,{state,preview,delivery:state==='ready'?null:row,reference:doc.invoiceNumber,tenantName:doc.tenantName,phone:row.phone,error:'',busy:false,onSend:noop,onRetry:noop,onCheck:noop,onContinue:noop})
   assert.doesNotMatch(html,/\+254712345418/)
   if(state==='sending')assert.doesNotMatch(html,/Continue to closeout|Retry SMS/)
   if(state==='unknown'){assert.match(html,/Check delivery receipt/);assert.doesNotMatch(html,/Retry SMS/)}
   if(state==='accepted')assert.match(html,/does not confirm handset delivery/)
 }
 assert.equal(validCloseoutDate('2026-12-24','2026-01-01','2026-12-25'),true)
 assert.equal(validCloseoutDate('2026-02-30','2026-01-01','2026-12-25'),false)
 assert.equal(validCloseoutDate('2026-12-26','2026-01-01','2026-12-25'),false)
 const close=(p={})=>render(CloseoutView,{doc,leaseStatus:'active',unit:'B04',startDate:'2026-01-01',date:'2026-12-24',keys:true,vacated:true,busy:false,complete:true,onDate:noop,onKeys:noop,onVacated:noop,onProcess:noop,onStatement:noop,onConfirm:noop,...p})
 assert.doesNotMatch(close(),/ra-danger-solid" disabled/)
 assert.match(close({doc:{...doc,final:false}}),/ra-danger-solid" disabled/)
 assert.match(close({date:'2026-02-30'}),/ra-danger-solid" disabled/)
 assert.match(close({vacated:false}),/ra-danger-solid" disabled/)
 assert.match(close({keys:false}),/ra-danger-solid" disabled/)
 console.log('Phase 16S UI: documents, draft guards, valid PDF, masked SMS states, no ambiguous resend, and physical handover checks passed.')
}finally{await server.close()}
