import {useEffect,useState} from 'react'
import {Link,useSearchParams} from 'react-router-dom'
import {supabase} from '../lib/supabase'
import {downloadCsv} from '../features/finance/csv'
import './expenses.css'

type Figures={gross:number;unassigned:number;reversed:number;spent:number;net:number}
type Report={
 organization_id:string;property_id:string|null;year:number;through:string
 properties:{id:string;name:string}[];months:(Figures&{period:string})[]
 totals:Figures;categories:{category:string;spent:number}[]
}
const money=(v:number)=>'KSh '+v.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})
const monthName=(v:string)=>new Date(v+'T12:00:00Z').toLocaleDateString('en-KE',{month:'long',timeZone:'UTC'})
function Amounts({row}:{row:Figures}){
 return <><td>{money(row.gross)}</td><td>{money(row.reversed)}</td><td>{money(row.spent)}</td><td><b>{money(row.net)}</b></td></>
}
function exportYear(report:Report,scope:string){
 const row=(period:string,x:Figures)=>[scope,period,report.through,x.gross,x.unassigned,x.reversed,x.spent,x.net]
 downloadCsv('dwellio-cash-'+report.year+'-'+(report.property_id??'portfolio'),[
  ['Property','Month','Through','Receipts KES','Of receipts unassigned KES','Reversals KES','Expenses paid KES','Net cash KES'],
  ...report.months.map(m=>row(m.period.slice(0,7),m)),row('Total '+report.year,report.totals)
 ])
}
export default function AnnualCashPage({organizationId}:{organizationId:string}){
 const [params,setParams]=useSearchParams()
 const current=Number(new Intl.DateTimeFormat('en-GB',{year:'numeric',timeZone:'Africa/Nairobi'}).format(new Date()))
 const requested=Number(params.get('year'))
 const year=Number.isInteger(requested)&&requested>=2000&&requested<=current?requested:current
 const property=params.get('property')||null
 const [report,setReport]=useState<Report|null>(null)
 const [error,setError]=useState('')
 const [revision,setRevision]=useState(0)
 function select(y:number,p:string|null){
  setParams({year:String(y),...(p?{property:p}:{})},{replace:true})
 }
 useEffect(()=>{
  const controller=new AbortController()
  setReport(null);setError('')
  async function load(){
   try{
    const {data,error}=await supabase.rpc('dwellio_v2_annual_cash',{p_org:organizationId,p_year:year,p_property:property})
     .abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]))
    if(controller.signal.aborted)return
    if(error?.code==='PT403'){setError('This report requires owner or administrator access to the selected property.');return}
    if(error||data?.organization_id!==organizationId||data.year!==year||data.property_id!==property||
     !data.months?.length||!data.totals||!data.properties||!data.categories)throw Error()
    setReport(data)
   }catch{if(!controller.signal.aborted)setError('Unable to load this report. Refresh to try again.')}
  }
  void load()
  return ()=>controller.abort()
 },[year,property,organizationId,revision])
 const r=report?.organization_id===organizationId&&report.year===year&&report.property_id===property?report:null
 const scope=property?r?.properties.find(p=>p.id===property)?.name??'Selected property':'All properties'
 const url=(month:string)=>'/expenses?month='+month.slice(0,7)+(property?'&property='+encodeURIComponent(property):'')
 return <section className="expenses annual">
  <header><div><h1>Annual cash flow</h1><p>{scope} · {year}{r&&' · Through '+r.through}</p></div>
   <Link className="ex-link" to={r?url(r.through):'/expenses'}>Monthly statement →</Link>
  </header>
  <div className="ex-tools">
   <label>Year<select value={year} onChange={e=>select(Number(e.target.value),property)}>
    {Array.from({length:current-1999},(_,i)=><option key={i}>{current-i}</option>)}
   </select></label>
   <label>Property<select value={property??''} onChange={e=>select(year,e.target.value)}>
    <option value="">All properties</option>
    {property&&!r&&<option value={property}>Selected property</option>}
    {r?.properties.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
   </select></label>
   <button onClick={()=>setRevision(v=>v+1)}>Refresh</button>
   <button disabled={!r} className="ex-primary" onClick={()=>r&&exportYear(r,scope)}>Download CSV</button>
   <button disabled={!r} onClick={()=>window.print()}>Print / PDF</button>
  </div>
  {error?<p role="alert">{error}</p>:!r?<p role="status">Loading annual cash flow…</p>:<>
   <div className="ex-summary">
    <div><small>Receipts less reversals</small><strong>{money(r.totals.gross-r.totals.reversed)}</strong></div>
    <div><small>Expenses paid</small><strong>{money(r.totals.spent)}</strong></div>
    <div><small>Net cash flow</small><strong>{money(r.totals.net)}</strong></div>
   </div>
   <p>Payment dates use Nairobi time. Unpaid expenses and voided entries are excluded.</p>
   {r.months.some(m=>m.unassigned!==0)&&<p className="ex-warning">Receipts include amounts that need reconciliation. See individual months or the unassigned column in the CSV.</p>}
   <article><h2>Monthly statements</h2>
    <div className="ex-table"><table><thead><tr><th>Month</th><th>Receipts</th><th>Reversals</th><th>Paid costs</th><th>Net cash</th></tr></thead>
     <tbody>{r.months.map(m=><tr key={m.period}><td><Link className="ex-link" to={url(m.period)}>{monthName(m.period)}</Link></td><Amounts row={m}/></tr>)}</tbody>
     <tfoot><tr><th>Total</th><Amounts row={r.totals}/></tr></tfoot>
    </table></div>
   </article>
   <article><h2>Expenses by category</h2>
    {!r.categories.length?<p>No expenses paid in this period.</p>:r.categories.map(c=><div className="ex-category" key={c.category}>
     <span>{c.category}</span><meter min="0" max={r.totals.spent} value={c.spent} aria-label={c.category}/><b>{money(c.spent)}</b>
    </div>)}
   </article>
  </>}
 </section>
}
