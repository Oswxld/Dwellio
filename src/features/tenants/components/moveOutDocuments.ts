import { inspectionTimestamp } from './MoveOutInspectionViews'
import { dateLabel, money } from './tenantUi'

export type MoveOutDocument = {
  invoiceNumber:string; final:boolean; organizationName:string; tenantName:string;
  property:string; building:string; unit:string; date:string; issuedAt:string|null;
  previousArrears:number|null; inspectionTotal:number; additionalTotal:number; deposit:number|null;
  applied:number|null; refundable:number|null; payable:number|null
}
export const documentTotal=(d:MoveOutDocument)=>d.previousArrears===null?null:(Math.round(d.previousArrears*100)+Math.round(d.inspectionTotal*100)+Math.round(d.additionalTotal*100))/100
export const documentProperty=(d:MoveOutDocument)=>[d.property,d.building,d.unit].filter(Boolean).join(' · ')
export const documentIssue=(d:MoveOutDocument)=>d.final?(inspectionTimestamp(d.issuedAt,true)??'Issue time unavailable'):dateLabel(d.date)
export const documentTitle=(d:MoveOutDocument)=>d.final?'Final Move-Out Statement':'Draft Move-Out Worksheet'
export const documentRows=(d:MoveOutDocument):{label:string;amount:number|null;sign:string}[]=>[
  {label:'Prior arrears',amount:d.previousArrears,sign:'+'},
  {label:'Inspection repairs & cleaning',amount:d.inspectionTotal,sign:'+'},
  ...(d.additionalTotal>0?[{label:'Other final charges',amount:d.additionalTotal,sign:'+'}]:[]),
  {label:d.final?'Total verified obligations':'Indicative obligations',amount:documentTotal(d),sign:'='},
  {label:'Security deposit applied',amount:d.applied,sign:'−'},
]
const footer=(d:MoveOutDocument)=>d.final?'Official record issued via Dwellio. Refund disbursement is handled manually outside Dwellio.':'DRAFT WORKSHEET — Figures are indicative only and subject to verification when the final move-out invoice is processed.'
function pdfSafe(text:string){
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[\u2010-\u2015\u2212]/g,'-').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/·/g,' / ').replace(/[^\x20-\x7e]/g,'?')
}
const pdfEscape=(text:string)=>pdfSafe(text).replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)')
const encode=(text:string)=>new TextEncoder().encode(text)
function wrap(text:string,limit:number){
  const lines:string[]=[];let line=''
  for(let word of pdfSafe(text).split(/\s+/)){
    if(line&&(line+' '+word).length>limit){lines.push(line);line=''}
    while(word.length>limit){lines.push(word.slice(0,limit));word=word.slice(limit)}
    line=(line+' '+word).trim()
  }
  if(line)lines.push(line)
  return lines.length?lines:['']
}
export function createMoveOutPdf(d:MoveOutDocument):Blob{
  const ops:string[]=[]
  const text=(value:string,x:number,y:number,size=11,bold=false,colour='0.07 0.18 0.16')=>ops.push(`BT /${bold?'F2':'F1'} ${size} Tf ${colour} rg 1 0 0 1 ${x} ${y} Tm (${pdfEscape(value)}) Tj ET`)
  const line=(y:number,heavy=false)=>ops.push(`0.38 0.47 0.43 RG ${heavy?1.6:0.6} w 38 ${y} m 557 ${y} l S`)
  const rect=(x:number,y:number,w:number,h:number,heavy=false)=>ops.push(`0.38 0.47 0.43 RG ${heavy?1.7:0.7} w ${x} ${y} ${w} ${h} re S`)
  if(!d.final)ops.push('BT /F2 92 Tf 0.91 0.92 0.89 rg 0.86 0.5 -0.5 0.86 140 315 Tm (DRAFT) Tj ET')
  let y=797
  for(const s of wrap(d.organizationName+' / Dwellio',65).slice(0,3)){text(s,38,y,12,true);y-=15}
  text(documentTitle(d),38,y-14,26,true);y-=39
  text('Statement reference: '+(d.final?d.invoiceNumber:'Unassigned (Draft)'),38,y,10,true);y-=17
  text((d.final?'Official verified record | Issued ':'DRAFT | Previewed ')+documentIssue(d),38,y,10);line(y-13,true);y-=38
  const columns=[{x:38,label:'Resident',value:d.tenantName},{x:215,label:'Property & Unit',value:documentProperty(d)},{x:410,label:d.final?'Deposit held':'Agreed deposit',value:money(d.deposit)}]
  const n=Math.max(...columns.map(c=>wrap(c.value,c.x===215?27:24).length))
  const maxRows=Math.min(n,6)
  columns.forEach(c=>{text(c.label,c.x,y,9);const ls=wrap(c.value,c.x===215?27:24);ls.slice(0,maxRows).forEach((v,i)=>text(i===maxRows-1&&ls.length>maxRows?v.slice(0,-3)+'...':v,c.x,y-19-13*i,10,true))})
  y-=32+13*maxRows;line(y);y-=27
  text(d.final?'Settlement Breakdown':'Indicative Settlement Breakdown',38,y,14,true);line(y-12);y-=34
  for(const r of documentRows(d)){
    text(r.sign+' '+r.label,38,y,11,r.sign==='=')
    const v=(r.sign==='+'||r.sign==='−'?r.sign+' ':'')+money(r.amount)
    text(v,Math.max(365,557-v.length*6.5),y,11,true)
    line(y-12);y-=35
  }
  y-=4;const boxY=y-67
  rect(38,boxY,251,76);rect(306,boxY,251,76,true)
  text(d.final?'Payable by resident':'Indicative payable',51,y-9,11,true)
  text(d.final?'Refundable to resident':'Indicative refundable',319,y-9,11,true)
  text(money(d.payable),51,y-38,22,true);text(money(d.refundable),319,y-38,22,true)
  y=boxY-22;line(y);wrap(footer(d),95).forEach((s,i)=>text(s,38,y-17-i*12,9))
  text('Page 1 of 1',480,35,9)
  const stream=ops.join('\n')+'\n'
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    `<< /Length ${encode(stream).length} >>\nstream\n${stream}endstream`,
  ]
  let pdf='%PDF-1.4\n';const offsets=[0];objects.forEach((o,i)=>{offsets.push(encode(pdf).length);pdf+=`${i+1} 0 obj\n${o}\nendobj\n`})
  const xref=encode(pdf).length
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new Blob([encode(pdf)],{type:'application/pdf'})
}
export function downloadMoveOutDraftPdf(doc:MoveOutDocument){
  const url=URL.createObjectURL(createMoveOutPdf(doc));const link=document.createElement('a');link.href=url
  link.download=doc.final?'Dwellio_Final_Settlement_'+doc.invoiceNumber.replace(/[^a-z0-9_-]+/gi,'_')+'.pdf':'Dwellio_Move_Out_Draft.pdf'
  document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000)
}
const escapeHtml=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]??c))
export function moveOutPrintHtml(d:MoveOutDocument){
  const e=escapeHtml
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${e(documentTitle(d))}</title>
  <style>
    @page{size:A4;margin:14mm 12mm 18mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font:12px Arial;color:#506660}}
    *{box-sizing:border-box}
    body{font:14px/1.45 Inter,Arial,sans-serif;color:#122e29;margin:0;background:white}
    main{position:relative;isolation:isolate;max-width:794px;margin:auto;display:flex;flex-direction:column;min-height:260mm;gap:24px;overflow-wrap:anywhere}
    header,.row{display:flex;justify-content:space-between;gap:12px}
    header{border-bottom:2px solid #122e29;padding-bottom:16px}
    header>div:last-child{text-align:right;max-width:36%}
    .org{display:flex;align-items:center;gap:6px;font-size:16px}
    h1,h2,strong{font-family:Manrope,Arial,sans-serif}
    h1{font-size:30px;line-height:1.3;margin:6px 0}
    h2{font-size:16px;margin:0 0 8px}
    p{margin:4px 0 0;color:#506660}
    .identity,.outcomes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;font-size:12px}
    .identity{padding:16px 0;border-bottom:1px solid #c8d3cc;color:#506660}
    .identity strong,.outcomes strong{display:block;margin-top:4px;font-size:16px;color:#122e29}
    .row{padding:16px 0;border-top:1px solid #c8d3cc;align-items:center}
    .row:last-child{border-bottom:1px solid #c8d3cc}
    .row strong{font-size:16px;text-align:right}
    .outcomes{grid-template-columns:repeat(2,minmax(0,1fr));font-weight:600}
    .outcomes div{border:1px solid #c8d3cc;padding:16px;border-radius:8px}
    .outcomes div:${d.payable?'first':'last'}-child{border:2px solid #122e29}
    .outcomes strong{font-size:30px}
    footer{margin-top:auto;border-top:1px solid #c8d3cc;padding-top:18px;font-size:12px;color:#506660}
    .watermark{position:absolute;top:38%;left:17%;font-size:100px;transform:rotate(-30deg);color:#122e2922;font-weight:bold;pointer-events:none;print-color-adjust:exact}
    header,.identity,.row,.outcomes,footer{break-inside:avoid}
    @media screen{main{padding:32px}}
  </style></head><body><main>
    ${d.final?'':'<div class="watermark">DRAFT</div>'}
    <header><div><strong class="org"><svg width="24" height="24" viewBox="0 0 28 28" aria-hidden="true"><path fill="#105b4b" d="M18 2h5v23h-5.5v-9.5a4 4 0 0 0-8 0v8.7A10.5 10.5 0 0 1 13.5 4H18z"/></svg>${e(d.organizationName)}</strong>
      <h1>${e(documentTitle(d))}</h1><p>Statement reference <strong>${e(d.final?d.invoiceNumber:'Unassigned (Draft)')}</strong></p></div>
      <div><strong>${d.final?'Official Verified Record':'DRAFT — NOT AN OFFICIAL INVOICE'}</strong><p>${d.final?'Issued':'Inspection'} ${e(documentIssue(d))}</p></div>
    </header>
    <div class="identity"><div>Resident<strong>${e(d.tenantName)}</strong></div><div>Property &amp; Unit<strong>${e(documentProperty(d))}</strong></div><div>${d.final?'Deposit Held':'Agreed Deposit'}<strong>${e(money(d.deposit))}</strong></div></div>
    <section><h2>${d.final?'Settlement Breakdown':'Indicative Settlement Breakdown'}</h2>
      ${documentRows(d).map(r=>`<div class="row"><span>${r.sign} ${e(r.label)}</span><strong>${r.sign==='='?'':r.sign+' '}${e(money(r.amount))}</strong></div>`).join('')}
    </section>
    <div class="outcomes"><div>${d.final?'Payable by resident':'Indicative payable'}<strong>${e(money(d.payable))}</strong></div><div>${d.final?'Refundable to resident':'Indicative refundable'}<strong>${e(money(d.refundable))}</strong></div></div>
    <footer>${e(d.organizationName)} · ${e(footer(d))}</footer>
  </main></body></html>`
}
export function printMoveOutDraft(doc:MoveOutDocument){
  const opened=window.open('','_blank')
  if(!opened)throw new Error('Allow pop-ups to open the print-ready statement.')
  opened.opener=null
  opened.document.open();opened.document.write(moveOutPrintHtml(doc));opened.document.close()
  opened.focus();opened.print()
}
