import { useEffect, useRef, useState, type FormEvent } from 'react'
import { downloadCsv } from '../features/finance/csv'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import './expenses.css'

type Property = { oldest:string|null; id:string; name:string; active:boolean; gross:number; reversed:number; spent:number; net:number }
type Item = { id:string; property_id:string; label:string; category:string; amount:number }
type Due = Item & { monthly:boolean; due_on:string; first_due:string; stop_month:string|null; payment_id:string|null; paid_on:string|null; actual:number|null }
type Payment = Item & { expense_id:string; due_month:string; paid_on:string; reference:string; reason:string|null }
type Report = { month:string; today:string; unassigned:number; properties:Property[]; due:Due[]; payments:Payment[] }
type Editor = {action:'create'} | {action:'pay'|'stop'; row:Due} | {action:'void'; row:Payment}
const money=(v:number)=>'KSh '+v.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})
const monthName=(v:string)=>new Date(v.slice(0,7)+'-01T12:00:00Z').toLocaleDateString('en-KE',{month:'long',year:'numeric',timeZone:'UTC'})
const kenyaMonth=()=>new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',timeZone:'Africa/Nairobi'}).format(new Date())
const nextMonth=(v:string)=>new Date(Date.UTC(Number(v.slice(0,4)),Number(v.slice(5,7)),1)).toISOString().slice(0,10)
const categories=['Repairs and maintenance','Caretaker and staff','Water','Electricity','Security','Cleaning','Waste collection','Insurance','Rates and fees','Other']
const total=(values:number[])=>values.reduce((s,n)=>s+Math.round(n*100),0)/100

function ExpenseForm({editor,report,property,org,close,saved}:{
 editor:Editor;report:Report;property:string;org:string;close:()=>void;saved:(month:string,property:string)=>void
}){
 const {action}=editor
 const dialog=useRef<HTMLDialogElement>(null)
 const [ids]=useState(()=>({expense:crypto.randomUUID(),payment:crypto.randomUUID()}))
 const [monthly,setMonthly]=useState(false)
 const [paid,setPaid]=useState(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const active=report.properties.filter(p=>p.active)
 const date=report.today.startsWith(report.month.slice(0,7))?report.today:report.month
 const title={create:'Add expense',pay:'Record payment',stop:'End schedule',void:'Void payment'}[action]
 useEffect(()=>{
  const d=dialog.current!
  d.showModal()
  return ()=>d.close()
 },[])
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(busy)return
  const form=new FormData(event.currentTarget)
  const value=(key:string)=>String(form.get(key)??'').trim()
  const month=action==='create'?value('due').slice(0,7)+'-01':action==='void'?editor.row.due_month:action==='stop'?value('end'):report.month
  const args={
   p_org:org,p_action:action,p_month:month,
   p_id:action==='create'?ids.expense:action==='void'?editor.row.expense_id:editor.row.id,
   ...(action==='create'?{p_property:value('property'),p_label:value('label'),p_category:value('category'),p_due:value('due'),p_monthly:monthly}:{}),
   ...(action==='create'||action==='pay'?{p_amount:value('amount')}:{}),
   ...(action==='pay'||paid?{p_payment:ids.payment,p_paid:value('paid'),p_note:value('reference')}:{}),
   ...(action==='void'?{p_payment:editor.row.id,p_note:value('reason')}:{})
  }
  setBusy(true);setError('')
  try{
   const {error:failure}=await supabase.rpc('dwellio_v2_expense_action',args).abortSignal(AbortSignal.timeout(15000))
   if(failure){
    setError(['PT400','PT403','PT409'].includes(failure.code)?failure.message:'Could not confirm this change. Refresh the report before adding another entry.')
    return
   }
   saved(action==='create'?month:report.month,action==='create'?value('property'):property)
  }catch{setError('Check your connection and refresh the report to verify the result.')}
  finally{setBusy(false)}
 }
 return <dialog ref={dialog} aria-labelledby="expense-title" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
  <form onSubmit={submit}>
   <h2 id="expense-title">{title}</h2>
   {action!=='create'&&<p>{editor.row.label} · {money(editor.row.amount)} · {report.properties.find(p=>p.id===editor.row.property_id)?.name}</p>}
   <fieldset disabled={busy}>
    {action==='create'&&<>
     <label>Property<select name="property" required defaultValue={active.some(p=>p.id===property)?property:active.length===1?active[0].id:''}>
      <option value="" disabled>Select a property</option>{active.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
     </select></label>
     <label>Expense name<input required maxLength={100} pattern=".*\S.*" name="label" placeholder="e.g. Gate repair"/></label>
     <label>Category<select name="category">{categories.map(c=><option key={c}>{c}</option>)}</select></label>
     <label>Frequency<select value={monthly?'monthly':'once'} onChange={e=>setMonthly(e.target.value==='monthly')}>
      <option value="once">One-time</option><option value="monthly">Monthly</option>
     </select></label>
     <label>{monthly?'First due date':'Due date'}<input type="date" name="due" required min="2000-01-01" max="2100-12-31" defaultValue={date}/></label>
     {monthly&&<small>Repeats on this day or the last day of shorter months. Each payment needs your confirmation.</small>}
    </>}
    {(action==='create'||action==='pay')&&<label>{action==='pay'?'Amount paid':monthly?'Monthly estimate':'Amount'} (KSh)
     <input name="amount" type="number" step="0.01" min="0.01" max="9999999999.99" required defaultValue={action==='pay'?editor.row.amount:''}/>
    </label>}
    {action==='create'&&<label className="ex-check"><input type="checkbox" checked={paid} onChange={e=>setPaid(e.target.checked)}/>{monthly?'First month already paid':'Already paid'}</label>}
    {(action==='pay'||paid)&&<>
     <label>Payment date<input name="paid" type="date" required min="2000-01-01" max={report.today} defaultValue={report.today}/></label>
     <label>Reference or note (optional)<input name="reference" maxLength={100}/></label>
     <small>This records a completed payment. Dwellio will not transfer money.</small>
    </>}
    {action==='stop'&&<>
     <label>Remove unpaid entries starting<select name="end" required>
      {editor.row.monthly&&<option value={nextMonth(report.month)}>{monthName(nextMonth(report.month))}</option>}
      {!editor.row.payment_id&&<option value={report.month}>{monthName(report.month)}</option>}
     </select></label>
     <small>Earlier entries stay on record. To change a monthly rate, end this schedule and create a new one.</small>
    </>}
    {action==='void'&&<>
     <p>Remove this payment from cash totals and reopen the {monthName(editor.row.due_month)} expense. The original entry stays in history.</p>
     <label>Reason<input name="reason" required minLength={3} maxLength={200}/></label>
    </>}
   </fieldset>
   {error&&<p role="alert">{error}</p>}
   <footer><button type="button" disabled={busy} onClick={close}>Cancel</button><button disabled={busy} className="ex-primary">{busy?'Saving…':action==='create'?'Save expense':title}</button></footer>
  </form>
 </dialog>
}

export default function ExpensesPage({organizationId}:{organizationId:string}){
 const [params,setParams]=useSearchParams()
 const requested=params.get('month')??''
 const month=/^(20\d\d|2100)-(0[1-9]|1[012])$/.test(requested)?requested:kenyaMonth()
 const property=params.get('property')??''
 const [report,setReport]=useState<Report|null>(null)
 const [revision,setRevision]=useState(0)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [editor,setEditor]=useState<Editor|null>(null)
 function select(m:string,p:string){
  setNotice('');setEditor(null)
  setParams({month:m,...(p?{property:p}:{})},{replace:true})
 }
 useEffect(()=>{
  let live=true
  setReport(null);setError('');setEditor(null)
  async function load(){
   try{
    const {data,error}=await supabase.rpc('dwellio_v2_expense_report',{p_org:organizationId,p_month:month+'-01'}).abortSignal(AbortSignal.timeout(15000))
    if(!live)return
    if(error?.code==='PT403'){setError('Only owners and administrators can access expenses.');return}
    if(error||data?.month!==month+'-01')throw Error()
    setReport(data)
   }catch{if(live)setError('Unable to load expenses. Refresh to try again.')}
  }
  void load()
  return ()=>{live=false}
 },[organizationId,month,revision])
 const data=report?.month===month+'-01'?report:null
 const properties=data?.properties??[]
 const selected=properties.find(p=>p.id===property)
 const scope=selected?[selected]:properties
 const matches=(row:Item)=>!selected||row.property_id===selected.id
 const due=data?.due.filter(matches)??[]
 const payments=data?.payments.filter(matches)??[]
 const income=total([...scope.map(p=>p.gross-p.reversed),selected?0:data?.unassigned??0])
 const spent=total(scope.map(p=>p.spent))
 const oldest=scope.flatMap(p=>p.oldest?[p.oldest]:[]).sort()[0]
 const pending=total(due.filter(d=>!d.payment_id).map(d=>d.amount))
 const name=(id:string)=>properties.find(p=>p.id===id)?.name
 return <section className="expenses">
  <header><div><h1>Income &amp; expenses</h1><p>{monthName(month)} · {selected?.name??'All properties'}</p></div>
   <button className="ex-primary" disabled={!properties.some(p=>p.active)} onClick={()=>setEditor({action:'create'})}>+ Add expense</button>
  </header>
  <div className="ex-tools">
   <label>Month<input type="month" min="2000-01" max="2100-12" value={month} onChange={e=>{if(e.target.validity.valid&&e.target.value)select(e.target.value,property)}}/></label>
   <label>Property<select value={selected?.id??''} onChange={e=>select(month,e.target.value)}>
    <option value="">All properties</option>{properties.map(p=><option value={p.id} key={p.id}>{p.name}{p.active?'':' (archived)'}</option>)}
   </select></label>
   <button onClick={()=>{setNotice('');setRevision(n=>n+1)}}>Refresh</button>
   <Link className="ex-link" to={'/expenses/annual?year='+month.slice(0,4)+(selected?'&property='+selected.id:'')}>Annual report →</Link>
   <button disabled={!data} onClick={()=>data&&downloadCsv('dwellio-monthly-'+month+'-'+(selected?.id??'portfolio'),[
    ['Month','Property','Receipts KES','Reversals KES','Expenses paid KES','Net cash KES'],
    ...scope.map(p=>[month,p.name,p.gross,p.reversed,p.spent,p.net]),
    ...(!selected&&data.unassigned!==0?[[month,'Unassigned',data.unassigned,0,0,data.unassigned]]:[]),
    [month,'Total',total([income,...scope.map(p=>p.reversed)]),total(scope.map(p=>p.reversed)),spent,total([income,-spent])]
   ])}>Statement CSV</button>
   <button disabled={!data} onClick={()=>window.print()}>Print / PDF</button>
  </div>
  {notice&&<p role="status">{notice}</p>}
  {error?<p role="alert">{error}</p>:!data?<p role="status">Loading expenses…</p>:<>
   {!properties.some(p=>p.active)&&<p>Add an active property before recording expenses.</p>}
   <div className="ex-summary">
    <div><small>Receipts less reversals</small><strong>{money(income)}</strong></div>
    <div><small>Expenses paid</small><strong>{money(spent)}</strong></div>
    <div><small>Net cash flow</small><strong>{money(total([income,-spent]))}</strong></div>
   </div>
   <p>Cash flow follows payment dates. Unpaid expenses are shown in the month they fall due.</p>
   {data.unassigned!==0&&<p className="ex-warning">{money(data.unassigned)} of receipts remain unreconciled. This difference is included only in the portfolio total.</p>}
   <article>
    <h2>Property breakdown</h2>
    <div className="ex-table"><table><thead><tr><th>Property</th><th>Receipts</th><th>Reversals</th><th>Paid costs</th><th>Net cash</th></tr></thead>
    <tbody>{scope.map(p=><tr key={p.id}><td>{p.name}</td><td>{money(p.gross)}</td><td>{money(p.reversed)}</td><td>{money(p.spent)}</td><td>{money(p.net)}</td></tr>)}</tbody></table></div>
   </article>
   <article><header><h2>Expense schedule</h2><b>{money(pending)} unpaid</b></header>
    {oldest&&<p className="ex-warning">Earlier expenses remain unpaid. <button onClick={()=>select(oldest.slice(0,7),property)}>Review {monthName(oldest)}</button></p>}
    {!due.length&&<p>No expenses due this month.</p>}
    {due.map(d=><div className="ex-row" key={d.id}>
     <div><b>{d.label}</b><small>{name(d.property_id)} · {d.category}</small><small>{d.monthly?'Monthly':'One-time'} · Due {d.due_on}</small>
      {d.stop_month&&<small>Ends before {monthName(d.stop_month)}</small>}</div>
     <div><b>{money(d.actual??d.amount)}</b><small className={d.payment_id?'ex-paid':d.due_on<data.today?'ex-late':''}>{d.payment_id?'Paid '+d.paid_on:d.due_on<data.today?'Overdue':'Unpaid'}</small>
      {d.actual!=null&&d.actual!==d.amount&&<small>Planned {money(d.amount)}</small>}</div>
     <div className="ex-actions">
      {!d.payment_id&&<button onClick={()=>setEditor({action:'pay',row:d})}>Mark paid</button>}
      {!d.stop_month&&(d.monthly||!d.payment_id)&&<button onClick={()=>setEditor({action:'stop',row:d})}>{d.monthly?'Stop monthly':'Cancel expense'}</button>}
     </div>
    </div>)}
   </article>
   <article><header><h2>Payment history</h2>
    <button disabled={!payments.length} onClick={()=>downloadCsv('dwellio-expenses-'+month+'-'+(selected?.id??'portfolio'),[
     ['Date paid','Property','Category','Expense','Due month','Reference','Original amount KES','Included KES','Void reason','Payment ID'],
     ...payments.map(p=>[p.paid_on,name(p.property_id),p.category,p.label,p.due_month.slice(0,7),p.reference,p.amount,p.reason?0:p.amount,p.reason,p.id])
    ])}>Payments CSV</button></header>
    {!payments.length&&<p>No expenses paid this month.</p>}
    {payments.map(p=><div className="ex-row" key={p.id}>
     <div><b>{p.label}</b><small>{name(p.property_id)} · {p.category} · Due {monthName(p.due_month)}</small><small>{p.paid_on} {p.reference}</small></div>
     <div><b>{money(p.amount)}</b>{p.reason&&<small className="ex-late">Voided · {p.reason}</small>}</div>
     <div className="ex-actions">{!p.reason&&<button onClick={()=>setEditor({action:'void',row:p})}>Void payment</button>}</div>
    </div>)}
   </article>
   {editor&&<ExpenseForm editor={editor} report={data} org={organizationId} property={property} close={()=>setEditor(null)}
    saved={(m,p)=>{select(m.slice(0,7),p);setRevision(n=>n+1);setNotice('Changes saved.')}}/>}
  </>}
 </section>
}
