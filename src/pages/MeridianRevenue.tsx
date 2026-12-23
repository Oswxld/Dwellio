import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'

type Month = {month:string;subscriptions:number;usage:number;reversals:number;net:number;entries:number}
type Plan = {plan_code:string;name:string;version:number;accounts:number;active:number;due:number;monthly_value:number}
type Report = {
  trend:Month[]
  plans:Plan[]
  metrics:{as_of:string;active:number;unpaid:number;monthly_value:number;due:number}
}
type Line = {reference:string;amount:string}
const statuses = {matched:'Matched',mismatch:'Amount differs',duplicate:'Duplicate reference',ledger_only:'Dwellio only',statement_only:'Statement only'}
type Row = {reference:string;organization:string|null;source:string|null;amount:number|null;stated:number|null;copies:number|null;status:keyof typeof statuses;invoice_id:string|null;occurred_at:string|null}
type Comparison = {matched:number;exceptions:number;ledger_net:number;statement_net:number;total:number;rows:Row[]}
const money=(n:number)=>'KSh '+n.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})
const date=(s:string)=>new Intl.DateTimeFormat('en-KE',{dateStyle:'medium',timeZone:'Africa/Nairobi'}).format(new Date(s))
const monthLabel=(s:string)=>new Intl.DateTimeFormat('en-KE',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(s+'T00:00:00Z'))
const currentMonth=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit'}).format(new Date())
const problem=(code?:string)=>code==='PT403'?'Meridian administrator access required.':code==='PT400'?'Check the month and statement lines.':'Unable to load this report. Refresh to try again.'

export function parseStatement(input:string):Line[]{
  const rows:Line[]=[]
  for(const [i,line] of input.split(/\r?\n/).entries()){
    if(!line.trim())continue
    if(!rows.length&&/^\s*reference\s*,\s*amount\s*$/i.test(line))continue
    const fields=line.split(',').map(v=>v.trim())
    const [reference,amount]=fields
    if(fields.length!==2||!/^[A-Za-z0-9][A-Za-z0-9._/-]{3,79}$/.test(reference)||
       !/^-?\d{1,12}(\.\d{1,2})?$/.test(amount)||Number(amount)===0)
      throw Error('Check line '+(i+1)+'. Use only a reference and signed amount, separated by a comma.')
    rows.push({reference:reference.toUpperCase(),amount})
    if(rows.length>2000)throw Error('A statement can contain up to 2,000 lines.')
  }
  if(!rows.length)throw Error('Enter at least one statement line or confirm an empty statement.')
  return rows
}

export function RevenueSummary({report}:{report:Report}){
  const {trend,metrics,plans}=report
  const period=trend[trend.length-1]
  const max=Math.max(1,...trend.map(t=>Math.abs(t.net)))
  const negative=trend.some(t=>t.net<0)
  return <>
    <section className="mr-cash" aria-label="Monthly collections">
      <div><small>Net collected</small><strong>{money(period.net)}</strong><small>{period.entries} ledger entries</small></div>
      <div><small>Subscription receipts</small><strong>{money(period.subscriptions)}</strong></div>
      <div><small>Subscription reversals</small><strong>{money(period.reversals)}</strong></div>
      <div><small>Usage receipts</small><strong>{money(period.usage)}</strong></div>
    </section>
    <section className="ma-card">
      <h2>Net collections over six months</h2>
      <small>Subscription receipts less reversals, plus usage payments. Tenant rent is excluded. Dates use Nairobi time.</small>
      {trend.map(t=><div key={t.month} className="mr-month">
        <span>{monthLabel(t.month)}</span>
        <div className={'mr-track'+(negative?' signed':'')} aria-hidden="true">
          <i style={{width:(negative?50:100)*Math.abs(t.net)/max+'%',left:negative?(t.net<0?50-50*Math.abs(t.net)/max:50)+'%':'0',background:t.net<0?'#b74d32':'#21765d'}}/>
        </div><strong>{money(t.net)}</strong>
      </div>)}
    </section>
    <section className="ma-card">
      <header><h2>Subscription coverage</h2><small>As of {date(metrics.as_of)}</small></header>
      <p>{metrics.active} fully paid · {metrics.unpaid} awaiting full payment</p>
      <p>Monthly value of paid plans <strong>{money(metrics.monthly_value)}</strong> · Balance on current invoices <strong>{money(metrics.due)}</strong></p>
      {!plans.length?<small>No invoiced subscriptions covered this date.</small>:
        <div className="mr-scroll"><table><thead><tr><th>Plan</th><th>Paid / invoiced</th><th>Monthly value</th><th>Outstanding</th></tr></thead>
          <tbody>{plans.map(p=><tr key={p.plan_code+':'+p.version}><td>{p.name}<small>{p.plan_code} · v{p.version}</small></td>
           <td>{p.active} / {p.accounts}</td><td>{money(p.monthly_value)}</td><td>{money(p.due)}</td></tr>)}</tbody>
        </table></div>}
    </section>
  </>
}

export function ComparisonRows({result}:{result:Comparison}){
  return <>
    <p><strong>{result.matched} matched · {result.exceptions} exceptions</strong> across all references</p>
    <p>Statement {money(result.statement_net)} · Dwellio {money(result.ledger_net)}</p>
    {result.rows.length===0?<p>No references in this view.</p>:<div className="mr-scroll">
      <table><thead><tr><th>Reference</th><th>Organization</th><th>Statement</th><th>Dwellio</th><th>Result</th></tr></thead>
      <tbody>{result.rows.map(row=><tr key={row.reference}>
        <td>{row.reference}{row.occurred_at&&<small>{date(row.occurred_at)}</small>}</td>
        <td>{row.organization??'—'}<small>{row.source}</small>{row.invoice_id&&<small>{row.invoice_id}</small>}</td>
        <td>{row.status==='duplicate'?row.copies+' lines':row.stated===null?'—':money(row.stated)}</td>
        <td>{row.amount===null?'—':money(row.amount)}</td>
        <td><span className={'ma-badge '+(row.status==='matched'?'paid':'unpaid')}>{statuses[row.status]}</span></td>
      </tr>)}</tbody></table>
    </div>}
  </>
}

function StatementCheck({month}:{month:string}){
  const [input,setInput]=useState(''),[empty,setEmpty]=useState(false)
  const [query,setQuery]=useState<{rows:Line[];filter:string;offset:number}|null>(null)
  const [result,setResult]=useState<Comparison|null>(null)
  const [error,setError]=useState('')
  const busy=!!query&&!result&&!error
  function compare(event:FormEvent){
    event.preventDefault()
    if(busy)return
    setResult(null);setError('')
    try{setQuery({rows:empty?[]:parseStatement(input),filter:'exceptions',offset:0})}
    catch(e){setQuery(null);setError(e instanceof Error?e.message:'Invalid input.')}
  }
  useEffect(()=>{
    if(!query)return
    const {rows,filter,offset}=query
    let live=true
    setError('');setResult(null)
    void (async()=>{
      try{
        const {data,error:failure}=await supabase.rpc('dwellio_v2_meridian_compare',{
          p_month:month+'-01',p_entries:rows,p_filter:filter,p_offset:offset
        }).abortSignal(AbortSignal.timeout(15000))
        if(!live)return
        if(failure||!data){setError(problem(failure?.code));return}
        setResult(data)
      }catch{if(live)setError(problem())}
    })()
    return()=>{live=false}
  },[month,query])
  return <section className="ma-card">
    <h2>Reconcile {monthLabel(month+'-01')}</h2>
    <p>Paste all Meridian subscription and usage payments for this month. Use one reference and KSh amount per line, with negative amounts for reversals. Omit tenant rent, phone numbers and names.</p>
    <form className="mr-statement" onSubmit={compare}>
      <textarea aria-label="Statement references and amounts" rows={4} placeholder={'Reference,Amount\nABC12345,1500.00\nREV12345,-500.00'} disabled={busy||empty}
       value={input} spellCheck={false} onChange={e=>{setInput(e.target.value);setQuery(null);setResult(null);setError('')}}/>
      <label><input type="checkbox" disabled={busy||!!input.trim()} checked={empty} onChange={e=>{setEmpty(e.target.checked);setQuery(null);setResult(null);setError('')}}/> My statement has no entries this month.</label>
      <small>Up to 2,000 lines. Dwellio compares the entries without saving them or changing balances. Duplicate references require review.</small>
      <button className="ma-primary" disabled={busy} type="submit">{busy?'Comparing…':'Compare statement'}</button>
    </form>
    {error&&<p className="ma-error" role="alert">{error}</p>}
    {result&&query&&<>
      <select aria-label="Reconciliation results" value={query.filter} onChange={e=>setQuery({...query,filter:e.target.value,offset:0})}>
        <option value="exceptions">Exceptions</option><option value="matched">Matched</option><option value="all">All references</option>
      </select>
      <ComparisonRows result={result}/>
      <footer><span>{result.total} references in this view</span>
        <button disabled={query.offset===0} onClick={()=>setQuery({...query,offset:query.offset-25})}>Previous</button>
        <button disabled={query.offset+25>=result.total} onClick={()=>setQuery({...query,offset:query.offset+25})}>Next</button>
      </footer>
    </>}
  </section>
}

export default function MeridianRevenue({refreshKey}:{refreshKey:object}){
  const [month,setMonth]=useState(currentMonth)
  const [report,setReport]=useState<Report|null>(null)
  const [error,setError]=useState('')
  useEffect(()=>{
    let live=true
    setReport(null);setError('')
    if(!month)return
    void (async()=>{
      try{
        const {data,error:failure}=await supabase.rpc('dwellio_v2_meridian_revenue',{p_month:month+'-01'}).abortSignal(AbortSignal.timeout(12000))
        if(!live)return
        if(failure||!data){setError(problem(failure?.code));return}
        setReport(data)
      }catch{if(live)setError(problem())}
    })()
    return()=>{live=false}
  },[month,refreshKey])
  return <>
    <header><h2>Revenue and reconciliation</h2>
      <label>Month <input type="month" value={month} min="2000-01" max={currentMonth()} onChange={e=>{setReport(null);setMonth(e.target.value)}}/></label>
    </header>
    {error?<p role="alert" className="ma-error">{error}</p>:!report?<p role="status">{month?'Loading collections…':'Choose a month.'}</p>:<>
      <RevenueSummary report={report}/>
      <StatementCheck key={month} month={month}/>
    </>}
  </>
}
