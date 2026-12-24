import Icon from '../components/WorkspaceIcon'
import { useWorkspaceAccess } from '../lib/WorkspaceAccess'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import apartments from '../assets/dwellio-apartments.svg'
import type { User } from '@supabase/supabase-js'
import { useNavigate } from 'react-router-dom'

import {
  createDashboardProperty,
  getDashboardInventory,
  getDashboardFinancials,
  getDashboardMoveOutCount,
  getDashboardProperties,
  getDashboardSummary,
  type DashboardFinancials,
} from '../lib/dashboard'
import type { DashboardProperty, DashboardSummary, DashboardInventory } from '../types/dashboard'
import DashboardQuickAddFlow from '../features/properties/components/DashboardQuickAddFlow'
import type { QuickAddKind } from '../features/properties/data/propertyQuickAddRepository'

type Props = { user: User; organizationId: string }
type QuickAction = { label: string; description: string; icon: string; href?: string; kind?: QuickAddKind }

function number(value: number) {
  return new Intl.NumberFormat('en-KE').format(value)
}
function money(value: number) {
  return `KSh ${new Intl.NumberFormat('en-KE', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(value)}`
}
function kenyaMonth() {
  const values = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit',
  }).formatToParts(new Date())
  return `${values.find(part => part.type === 'year')?.value}-${values.find(part => part.type === 'month')?.value}`
}
function labelMonth(month: string) {
  return new Date(`${month}-01T12:00:00`).toLocaleDateString('en-KE', {
    month: 'long', year: 'numeric',
  })
}
function greeting() {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi', hour: '2-digit', hourCycle: 'h23',
  }).format(new Date()))
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}
const quickActions: QuickAction[] = [
  { label: 'Add tenant', icon:'person_add', description: 'Register a tenant and create their lease', href: '/tenants/new' },
  {
    label: 'Add building + floor + units', icon:'domain_add',
    description: 'Select a property and create a complete building structure',
    kind: 'building',
  },
  {
    label: 'Add floor + units', icon:'layers',
    description: 'Select a property and add a floor and its units',
    kind: 'floor',
  },
  {
    label: 'Add units', icon:'meeting_room',
    description: 'Select a property, building and existing floor',
    kind: 'units',
  },
]

export default function DashboardPage({ user, organizationId }: Props) {
  const navigate = useNavigate()
  const {canCreate,decision} = useWorkspaceAccess()
  const [noticeCount, setNoticeCount] = useState<number | null>(null)
  const [noticeLoading, setNoticeLoading] = useState(true)
  const [month, setMonth] = useState(kenyaMonth)
  const [summary, setSummary] = useState<DashboardSummary | null>(null)
  const [properties, setProperties] = useState<DashboardProperty[]>([])
  const [propertyListReady,setPropertyListReady]=useState(false)
  const [inventory,setInventory]=useState<Record<string, DashboardInventory|null>>({})
  const [expanded,setExpanded]=useState<string|null>(null)
  const [showCreateProperty,setShowCreateProperty]=useState(false)
  const [propertyName,setPropertyName]=useState('')
  const [propertyAddress,setPropertyAddress]=useState('')
  const [propertyBusy,setPropertyBusy]=useState(false)
  const [propertyError,setPropertyError]=useState('')
  const [loadedFinancials, setFinancials] = useState<DashboardFinancials | null>(null)
  const financials = loadedFinancials?.organization_id === organizationId && loadedFinancials.period_start === month + '-01' ? loadedFinancials : null
  const [loadingPortfolio, setLoadingPortfolio] = useState(true)
  const [loadingMoney, setLoadingMoney] = useState(true)
  const [portfolioError, setPortfolioError] = useState('')
  const [financeError, setFinanceError] = useState('')
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [quickAddKind, setQuickAddKind] = useState<QuickAddKind | null>(null)
  const [portfolioRevision, setPortfolioRevision] = useState(0)
  const [financeRevision, setFinanceRevision] = useState(0)

  // Keep the portfolio separate from financial data: a missing financial
  // migration must never hide all the other real estate information.
  useEffect(() => {
    let alive = true
    setLoadingPortfolio(true)
    setPortfolioError('')
    setPropertyListReady(false)
    setInventory({})
    void Promise.allSettled([
      getDashboardSummary(organizationId),
      getDashboardProperties(organizationId),
    ]).then(([overview, propertyList]) => {
      if (!alive) return
      if (overview.status === 'fulfilled' && overview.value?.organization_id===organizationId) setSummary(overview.value)
      else {
        setSummary(null)
        setPortfolioError(
          overview.status==='rejected' && overview.reason instanceof Error ? overview.reason.message : 'Could not load occupancy.',
        )
      }
      if (propertyList.status === 'fulfilled') {
        setProperties(propertyList.value)
        setPropertyListReady(true)
        // Small batches prevent all buildings and unit-count requests from
        // competing at once; individual errors must not erase the portfolio.
        void (async()=>{
          for(let start=0;alive&&start<propertyList.value.length;start+=4){
            await Promise.all(propertyList.value.slice(start,start+4).map(async p=>{
              let counts:DashboardInventory|null=null
              try{counts=await getDashboardInventory(p.id)}catch{}
              if(alive)setInventory(old=>({...old,[p.id]:counts}))
            }))
          }
        })()
      }
      else {
        setProperties([])
        setPortfolioError(prev => [
          prev,
          propertyList.reason instanceof Error
            ? propertyList.reason.message : 'Could not load properties.',
        ].filter(Boolean).join(' · '))
      }
      setLoadingPortfolio(false)
    })
    return () => { alive = false }
  }, [organizationId, portfolioRevision])

  useEffect(() => {
    let alive = true
    setLoadingMoney(true)
    setFinancials(null)
    setFinanceError('')
    void getDashboardFinancials(organizationId, month)
      .then(rows => { if (alive) setFinancials(rows) })
      .catch((caught: unknown) => {
        // Supabase/PostgREST errors are often plain objects rather than native
        // Error instances. Preserve the original response for diagnosis.
        const detail = caught && typeof caught === 'object'
          ? caught as { message?: string; code?: string; details?: string; hint?: string }
          : null
        console.error('[Dashboard] Failed to load financial figures', {
          rpc: 'dwellio_v2_financial_dashboard',
          organizationId,
          month,
          code: detail?.code,
          message: detail?.message,
          details: detail?.details,
          hint: detail?.hint,
          rawError: caught,
        })
        if (alive) {
          const message = detail?.message
            || (caught instanceof Error ? caught.message : String(caught ?? ''))
          setFinanceError(message
            ? `${message}${detail?.code ? ` (code: ${detail.code})` : ''}`
            : 'Unable to retrieve finalized monthly invoices.')
        }
      })
      .finally(() => { if (alive) setLoadingMoney(false) })
    return () => { alive = false }
  }, [organizationId, month, financeRevision])

  useEffect(() => {
    let active = true
    setNoticeCount(null)
    setNoticeLoading(true)
    void getDashboardMoveOutCount(organizationId)
      .then(count=>{if(active)setNoticeCount(count)})
      .catch(()=>{if(active)setNoticeCount(null)})
      .finally(()=>{if(active)setNoticeLoading(false)})
    return ()=>{active=false}
  }, [organizationId, portfolioRevision])

  const occupancy = useMemo(() => (
    summary && Number(summary.unit_count) > 0
      ? Math.round((Number(summary.occupied_units) / Number(summary.unit_count)) * 1000) / 10
      : 0
  ), [summary])

  const occupancyParts = summary ? [
    {label:'Occupied',value:summary.occupied_units,color:'#105B4B'},
    {label:'Vacant',value:summary.vacant_units,color:'#b8c6bf'},
    {label:'Reserved',value:summary.reserved_units,color:'#F1B661'},
    {label:'Maintenance',value:summary.maintenance_units,color:'#b86b4d'},
    {label:'Unavailable',value:summary.unavailable_units,color:'#72818a'},
  ] : []

  const firstName = user.user_metadata?.full_name?.split(' ')[0] ||
    user.email?.split('@')[0] || 'there'
  const activeProperties = properties.filter(p=>p.status==='active')
  const missingBuildings = activeProperties.filter(p=>inventory[p.id]?.buildings===0)
  const missingUnits = activeProperties.filter(p=>inventory[p.id] && inventory[p.id]!.buildings>0 && inventory[p.id]!.units===0)
  const inventoryFailed = Object.values(inventory).some(i=>i===null)
  const noProperties = propertyListReady && properties.length===0
  const allVacant = !loadingPortfolio && summary && summary.unit_count>0 && summary.vacant_units===summary.unit_count
  const rows = [
    ...(propertyListReady?properties:[]).map(p=>({id:p.id,name:p.name,location:[...new Set([p.address,p.city,p.county].filter(Boolean))].join(' · '),status:p.status,property:p,finance:financials?.properties.find(f=>f.property_id===p.id)})),
    ...(financials?.properties.filter(p=>!properties.some(x=>x.id===p.property_id)).map(p=>({id:p.property_id,name:p.property_name,location:'',status:p.archived?'archived':undefined,property:undefined,finance:p}))??[]),
  ].sort((a,b)=>Number(b.status==='active')-Number(a.status==='active')||a.name.localeCompare(b.name))
  const expansion=expanded??rows[0]?.id
  const showAmount=(value:number|undefined)=>loadingMoney||value===undefined?'—':money(value)
  const rate=(v:number|null|undefined)=>v==null?'—':v.toLocaleString('en-KE')+'%'
  function refreshPortfolio(){setPortfolioRevision(v=>v+1)}
  function refreshFinance(){setFinanceRevision(v=>v+1)}
  async function addProperty(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(propertyBusy||!canCreate||!decision?.can_manage)return
    setPropertyBusy(true);setPropertyError('')
    try{
      const id=await createDashboardProperty(organizationId,propertyName,propertyAddress)
      setShowCreateProperty(false);setPropertyName('');setPropertyAddress('')
      refreshPortfolio();refreshFinance()
      navigate('/properties/'+id+'?create=building')
    }catch(err){
      console.error('[Dashboard] Property creation failed',err)
      setPropertyError('Could not confirm property creation. Review your properties before retrying.')
    }finally{setPropertyBusy(false)}
  }
  useEffect(()=>{
    if(!quickAddOpen)return
    const close=(e:KeyboardEvent)=>{if(e.key==='Escape')setQuickAddOpen(false)}
    const outside=(e:PointerEvent)=>{if(e.target instanceof Element&&!e.target.closest('.quick-add-wrapper'))setQuickAddOpen(false)}
    document.addEventListener('keydown',close);document.addEventListener('pointerdown',outside)
    return ()=>{document.removeEventListener('keydown',close);document.removeEventListener('pointerdown',outside)}
  },[quickAddOpen])

  return (
    <div className="dashboard-content meridian-dashboard dashboard-v2">
      <section className="welcome-row">
        <div>
          <h1>{greeting()}, {firstName}</h1>
          <p>{!propertyListReady?(loadingPortfolio?'Loading property overview…':'Property overview unavailable'):`${number(activeProperties.length)} active ${activeProperties.length===1?'property':'properties'}${properties.length-activeProperties.length?' · '+number(properties.length-activeProperties.length)+' other properties':''}`}{!loadingPortfolio&&summary&&` · ${number(summary.building_count)} buildings · ${number(summary.unit_count)} units · ${number(summary.staff_count)} staff`}</p>
        </div>
      </section>

      <div className="dashboard-period">
        <label className="dashboard-month">Billing month
          <input type="month" aria-label="Select dashboard billing month" value={month}
            max={kenyaMonth()} min="2000-01" onChange={e=>{if(e.target.value&&e.target.value<=kenyaMonth())setMonth(e.target.value)}}/>
        </label>
        <button type="button" className="ghost-button" disabled={loadingMoney} onClick={refreshFinance}><Icon name="refresh"/> Refresh financials</button>
        <div className="quick-add-wrapper">
          <button disabled={!canCreate} className="quick-add-button" type="button" aria-expanded={quickAddOpen&&canCreate} onClick={()=>setQuickAddOpen(v=>!v)}>
            <Icon name={canCreate?'add':'lock'}/> Quick add
          </button>
          {canCreate&&quickAddOpen&&<div className="quick-add-menu">
            <div className="quick-add-menu-header"><strong>Create new</strong><button type="button" aria-label="Close add menu" onClick={()=>setQuickAddOpen(false)}>×</button></div>
            <div className="quick-add-list">{quickActions.map(action=><button key={action.label} type="button" className="quick-add-item" onClick={()=>{
              setQuickAddOpen(false)
              if(action.kind==='floor')navigate('/properties?create=floor')
              else if(action.kind)setQuickAddKind(action.kind)
              else if(action.href)navigate(action.href)
            }}><span className="quick-add-item-icon"><Icon name={action.icon}/></span><span className="quick-add-item-copy"><strong>{action.label}</strong><small>{action.description}</small></span><Icon name="chevron_right"/></button>)}</div>
          </div>}
        </div>
      </div>
      {(portfolioError||inventoryFailed)&&<div className="dashboard-state-alert" role="alert"><Icon name="cloud_off"/><div><strong>Some property details could not be loaded</strong><p>Available records are shown below.</p></div><button className="ghost-button" onClick={refreshPortfolio}>Retry</button></div>}
      {financeError&&<div className="dashboard-state-alert" role="alert"><Icon name="cloud_off"/><div><strong>Could not load financial figures</strong><p>Property inventory is still available. Try refreshing the figures.</p></div><button className="ghost-button" onClick={refreshFinance}>Retry financials</button></div>}
      {financials&&financials.balance_mismatch_count>0&&<div className="dashboard-state-alert warning" role="alert"><Icon name="warning"/><div><strong>{number(financials.balance_mismatch_count)} invoice balance(s) require reconciliation</strong><p>Collection rates are withheld where ledger balances differ.</p></div><button className="ghost-button" onClick={()=>navigate('/billing')}>Review billing</button></div>}

      {noProperties&&<section className="clay-card dashboard-setup-card">
        <span className="setup-card-icon"><Icon name="domain_add"/></span><div><h2>Add your first property to start tracking rent</h2><p>Create a property, its buildings and units to manage tenants and rent.</p></div>
        {canCreate&&decision?.can_manage&&<button className="workspace-primary" onClick={()=>setShowCreateProperty(v=>!v)}><Icon name="add"/> Add first property</button>}
        {canCreate&&!decision?.can_manage&&<p>Ask your workspace owner or administrator to add the property.</p>}
        {showCreateProperty&&canCreate&&decision?.can_manage&&<form className="dashboard-property-form" onSubmit={addProperty}>
          <label>Property name<input required maxLength={150} value={propertyName} onChange={e=>setPropertyName(e.target.value)} placeholder="e.g. SKL Plaza" disabled={propertyBusy}/></label>
          <label>Location (optional)<input value={propertyAddress} onChange={e=>setPropertyAddress(e.target.value)} placeholder="e.g. Gataka Road" disabled={propertyBusy}/></label>
          {propertyError&&<p role="alert">{propertyError}</p>}
          <div className="setup-actions"><button type="submit" disabled={propertyBusy||!!propertyError} className="workspace-primary">{propertyBusy?'Creating…':'Create property'}</button><button type="button" disabled={propertyBusy} className="ghost-button" onClick={()=>{setShowCreateProperty(false);setPropertyError('');refreshPortfolio()}}>Cancel</button></div>
        </form>}
      </section>}
      {missingBuildings.map(p=><section className="clay-card dashboard-setup-card" key={p.id}>
        <span className="setup-card-icon warning"><Icon name="domain_add"/></span><div><h2>{p.name} has no buildings yet</h2><p>Add a building, its floors and units so you can assign tenants and generate rent invoices.</p></div>
        {canCreate&&decision?.can_manage&&<button className="workspace-primary" onClick={()=>navigate('/properties/'+p.id+'?create=building')}><Icon name="add"/> Add building + floor + units</button>}
        <button className="ghost-button" onClick={()=>navigate('/properties/'+p.id)}>Open property</button>
      </section>)}
      {missingUnits.map(p=><section className="clay-card dashboard-setup-card" key={p.id}>
        <span className="setup-card-icon warning"><Icon name="meeting_room"/></span><div><h2>{p.name} has no units yet</h2><p>Open the inventory to complete its floors and units.</p></div><button className="ghost-button" onClick={()=>navigate('/properties/'+p.id)}>Open inventory</button>
      </section>)}
      {allVacant&&<section className="clay-card dashboard-setup-card">
        <span className="setup-card-icon"><Icon name="person_add"/></span><div><h2>Your {number(summary.unit_count)} units are ready for tenants</h2><p>All configured units are marked vacant.</p></div>
        <div className="setup-actions">{canCreate&&<button className="workspace-primary" onClick={()=>navigate('/tenants/new')}><Icon name="add"/> Add tenant</button>}<button className="ghost-button" onClick={()=>navigate('/properties')}>View unit inventory</button></div>
      </section>}

      <div className="dashboard-hero-pair">
        <section className="receipts-hero" aria-label="Rent cash flow summary">
          <div className="hero-copy"><span className="hero-label">Net rent receipts · {labelMonth(month)}</span>
            <strong className="hero-amount">{showAmount(financials?.cash_net)}</strong>
            <p className="hero-caption">{loadingMoney?'Loading receipts…':!financials?'Receipts unavailable':`Gross ${money(financials.cash_received)} · Reversals ${money(financials.cash_reversed)}`}</p>
            <p className="hero-caption">Before property expenses</p>
            {decision?.can_manage&&<button type="button" className="hero-link" onClick={()=>navigate('/expenses?month='+month)}>View income and expenses →</button>}
          </div><img src={apartments} alt="" aria-hidden="true"/>
        </section>
        <section className="clay-card dashboard-occupancy">
          <header><h2>Occupancy overview</h2><button type="button" className="ghost-button" onClick={()=>navigate('/properties')}>View properties →</button></header>
          {loadingPortfolio||!summary?<p>{loadingPortfolio?'Loading occupancy…':'Occupancy unavailable'}</p>:<>
            <p><strong className="occupancy-value">{summary.unit_count?occupancy+'%':'—'}</strong> occupied · {number(summary.unit_count)} total units</p>
            <div className="occupancy-track" aria-hidden="true">{occupancyParts.map(part=><i key={part.label} style={{background:part.color,width:`${summary.unit_count?100*part.value/summary.unit_count:0}%`}}/>)}</div>
            <div className="occ-legend">{occupancyParts.map(part=><span key={part.label}><i style={{background:part.color}}/>{part.label} <strong>{number(part.value)}</strong></span>)}</div>
          </>}
        </section>
      </div>
      <div className="dashboard-finance-pair">
        <section className="clay-card dashboard-finance-panel">
          <h2>Invoice collections · {labelMonth(month)}</h2><p>Current balances of finalized invoices for this billing month.</p>
          <div className="dashboard-metrics">
            <MetricCard label="Net expected" value={showAmount(financials?.expected)} sub={financials?`${number(financials.invoice_count)} finalized invoices`:'After credits and deposits'}/>
            <MetricCard label="Cash allocated" value={showAmount(financials?.collected)} sub="Net of recorded reversals"/>
            <MetricCard label="Outstanding" value={showAmount(financials?.outstanding)} sub="Current unpaid balance"/>
            <MetricCard label="Collection rate" value={loadingMoney||financials?.balance_mismatch_count?'—':rate(financials?.collection_rate)} sub="Share of net expected paid"/>
          </div>
          {financials&&!loadingMoney&&<div className="dashboard-breakdown"><span>Receivables + debits <strong>{money(financials.assessed)}</strong></span><span>Credits <strong>{money(financials.credits)}</strong></span><span>Deposit offsets <strong>{money(financials.deposits)}</strong></span></div>}
        </section>
        <section className="clay-card dashboard-finance-panel"><h2>Rent cash flow · {labelMonth(month)}</h2><p>By transaction date, before property expenses.</p>
          <div className="dashboard-breakdown cash-breakdown">
            <MetricCard label="Gross receipts" value={showAmount(financials?.cash_received)} sub={financials?`${number(financials.receipt_count)} completed receipts`:'Recorded payments'}/>
            <MetricCard label="Recorded reversals" value={showAmount(financials?.cash_reversed)} sub={financials?`${number(financials.reversal_count)} landlord-recorded deductions`:'Recorded deductions'}/>
            <MetricCard label="Net cash" value={showAmount(financials?.cash_net)} sub="Gross receipts less recorded reversals"/>
          </div>
        </section>
      </div>
      <section className="clay-card dashboard-all-arrears"><div><h2>Portfolio arrears</h2><p>{financials?'As of '+financials.as_of+' · ':''}All periods · unpaid invoices past their due date</p></div><div><small>Overdue balance</small><strong>{showAmount(financials?.arrears)}</strong></div><div><small>Total outstanding</small><strong>{showAmount(financials?.total_outstanding)}</strong></div>
        {!!financials?.undated_outstanding&&<p>{money(financials.undated_outstanding)} outstanding has no due date and is excluded from arrears.</p>}
      </section>

      <section className="dashboard-card finance-property-card" aria-label="Property comparison">
        <div className="card-heading"><div><h2>Properties</h2><p>Invoice collections · {labelMonth(month)} · arrears across all periods today</p></div><button className="ghost-button" onClick={()=>navigate('/properties')}>View properties</button></div>
        {!financials&&!loadingMoney&&<p className="finance-empty">Property financials are unavailable.</p>}
        {rows.length===0?<p className="finance-empty">{loadingPortfolio||loadingMoney?'Loading properties…':!propertyListReady?'Property list unavailable.':'No properties yet.'}</p>:<>
          <div className="finance-table-wrap desktop-property-data"><table className="finance-table">
            <thead><tr><th scope="col">Property</th><th scope="col">Occupancy</th><th scope="col">Net expected</th><th scope="col">Cash allocated</th><th scope="col">Outstanding</th><th scope="col">Collection rate</th><th scope="col">Total arrears</th><th scope="col">Actions</th></tr></thead>
            <tbody>{rows.map(row=>{
              const inv=inventory[row.id], f=row.finance
              return <tr key={row.id}><th scope="row"><strong>{row.name}</strong><small className="property-status-label">{row.status==='active'?'Active':row.status==='inactive'?'Inactive':row.status==='under_maintenance'?'Under maintenance':f?.archived?'Archived':'Status unavailable'}</small></th>
                <td>{inv?inv.occupied+' / '+inv.units:'—'}</td><td>{showAmount(f?.expected)}</td><td>{showAmount(f?.collected)}</td><td>{showAmount(f?.outstanding)}</td><td>{loadingMoney||f?.balance_mismatch_count?'—':rate(f?.collection_rate)}{!!f?.balance_mismatch_count&&<small>Review needed</small>}</td><td>{showAmount(f?.arrears)}</td><td>{row.property?<button className="finance-property-link" onClick={()=>navigate('/properties/'+row.id)}>Open</button>:<span>—</span>}</td></tr>
            })}</tbody>
          </table></div>
          <div className="mobile-property-data">{rows.map(row=>{
            const inv=inventory[row.id], f=row.finance, open=expansion===row.id
            return <article key={row.id} className="mobile-property-card">
              <button type="button" className="mobile-property-toggle" aria-expanded={open} onClick={()=>setExpanded(open?'':row.id)}><span><strong>{row.name}</strong><small>{row.status==='active'?'Active':row.status==='inactive'?'Inactive':row.status==='under_maintenance'?'Under maintenance':f?.archived?'Archived':'Status unavailable'}{inv?' · '+inv.occupied+'/'+inv.units+' occupied':''}</small></span><Icon name={open?'expand_less':'expand_more'}/></button>
              {open&&<div className="mobile-property-details">
                {row.location&&<p>{row.location}</p>}
                <dl>{[['Net expected',showAmount(f?.expected)],['Cash allocated',showAmount(f?.collected)],['Outstanding',showAmount(f?.outstanding)],['Collection rate',loadingMoney||f?.balance_mismatch_count?'—':rate(f?.collection_rate)],['Total arrears',showAmount(f?.arrears)]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
                {!!f?.balance_mismatch_count&&<p className="property-review-note">Review needed · ledger mismatch</p>}
                {row.property&&<button className="ghost-button" onClick={()=>navigate('/properties/'+row.id)}>Open property inventory →</button>}
              </div>}
            </article>
          })}</div>
        </>}
      </section>
      <section className="clay-card dashboard-notices"><div><h2>{noticeLoading||noticeCount===null?'Move-out notices':noticeCount===0?'No pending notices':`${number(noticeCount)} notice${noticeCount===1?'':'s'} to review`}</h2><p>{noticeLoading?'Checking move-out notices…':noticeCount===null?'Notice count unavailable.':noticeCount===0?'No pending move-out requests.':'Review tenant move-out requests and manage upcoming vacancies.'}</p>{!!summary?.unavailable_units&&<p>{number(summary.unavailable_units)} unavailable units · review property inventory.</p>}</div><button type="button" className="ghost-button" onClick={()=>navigate('/tenants')}>Review tenants →</button></section>
      {canCreate&&quickAddKind&&<DashboardQuickAddFlow key={quickAddKind} kind={quickAddKind} organizationId={organizationId} onClose={()=>setQuickAddKind(null)} onCreated={()=>{refreshPortfolio();refreshFinance()}}/>}
    </div>
  )
}
function MetricCard({label,value,sub}:{label:string;value:string;sub:string}){
  return <article className="metric-card"><span>{label}</span><strong>{value}</strong><small>{sub}</small></article>
}
