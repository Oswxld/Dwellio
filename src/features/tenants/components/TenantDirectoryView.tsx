import { useWorkspaceAccess } from '../../../lib/WorkspaceAccess'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { TenantDirectoryData, TenantProfile } from '../data/tenantManagementRepository'
import { defaultDirectoryFilters, filterCount, filterDirectory, hasRecordedBalance, isFormer, maskedPhone, sortOptions, statusOptions, type DirectoryFilters, type DirectorySort, type DirectoryStatus } from '../data/tenantDirectoryFilters'
import { Icon, currentLease, dateLabel, daysUntil, initials, leaseStatus, money } from './tenantUi'
import './tenant-directory-stitch.css'

type Attention = { id: string; title: string; context: string; href: string }
type PropertyOption = {id:string; name:string}

export function directoryAttention(profiles: TenantProfile[]) {
  const requests: Attention[] = [], other: Attention[] = []
  for (const profile of profiles) {
    const l = currentLease(profile), name=profile.tenant.full_name, path='/tenants/'+profile.tenant.id
    for (const r of profile.requests.filter(r=>r.status==='pending')) {
      const requestLease=profile.leases.find(lease=>lease.id===r.lease_id)
      requests.push({id:r.id,title:name,context:[requestLease?.unitName,requestLease?.propertyName,dateLabel(r.proposed_move_out_date)].filter(Boolean).join(' · '),href:path+'?view=requests'})
    }
    if (profile.balance===null) other.push({id:'balance-'+profile.tenant.id,title:name,context:'Account balance needs verification',href:path+'?view=invoices'})
    if (l && ['pending_confirmation','pending_acceptance'].includes(l.status)) other.push({id:'lease-'+profile.tenant.id,title:name,context:'Lease awaiting acceptance',href:path+'?view=lease'})
    if (l && ['active','notice_given'].includes(l.status) && daysUntil(l.end_date)>=0 && daysUntil(l.end_date)<=60) other.push({id:'expiry-'+profile.tenant.id,title:name,context:'Lease ends '+dateLabel(l.end_date),href:path+'?view=lease'})
  }
  return {requests,other}
}

function AddTenant({first=false}:{first?:boolean}) {
  return <Link className="td-button td-primary" to="/tenants/new"><Icon name="person_add"/>{first?'Add first tenant':'Add tenant'}</Link>
}

export function DirectoryEmpty({organizationName,canCreate}:{organizationName:string;canCreate:boolean}) {
  return <section className="td-state td-panel td-first" aria-label="Empty tenant directory">
    <span className="td-state-icon"><Icon name="badge"/></span>
    <h2>No tenants in {organizationName} yet</h2>
    <p>{canCreate?'Add your first resident to assign them a unit plaque, record agreed rent and generate sign-in credentials.':'There are no residents registered in this organisation yet.'}</p>
    {canCreate&&<AddTenant first/>}
  </section>
}

export function DirectoryLoadError({onRetry}:{onRetry:()=>void}) {
  return <div className="td-page">
    <h1>Tenants &amp; residents</h1>
    <section className="td-state td-panel td-load-error" role="alert">
      <span className="td-state-icon td-error-icon"><Icon name="cloud_off"/></span>
      <h2>Could not load residents</h2>
      <p>We could not reach the tenant directory right now. Try again in a moment.</p>
      <button type="button" className="td-button td-primary" onClick={onRetry}><Icon name="refresh"/>Try again</button>
    </section>
  </div>
}

function DirectorySummary({profiles,requests}:{profiles:TenantProfile[];requests:number}) {
  const active=profiles.filter(p=>['active','notice_given'].includes(currentLease(p)?.status??'')).length
  const owed=profiles.filter(hasRecordedBalance).length
  const missing=profiles.filter(p=>p.balance===null).length
  const metrics=[
    ['Organisation tenants','Tenants',profiles.length],
    ['Active tenancies','Active',active],
    ['Recorded balances','With balance',owed],
    ['Move-out requests','Move-out',requests],
  ] as const
  return <section className="td-summary" aria-label="Directory summary counts">
    {metrics.map(([label,short,value],i)=><div key={label} className={'td-count'+(i===3&&requests?' td-count-warn':'')}>
      <span className="td-desktop-label">{label}</span><span className="td-mobile-label">{short}</span><strong>{value}</strong>
    </div>)}
    {missing>0&&<p className="td-balance-note">{missing} {missing===1?'balance is':'balances are'} unavailable and excluded from the recorded balance count.</p>}
  </section>
}

// Native modal dialog provides focus containment and restores the opening control on close.
function DirectoryDialog({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const dialog=ref.current
    if (!dialog) return
    const previous=document.activeElement as HTMLElement|null
    dialog.showModal()
    return ()=>{if(dialog.open)dialog.close();previous?.focus()}
  },[])
  return <dialog className="td-dialog" ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();onClose()}}>
    <header><h2>{title}</h2><button className="td-icon-button" type="button" aria-label={'Close '+title} onClick={onClose}><Icon name="close"/></button></header>
    {children}
  </dialog>
}

function PropertySelect({options,value,onChange}:{options:PropertyOption[];value:string;onChange:(value:string)=>void}) {
  return <label className="td-field">Property<select value={value} onChange={e=>onChange(e.target.value)}>
    <option value="all">All properties ({options.length})</option>
    {options.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
  </select></label>
}

function StatusSelect({value,onChange}:{value:DirectoryStatus;onChange:(value:DirectoryStatus)=>void}) {
  return <label className="td-field">Tenancy status<select value={value} onChange={e=>onChange(e.target.value as DirectoryStatus)}>
    {statusOptions.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}
  </select></label>
}

function SortSelect({value,onChange,mobile=false}:{value:DirectorySort;onChange:(value:DirectorySort)=>void;mobile?:boolean}) {
  return <label className="td-field">{mobile?<span className="ts-sr">Sort residents</span>:'Sort'}<select value={value} onChange={e=>onChange(e.target.value as DirectorySort)}>
    {sortOptions.map(s=><option key={s.value} value={s.value}>{mobile?'Sort: '+s.short:s.label}</option>)}
  </select></label>
}

function BalanceToggle({checked,onChange,description=false}:{checked:boolean;onChange:(checked:boolean)=>void;description?:boolean}) {
  return <label className={'td-balance-toggle'+(checked?' td-selected':'')}>
    <input type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)}/><span>Has a balance{description&&<small>Applies independently of tenancy status</small>}</span>
  </label>
}

function FilterSheet({filters,options,profiles,query,onApply,onClose}:{filters:DirectoryFilters;options:PropertyOption[];profiles:TenantProfile[];query:string;onApply:(filters:DirectoryFilters,clearSearch:boolean)=>void;onClose:()=>void}) {
  const [draft,setDraft]=useState({...filters})
  const [clearSearch,setClearSearch]=useState(false)
  const count=filterDirectory(profiles,clearSearch?'':query,draft).length
  return <DirectoryDialog title="Filter & sort" onClose={onClose}>
    <div className="td-dialog-body">
      <PropertySelect options={options} value={draft.property} onChange={property=>setDraft(f=>({...f,property}))}/>
      <StatusSelect value={draft.status} onChange={status=>setDraft(f=>({...f,status}))}/>
      <BalanceToggle checked={draft.hasBalance} onChange={hasBalance=>setDraft(f=>({...f,hasBalance}))} description/>
      <div className="td-field">Sort by<div className="td-sort-buttons">{sortOptions.slice().sort((a,b)=>['name','unit','balance'].indexOf(a.value)-['name','unit','balance'].indexOf(b.value)).map(s=><button key={s.value} type="button" className={'td-button td-secondary'+(draft.sort===s.value?' td-selected':'')} aria-pressed={draft.sort===s.value} onClick={()=>setDraft(f=>({...f,sort:s.value}))}>{s.short}</button>)}</div></div>
    </div>
    <footer><button type="button" className="td-button td-secondary" onClick={()=>{setDraft({...defaultDirectoryFilters});setClearSearch(true)}}>Clear filters</button>
      <button type="button" className="td-button td-primary" onClick={()=>onApply(draft,clearSearch)}>Apply filters ({count})</button></footer>
  </DirectoryDialog>
}

function AttentionStrip({requests,other,onReview}:{requests:Attention[];other:Attention[];onReview:(items:Attention[],title:string)=>void}) {
  if(!requests.length&&!other.length) return <section className="td-attention td-panel td-attention-good">
    <Icon name="check_circle"/><div><h2>Nothing needing attention</h2><p>No move-out requests or pending resident decisions at this time.</p></div>
  </section>
  return <div className="td-attention-list">
    {[{items:requests,title:requests.length+' move-out request'+(requests.length===1?'':'s'),icon:'move_item'},
      {items:other,title:other.length+' resident '+(other.length===1?'item needs attention':'items need attention'),icon:'info'}].filter(a=>a.items.length).map(a=>
      <section key={a.icon} className="td-attention td-panel" aria-label="Needs attention">
        <Icon name={a.icon}/><div><h2>{a.title}</h2><p>{a.items.slice(0,2).map(r=>r.title+' ('+r.context+')').join(' · ')}{a.items.length>2?' · +'+(a.items.length-2)+' more':''}</p></div>
        <button type="button" className="td-button td-secondary" onClick={()=>onReview(a.items,a.title)}>Review details <Icon name="arrow_forward"/></button>
      </section>)}
  </div>
}

export function ResidentRow({profile}:{profile:TenantProfile}) {
  const lease=currentLease(profile), status=lease?.status, former=isFormer(status)
  const label=former?'Former tenant':status?leaseStatus(status):'No lease'
  const tone=former||!status?'neutral':status==='active'?'good':['notice_given','pending_confirmation','pending_acceptance','not_moved_in_yet'].includes(status)?'warn':'neutral'
  const statusIcon=former?'history':status==='active'?'check_circle':status==='notice_given'?'schedule':status==='not_moved_in_yet'?'key':tone==='warn'?'hourglass_top':'info'
  const href='/tenants/'+profile.tenant.id+(profile.requests.some(r=>r.status==='pending')?'?view=requests':'')
  return <article className={'td-resident'+(status==='notice_given'?' td-resident-notice':'')}>
    <div className="td-person"><span className={'td-avatar td-tone-'+tone}>{initials(profile.tenant.full_name)}</span><div><Link className="td-person-name" to={'/tenants/'+profile.tenant.id}>{profile.tenant.full_name}</Link><p><span className="td-mobile-label">{lease?.propertyName?lease.propertyName+' · ':''}</span>{maskedPhone(profile.tenant.phone)}</p></div></div>
    <div className="td-location"><span className="td-plaque">{lease?.unitName??'—'}</span><span className="td-desktop-label">{lease?.propertyName??'No assigned property'}</span></div>
    <div className="td-rent"><small>Agreed rent</small><span>{lease?money(lease.rent_amount):'—'}</span></div>
    <div className="td-balance"><small><span className="td-desktop-label">Account balance</span><span className="td-mobile-label">Balance</span></small><strong className={hasRecordedBalance(profile)?'td-due':profile.balance===null?'td-unknown':''}>{money(profile.balance)}</strong></div>
    <div className="td-row-actions"><span className={'td-status td-tone-'+tone}><Icon name={statusIcon}/>{label}</span><Link className="td-button td-secondary" to={href} aria-label={'Open '+profile.tenant.full_name}>Open</Link></div>
  </article>
}

export default function TenantDirectoryView({data}:{data:TenantDirectoryData}) {
  const {canCreate}=useWorkspaceAccess()
  const {profiles,organizationName,properties,loadedAt}=data
  const [query,setQuery]=useState('')
  const [filters,setFilters]=useState<DirectoryFilters>({...defaultDirectoryFilters})
  const [filterOpen,setFilterOpen]=useState(false)
  const [review,setReview]=useState<{items:Attention[];title:string}|null>(null)
  const options=useMemo(()=>{
    const map=new Map(properties.map(p=>[p.id,p.name]))
    // Historical tenancies may refer to properties that have since been archived.
    for(const p of profiles){const lease=currentLease(p);if(lease?.propertyId&&!map.has(lease.propertyId))map.set(lease.propertyId,lease.propertyName)}
    return Array.from(map,([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name))
  },[profiles,properties])
  const visible=useMemo(()=>filterDirectory(profiles,query,filters),[profiles,query,filters])
  const attention=useMemo(()=>directoryAttention(profiles),[profiles])
  const count=filterCount(filters)
  const clear=()=>{setQuery('');setFilters({...defaultDirectoryFilters})}
  const scope=options.find(p=>p.id===filters.property)?.name??organizationName
  const asOf=new Intl.DateTimeFormat('en-KE',{timeZone:'Africa/Nairobi',day:'numeric',month:'short',year:'numeric'}).format(new Date(loadedAt))
  const balanceTotal=visible.reduce((sum,p)=>sum+(p.balance??0),0)
  return <div className={'td-page'+(!profiles.length?' td-page-empty':'')}>
    <header className="td-heading"><div><h1>Tenants &amp; residents</h1><p>{filters.hasBalance?'Showing residents with an outstanding balance'+(filters.status==='all'?' across all lease states.':'.'):'Look up residents by unit plaque, check balances and review move-out requests across '+organizationName+'.'}</p></div>
      {canCreate&&<div className="td-heading-action"><AddTenant first={!profiles.length}/></div>}
    </header>
    {!filters.hasBalance&&<DirectorySummary profiles={profiles} requests={attention.requests.length}/>}
    {filters.hasBalance&&profiles.some(p=>p.balance===null)&&<p className="td-balance-note">Residents with unavailable balances are excluded from these results.</p>}
    {!profiles.length ? <DirectoryEmpty organizationName={organizationName} canCreate={canCreate}/> : <>
      {!filters.hasBalance&&<AttentionStrip {...attention} onReview={(items,title)=>setReview({items,title})}/>}
      <section className="td-filters td-panel" aria-label="Search and filter residents">
        <label className="td-field"><span className="td-desktop-label">Search residents</span><span className="ts-sr td-mobile-label">Search by name, unit, email or phone</span><span className="td-search"><Icon name="search"/><input type="search" aria-label="Search by name, unit, email or phone" placeholder="Search name, unit, email or phone" value={query} onChange={e=>setQuery(e.target.value)}/></span></label>
        <div className="td-desktop-filters">
          <PropertySelect options={options} value={filters.property} onChange={property=>setFilters(f=>({...f,property}))}/>
          <StatusSelect value={filters.status} onChange={status=>setFilters(f=>({...f,status}))}/>
          <SortSelect value={filters.sort} onChange={sort=>setFilters(f=>({...f,sort}))}/>
          <BalanceToggle checked={filters.hasBalance} onChange={hasBalance=>setFilters(f=>({...f,hasBalance}))}/>
          <button type="button" className="td-button td-clear" onClick={clear}><Icon name="filter_alt_off"/>Clear filters</button>
        </div>
        <div className="td-mobile-filters">
          <button type="button" className={'td-button td-secondary'+(count?' td-selected':'')} onClick={()=>setFilterOpen(true)}><Icon name="tune"/>Filters{count?' ('+count+')':''}</button>
          <SortSelect mobile value={filters.sort} onChange={sort=>setFilters(f=>({...f,sort}))}/>
        </div>
      </section>
      {visible.length===0?<section className="td-state td-panel" aria-label="No matching residents"><span className="td-state-icon td-neutral-icon"><Icon name="person_search"/></span><h2>No matching residents</h2>
        <p>No tenant matched {query.trim()?'“'+query.trim()+'” with ':''}your current filters in {scope}.</p>
        <button type="button" className="td-button td-secondary" onClick={clear}><Icon name="filter_alt_off"/>Clear filters</button></section>:
        <section className="td-results td-panel" aria-label="Tenant directory results">
          <div className="td-results-meta"><span>{filters.hasBalance?visible.length+' resident'+(visible.length===1?'':'s')+' with a recorded balance · Total '+money(balanceTotal):'Showing '+visible.length+' of '+profiles.length+' residents'} · Sorted by {filters.sort}</span><span>Balances loaded {asOf}</span></div>
          {visible.map(profile=><ResidentRow key={profile.tenant.id} profile={profile}/>)}
        </section>}
    </>}
    {filterOpen&&<FilterSheet filters={filters} options={options} profiles={profiles} query={query} onClose={()=>setFilterOpen(false)} onApply={(next,clearSearch)=>{setFilters(next);if(clearSearch)setQuery('');setFilterOpen(false)}}/>}
    {review&&<DirectoryDialog title={review.title} onClose={()=>setReview(null)}><div className="td-dialog-body td-review-list">{review.items.map(item=><Link to={item.href} className="td-review-link" key={item.id}><div><strong>{item.title}</strong><p>{item.context}</p></div><Icon name="chevron_right"/></Link>)}</div><footer><button className="td-button td-secondary" onClick={()=>setReview(null)}>Close</button></footer></DirectoryDialog>}
  </div>
}
