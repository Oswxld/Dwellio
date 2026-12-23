import MeridianRevenue from './MeridianRevenue'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import './meridian-admin.css'

type Offer = {per_tenant?:boolean;code:string; name:string; amount:number; version:number; available:boolean; revision:string}
type Review = {id:string; invoice_id:string; amount:number; reason:string; created_at:string}
type Account = {
  id:string; name:string; slug:string; ready:boolean; enabled:boolean; grace_days:number; revision:string|null
  access_state:string; billing_state:string; plan_name:string|null; period_end:string|null
  invoice_id:string|null; amount:number|null; paid:number|null; latest_review:Review|null
}
type EventRow = {id:string; actor_id:string; action:string; target:string; reason:string; occurred_at:string}
const filters = {all:'Organizations',paid:'Paid',unpaid:'Payment due',expired:'Expired',review:'Payment review',grace:'In grace',limited:'Restricted'}
type Filter = keyof typeof filters
type Data = {counts:Record<Filter,number>; rows:Account[]; total:number; offers:Offer[]; history:EventRow[]; payment_operator:boolean}
type Editor = {action:'access'; account:Account} | {action:'publish'|'withdraw'; offer?:Offer}
type Change = {name:'policy'|'plan'; args:Record<string,unknown>}
const money=(value:number)=>'KSh '+value.toLocaleString('en-KE',{maximumFractionDigits:2})
const date=(value:string)=>new Intl.DateTimeFormat('en-KE',{dateStyle:'medium',timeZone:'Africa/Nairobi'}).format(new Date(value))
const label=(value:string)=>value.toLowerCase().replaceAll('_',' ')
const errors:Record<string,string>={
  PT403:'Meridian administrator access required.',
  PT409:'The record changed or setup is incomplete. Refresh and review the details.',
  PT400:'Check the values and provide a reason for the change.',
  PT404:'This organization is no longer available.'
}
const rpcError=(code:string)=>errors[code]??'The request could not be verified. Refresh before trying again.'

export function ChangeForm({editor,busy,save,close}:{editor:Editor; busy:boolean; save:(change:Change)=>void; close:()=>void}){
  const org=editor.action==='access'?editor.account:null
  const plan=editor.action!=='access'?editor.offer:undefined
  const withdrawing=editor.action==='withdraw'
  const [code,setCode]=useState(plan?.code??'')
  const [name,setName]=useState(plan?.name??'')
  const [amount,setAmount]=useState(String((plan?.per_tenant?plan.amount:undefined)??''))
  const [enabled,setEnabled]=useState(org?.enabled??false)
  const [days,setDays]=useState(String(org?.grace_days??7))
  const [reason,setReason]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const unchanged=org?enabled===org.enabled&&Number(days)===org.grace_days:
    !withdrawing&&plan?.available&&plan.per_tenant&&plan.name===name.trim()&&plan.amount===Number(amount)
  function submit(event:FormEvent){
    event.preventDefault()
    if(!confirmed||busy||unchanged||reason.trim().length<4)return
    if(org)save({name:'policy',args:{p_org:org.id,p_enabled:enabled,p_days:Number(days),p_expected:org.revision,p_reason:reason.trim(),p_confirmed:confirmed}})
    else save({name:'plan',args:{p_code:code,p_action:editor.action,p_name:withdrawing?null:name.trim(),
      p_amount:withdrawing?null:Number(amount),p_expected:plan?.revision??null,p_reason:reason.trim(),p_confirmed:confirmed}})
  }
  return <form className="ma-card ma-editor" onSubmit={submit}>
    <header><h2>{org?'Workspace access':withdrawing?'Withdraw plan':plan?'Publish new version':'New monthly plan'}</h2>
      <button disabled={busy} type="button" onClick={close}>Cancel</button></header>
    <fieldset disabled={busy} onChange={()=>setConfirmed(false)}>
      {org?<><strong>{org.name} · {org.slug}</strong>
        <p>{org.invoice_id?<>Latest invoice · {org.invoice_id}<br/>{money(org.paid??0)} paid of {money(org.amount??0)}</>:'No subscription invoice yet.'}</p>
        <label className="ma-check"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>Enforce subscription</label>
        <label>Grace days after a paid period<input required min="0" max="90" type="number" value={days} onChange={e=>setDays(e.target.value)}/></label>
        <p>{enabled?'This can pause new records immediately if paid coverage and grace have ended. Rent collection stays available.':'Subscription restrictions will be off for this workspace.'}</p>
        {enabled&&!org.ready&&<p role="alert">Workspace setup must be complete and the organization active.</p>}
      </>:withdrawing?<><strong>{plan?.name} · {money(plan?.amount??0)}{plan?.per_tenant?' per active tenant':''} per month</strong>
        <p>Remove this offer from new subscriptions and renewals. Existing invoices keep their original price.</p></>:<>
        <label>Plan code<input required readOnly={!!plan} pattern="[a-z][a-z0-9_]{1,39}" title="Use 2–40 lowercase letters, digits or underscores, starting with a letter" placeholder="starter" value={code} onChange={e=>setCode(e.target.value)}/></label>
        <label>Plan name<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
        <label>Monthly KSh per active tenant (20–30)<input required type="number" min="20" max="30" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
        <p>New subscriptions and renewals will see this price. Issued invoices stay unchanged.</p>
      </>}
      <label>Reason for change<input required minLength={4} maxLength={200} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    </fieldset>
    <label className="ma-check"><input type="checkbox" disabled={busy} checked={confirmed}
      onChange={e=>setConfirmed(e.target.checked)}/>I have reviewed this change.</label>
    <button className="ma-primary" type="submit" disabled={busy||!confirmed||!!unchanged||reason.trim().length<4||!!(org&&enabled&&!org.ready)}>
      {busy?'Saving…':org?'Save access policy':withdrawing?'Withdraw plan':'Publish plan'}
    </button>
  </form>
}

export default function MeridianAdminPage(){
  const [data,setData]=useState<Data|null>(null)
  const [tab,setTab]=useState<'Accounts'|'Revenue'|'Plans'|'Activity'>('Accounts')
  const [query,setQuery]=useState({filter:'all' as Filter,search:'',offset:0})
  const [search,setSearch]=useState('')
  const [edit,setEdit]=useState<Editor|null>(null)
  const [error,setError]=useState(''),[notice,setNotice]=useState('')
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false)
  const saving=useRef(false)
  const editorRef=useRef<HTMLDivElement>(null)
  const refresh=()=>{setEdit(null);setQuery(q=>({...q}))}
  useEffect(()=>{
    if(edit)editorRef.current?.focus()
  },[edit])
  useEffect(()=>{
    let live=true
    setLoading(true);setError('')
    void (async()=>{
      try{
        const {data:result,error:failure}=await supabase.rpc('dwellio_v2_meridian_dashboard',{
          p_filter:query.filter,p_search:query.search,p_offset:query.offset
        }).abortSignal(AbortSignal.timeout(12000))
        if(!live)return
        if(failure||!result){setData(null);setError(rpcError(failure?.code??''));return}
        setData(result)
      }catch{if(live){setData(null);setError(rpcError(''))}}
      finally{if(live)setLoading(false)}
    })()
    return()=>{live=false}
  },[query])
  async function save({name,args}:Change){
    if(saving.current)return
    saving.current=true;setBusy(true);setError('');setNotice('')
    try{
      const {error:failure}=await supabase.rpc('dwellio_v2_meridian_'+name,args).abortSignal(AbortSignal.timeout(12000))
      if(failure){
        if(failure.code==='PT403'){setData(null);setEdit(null)}
        setError(rpcError(failure.code));return
      }
      setNotice(name==='policy'?'Workspace access updated.':'Plan catalogue updated.')
      refresh()
    }catch{setError(rpcError(''))}
    finally{setBusy(false);saving.current=false}
  }
  function open(editor:Editor){setError('');setNotice('');setEdit(editor)}
  const disabled=loading||busy
  return <div className="ma-root"><main>
    <header className="ma-header">
      <div><small>Meridian Software and Innovations</small><h1>Dwellio administration</h1></div>
      <div className="ma-links">{data?.payment_operator&&<Link to="/ops/payment-destinations">Payment operations</Link>}
        <button disabled={disabled} onClick={refresh}>Refresh</button>
        <button disabled={busy} onClick={()=>void supabase.auth.signOut()}>Sign out</button></div>
    </header>
    {data&&<nav aria-label="Administration">{(['Accounts','Revenue','Plans','Activity'] as const).map(t=>
      <button key={t} disabled={disabled} aria-pressed={tab===t} onClick={()=>{setTab(t);setEdit(null);setError('');setNotice('')}}>{t}</button>)}</nav>}
    {error&&<p role="alert" className="ma-error">{error}</p>}
    {notice&&<p role="status" className="ma-notice">{notice}</p>}
    {loading&&<p role="status">Loading administration…</p>}
    {data&&edit&&<div tabIndex={-1} ref={editorRef}><ChangeForm editor={edit} save={save} busy={busy} close={()=>{setEdit(null);setError('')}}/></div>}
    {data&&!edit&&tab==='Revenue'&&<MeridianRevenue refreshKey={query}/>}
    {data&&!edit&&tab==='Accounts'&&<>
      <div className="ma-totals">{(['all','paid','expired','review'] as const).map(key=>
        <button key={key} disabled={disabled} aria-pressed={key===query.filter} onClick={()=>{setSearch('');setQuery({filter:key,offset:0,search:''})}}>
          {filters[key]}<strong>{data.counts[key]}</strong>
        </button>)}</div>
      <section className="ma-card">
        <form className="ma-tools" onSubmit={e=>{e.preventDefault();setQuery({...query,search:search.trim(),offset:0})}}>
          <input aria-label="Organization name or code" placeholder="Find an organization" maxLength={100} value={search} onChange={e=>setSearch(e.target.value)}/>
          <select aria-label="Filter accounts" disabled={disabled} value={query.filter} onChange={e=>setQuery({filter:e.target.value as Filter,offset:0,search:search.trim()})}>
            {Object.entries(filters).map(([f,title])=><option key={f} value={f}>{title} ({data.counts[f as Filter]})</option>)}
          </select>
          <button className="ma-primary" disabled={disabled}>Search</button>
        </form>
        {data.rows.map(row=><article key={row.id}>
          <div className="ma-account">
            <div><strong>{row.name}</strong><small>{row.slug}</small></div>
            <div>{row.plan_name??'No plan'}<small>{row.period_end?'Ends '+date(row.period_end):'No invoice'}</small></div>
            <div><span className={'ma-badge '+row.billing_state}>{label(row.billing_state)}</span><small>Access · {label(row.access_state)}</small></div>
            <button disabled={disabled} onClick={()=>open({action:'access',account:row})}>Manage access</button>
          </div>
          {row.latest_review&&<details><summary>Payment review · {money(row.latest_review.amount)}</summary>
            <p>Latest flagged attempt · {date(row.latest_review.created_at)} · {label(row.latest_review.reason)}</p>
            <p>Attempt · {row.latest_review.id}<br/>Invoice · {row.latest_review.invoice_id}</p>
          </details>}
        </article>)}
        {!data.rows.length&&<p>No matching organizations.</p>}
        <footer><span>{data.total} results</span>
          <button disabled={disabled||!query.offset} onClick={()=>setQuery({...query,offset:query.offset-20})}>Previous</button>
          <button disabled={disabled||query.offset+20>=data.total} onClick={()=>setQuery({...query,offset:query.offset+20})}>Next</button>
        </footer>
      </section>
    </>}
    {data&&!edit&&tab==='Plans'&&<section className="ma-card">
      <header><h2>Monthly plans</h2><button className="ma-primary" disabled={disabled} onClick={()=>open({action:'publish'})}>New plan</button></header>
      {!data.offers.length&&<p>No plan offers have been created.</p>}
      {data.offers.map(o=><article className="ma-plan" key={o.code}>
        <div><strong>{o.name}</strong><small>{o.code} · Version {o.version}</small></div>
        <div>{money(o.amount)}{o.per_tenant?' per active tenant':''} / month<small>{o.available?'Available':'Withdrawn'}</small></div>
        <button disabled={disabled} onClick={()=>open({action:'publish',offer:o})}>{o.available?'Change price or name':'Republish'}</button>
        {o.available&&<button disabled={disabled} onClick={()=>open({action:'withdraw',offer:o})}>Withdraw</button>}
      </article>)}
    </section>}
    {data&&!edit&&tab==='Activity'&&<section className="ma-card"><h2>Latest 20 changes</h2>
      {!data.history.length&&<p>No changes recorded yet.</p>}
      {data.history.map(h=><article key={h.id}><strong>{label(h.action)} · {h.target}</strong><p>{h.reason}</p>
        <small>{new Date(h.occurred_at).toLocaleString('en-KE',{timeZone:'Africa/Nairobi'})} EAT · Admin {h.actor_id}</small></article>)}
    </section>}
  </main></div>
}
