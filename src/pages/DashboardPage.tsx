import { useWorkspaceAccess } from '../lib/WorkspaceAccess'
import { useEffect, useMemo, useState } from 'react'
import apartments from '../assets/dwellio-apartments.svg'
import type { User } from '@supabase/supabase-js'
import { useNavigate } from 'react-router-dom'

import {
  getDashboardFinancials,
  getDashboardMoveOutCount,
  getDashboardProperties,
  getDashboardSummary,
  type DashboardFinancials,
} from '../lib/dashboard'
import type { DashboardProperty, DashboardSummary } from '../types/dashboard'
import DashboardQuickAddFlow from '../features/properties/components/DashboardQuickAddFlow'
import type { QuickAddKind } from '../features/properties/data/propertyQuickAddRepository'

type Props = { user: User; organizationId: string }
type Attention = {
  tone: 'danger' | 'warning' | 'info'
  title: string
  description: string
  action: string
  href: string
}
type QuickAction = { label: string; description: string; href?: string; kind?: QuickAddKind }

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
  { label: 'Add tenant', description: 'Register a tenant and create their lease', href: '/tenants/new' },
  {
    label: 'Add building + floor + units',
    description: 'Select a property and create a complete building structure',
    kind: 'building',
  },
  {
    label: 'Add floor + units',
    description: 'Select a property and add a furnished floor structure',
    kind: 'floor',
  },
  {
    label: 'Add units',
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
    void Promise.allSettled([
      getDashboardSummary(organizationId),
      getDashboardProperties(organizationId),
    ]).then(([overview, propertyList]) => {
      if (!alive) return
      if (overview.status === 'fulfilled') setSummary(overview.value)
      else {
        setSummary(null)
        setPortfolioError(
          overview.reason instanceof Error ? overview.reason.message : 'Could not load occupancy.',
        )
      }
      if (propertyList.status === 'fulfilled') setProperties(propertyList.value)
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

  const attention = useMemo<Attention[]>(() => {
    if (!summary) return []
    const items: Attention[] = []
    if (summary.property_count === 0) {
      items.push({
        tone: 'danger', title: 'Your portfolio has no properties',
        description: 'Set up your first property to begin managing tenants and billing.',
        action: 'View properties', href: '/properties',
      })
    } else if (summary.unit_count === 0) {
      items.push({
        tone: 'warning', title: 'No units have been configured',
        description: 'Build the property structure with a building, floor and units.',
        action: 'Configure property', href: '/properties?create=building',
      })
    }
    if (summary.unavailable_units > 0) {
      items.push({
        tone: 'warning', title: `${number(summary.unavailable_units)} unavailable units`,
        description: 'Review units marked unavailable in your property inventory.',
        action: 'Review units', href: '/properties',
      })
    }
    return items
  }, [summary])

  const firstName = user.user_metadata?.full_name?.split(' ')[0] ||
    user.email?.split('@')[0] || 'there'

  return (
    <div className="dashboard-content meridian-dashboard">
      <section className="welcome-row">
        <div>
          <h1>{greeting()}, {firstName}<span className="heading-dot">.</span></h1>
          <p>Your property portfolio, billing and occupancy at a glance.</p>
        </div>
        <div className="welcome-actions">
          <div className="quick-add-wrapper">
            <button disabled={!canCreate} className="quick-add-button disabled:opacity-50" type="button"
              aria-expanded={quickAddOpen}
              onClick={() => setQuickAddOpen(open => !open)}>
              <span>＋</span> Add
            </button>
            {canCreate && quickAddOpen && (
              <div className="quick-add-menu">
                <div className="quick-add-menu-header">
                  <strong>Create new</strong>
                  <button type="button" aria-label="Close add menu"
                    onClick={() => setQuickAddOpen(false)}>×</button>
                </div>
                <div className="quick-add-list">
                  {quickActions.map(action => (
                    <button key={action.label} type="button" className="quick-add-item"
                      onClick={() => {
                        setQuickAddOpen(false)
                        if (action.kind) setQuickAddKind(action.kind)
                        else if (action.href) navigate(action.href)
                      }}>
                      <span className="quick-add-item-icon">+</span>
                      <span className="quick-add-item-copy">
                        <strong>{action.label}</strong>
                        <small>{action.description}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="date-pill">
            <span>◷</span>
            {new Intl.DateTimeFormat('en-KE', {
              timeZone: 'Africa/Nairobi', weekday: 'long', day: 'numeric', month: 'short',
            }).format(new Date())}
          </div>
        </div>
      </section>

      {portfolioError && <div role="alert" className="dashboard-alert">
        Could not load part of your property overview: {portfolioError}
      </div>}
      {financeError && <div role="alert" className="dashboard-alert">
        Billing figures are temporarily unavailable: {financeError}
      </div>}

      <div className="dashboard-period">
        <label className="dashboard-month">Billing month
          <input type="month" aria-label="Select dashboard billing month" value={month}
            max={kenyaMonth()} min="2000-01" onChange={e => { if (e.target.value && e.target.value <= kenyaMonth()) setMonth(e.target.value) }}/>
        </label>
        <button type="button" className="ghost-button" disabled={loadingMoney} onClick={() => setFinanceRevision(v=>v+1)}>Refresh financials</button>
      </div>
      <section className="receipts-hero" aria-label="Rent cash flow summary">
        <div className="hero-copy">
          <span className="hero-label">Net rent receipts · {labelMonth(month)}</span>
          <strong className="hero-amount">{loadingMoney||!financials?'—':money(financials.cash_net)}</strong>
          <p className="hero-caption">{loadingMoney?'Loading receipts…':!financials?'Receipts unavailable':`Gross ${money(financials.cash_received)} · Reversals ${money(financials.cash_reversed)}`}</p>
          <p className="hero-caption">Before property expenses</p>
          {decision?.can_manage && <button type="button" className="hero-link" onClick={()=>navigate('/expenses?month='+month)}>View income and expenses →</button>}
        </div>
        <img src={apartments} alt="" aria-hidden="true"/>
      </section>
      <div className="overview-pair">
        <section className="clay-card">
          <header><h2>Occupancy overview</h2><button type="button" className="ghost-button" onClick={()=>navigate('/properties')}>View properties →</button></header>
          {loadingPortfolio||!summary?<p>{loadingPortfolio?'Loading occupancy…':'Occupancy unavailable'}</p>:<>
            <p><strong className="occupancy-value">{occupancy}%</strong> occupied · {number(summary.unit_count)} total units</p>
            <div className="occupancy-track" aria-hidden="true">
              {occupancyParts.map(part=><i key={part.label} style={{background:part.color,width:`${summary.unit_count?100*part.value/summary.unit_count:0}%`}}/>)}
            </div>
            <div className="occ-legend">{occupancyParts.map(part=><span key={part.label}><i style={{background:part.color}}/>{part.label} <strong>{number(part.value)}</strong></span>)}</div>
          </>}
        </section>
        <section className="clay-card notice-card">
          <header><div className="notice-title"><span className="material-symbols-outlined" aria-hidden="true">notifications_active</span><h2>{noticeLoading?"Move-out notices":noticeCount===null?"Move-out notices":noticeCount===0?"No pending notices":`${number(noticeCount)} notice${noticeCount===1?"":"s"} to review`}</h2></div></header>
          <p>{noticeLoading?"Checking move-out notices…":noticeCount===null?"Notice count unavailable. Open the tenant directory to review requests.":noticeCount===0?"No pending move-out requests.":"Review tenant move-out requests and manage upcoming vacancies."}</p>
          <footer><button type="button" className="ghost-button" onClick={()=>navigate('/tenants')}>Review tenants →</button></footer>
        </section>
      </div>
        <section className="dashboard-card finance-property-card">
          <div className="card-heading"><div><h2>Properties</h2><p className="mt-1 text-xs text-[#737875]">Invoice collections · {labelMonth(month)} · arrears across all periods today</p></div></div>
          {loadingMoney ? <p className="finance-empty">Loading property financials…</p> : !financials ? <p className="finance-empty">Property financials are unavailable.</p> :
            financials.properties.length === 0 ? <p className="finance-empty">No property financial records.</p> :
            <div className="finance-table-wrap"><table className="finance-table">
              <thead><tr><th scope="col">Property</th><th scope="col">Net expected</th><th scope="col">Cash allocated</th><th scope="col">Outstanding</th><th scope="col">Collection rate</th><th scope="col">Total arrears</th></tr></thead>
              <tbody>{financials.properties.map(p=><tr key={p.property_id}>
                <th scope="row">{p.archived ? <span>{p.property_name} <small>(inactive)</small></span> :
                  <button type="button" className="finance-property-link" onClick={()=>navigate(`/properties/${p.property_id}`)}>{p.property_name}</button>}</th>
                <td data-label="Net expected">{money(p.expected)}</td><td data-label="Cash allocated">{money(p.collected)}</td><td data-label="Outstanding">{money(p.outstanding)}</td>
                <td data-label="Collection rate">{p.collection_rate==null?'—':`${p.collection_rate.toLocaleString('en-KE')}%`}{p.balance_mismatch_count>0&&<small> Review needed</small>}</td><td data-label="Total arrears">{money(p.arrears)}</td>
              </tr>)}</tbody>
            </table></div>}
        </section>
      {attention.length > 0 && (
        <section className="attention-section">
          <div className="section-heading">
            <div>
              <span className="section-kicker danger-kicker">PRIORITY</span>
              <h2>Needs attention</h2>
            </div>
            <span className="attention-count">{attention.length} item{attention.length===1?'':'s'}</span>
          </div>
          <div className="attention-grid">
            {attention.map(item => (
              <button type="button" key={item.title} className={`attention-card ${item.tone}`}
                onClick={() => {
                  if (item.href === '/properties?create=building') setQuickAddKind('building')
                  else navigate(item.href)
                }}>
                <span className="attention-symbol">{item.tone === 'danger' ? '!' : '△'}</span>
                <span className="attention-copy">
                  <strong>{item.title}</strong><span>{item.description}</span>
                </span>
                <span className="attention-action">{item.action} <b>→</b></span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section aria-label="Financial overview">
        <div className="flex flex-wrap items-end justify-between gap-3 mt-8 mb-1">
          <div>
            <h2 className="mt-1 text-lg font-bold text-[#10211c]">Invoice collections · {labelMonth(month)}</h2>
            <p className="mt-1 text-xs text-[#737875]">Finalized invoices for this billing month, using their current balances. Carried-forward arrears are counted only on the original invoice.</p>
          </div>

        </div>
        {financials && financials.balance_mismatch_count > 0 && <div role="alert" className="dashboard-alert" style={{marginTop:12}}>
          {number(financials.balance_mismatch_count)} invoice balance(s) require reconciliation. Collection rates are withheld where the recorded balances differ from the underlying ledger.
        </div>}
        <div className="metric-grid">
          <MetricCard label="Net expected"
            value={loadingMoney||!financials?'—':money(financials.expected)}
            sub={loadingMoney?'Loading invoices':!financials?'Unable to load':`${number(financials.invoice_count)} finalized invoices · after credits and deposits`}
            icon="◈" muted={!financials}/>
          <MetricCard label="Cash allocated"
            value={loadingMoney||!financials?'—':money(financials.collected)}
            sub="Payments applied to these invoices, net of recorded reversals" icon="↗" muted={!financials}/>
          <MetricCard label="Outstanding"
            value={loadingMoney||!financials?'—':money(financials.outstanding)}
            sub="Current unpaid balance of these invoices" icon="!" muted={!financials}/>
          <MetricCard label="Collection rate"
            value={loadingMoney||financials?.collection_rate==null?'—':`${financials.collection_rate.toLocaleString('en-KE')}%`}
            sub="Share of net expected covered by cash" icon="%" muted={!financials}/>
        </div>
        {financials && !loadingMoney && <div className="finance-breakdown">
          <span>Receivables + debits <strong>{money(financials.assessed)}</strong></span>
          <span>Credits <strong>{money(financials.credits)}</strong></span>
          <span>Deposit offsets <strong>{money(financials.deposits)}</strong></span>
        </div>}
        <div className="flex flex-wrap items-end justify-between gap-3 mt-5 mb-1">
          <div><h2 className="text-lg font-bold text-[#10211c]">Rent cash flow · {labelMonth(month)}</h2>
            <p className="mt-1 text-xs text-[#737875]">Receipts and deductions by transaction date, before property expenses.</p></div>
          {decision?.can_manage&&<button type="button" className="ghost-button" onClick={()=>navigate('/expenses?month='+month)}>View income and expenses →</button>}
        </div>
        <div className="metric-grid finance-cash-grid">
          <MetricCard label="Gross receipts" value={loadingMoney||!financials?'—':money(financials.cash_received)}
            sub={financials?`${number(financials.receipt_count)} completed receipt(s)`:'Recorded payments'} icon="↗" muted={!financials}/>
          <MetricCard label="Recorded reversals" value={loadingMoney||!financials?'—':money(financials.cash_reversed)}
            sub={financials?`${number(financials.reversal_count)} landlord-recorded deduction(s)`:'Recorded deductions'} icon="↘" muted={!financials}/>
          <MetricCard label="Net cash" value={loadingMoney||!financials?'—':money(financials.cash_net)}
            sub="Gross receipts less recorded reversals" icon="◈" muted={!financials}/>
        </div>
        <div className="dashboard-card finance-arrears-card">
          <div><h2>Portfolio arrears</h2><p>As of {financials?.as_of ?? 'today'} · all unpaid invoices past their due date</p></div>
          <div><small>Overdue balance</small><strong>{loadingMoney||!financials?'—':money(financials.arrears)}</strong></div>
          <div><small>Total outstanding</small><strong>{loadingMoney||!financials?'—':money(financials.total_outstanding)}</strong></div>
          {!!financials?.undated_outstanding && <p className="finance-undated">{money(financials.undated_outstanding)} outstanding has no due date and is excluded from arrears.</p>}
        </div>

      </section>

      <div className="dashboard-columns meridian-property-directory">


        <section className="dashboard-card property-card">
          <div className="card-heading">
            <div><span className="section-kicker">PORTFOLIO</span><h2>Your properties</h2></div>
            <span className="small-count">{loadingPortfolio?'—':number(properties.length)}</span>
          </div>
          <div className="property-list">
            {loadingPortfolio ? <div className="property-skeleton"/> :
              properties.length === 0 ? (
                <div className="empty-state">
                  <span>＋</span><strong>No properties yet</strong>
                  <small>Configured properties will appear here.</small>
                  <button type="button" onClick={() => navigate('/properties')}
                    className="mt-2 text-xs font-bold text-[#1e6a59]">Open properties →</button>
                </div>
              ) : properties.map(property => (
                <button key={property.id} type="button"
                  onClick={() => navigate(`/properties/${property.id}`)}
                  className="property-row w-full cursor-pointer text-left">
                  <div className="property-avatar">{property.name[0]?.toUpperCase() ?? 'P'}</div>
                  <div>
                    <strong>{property.name}</strong>
                    <span>{property.address||property.city||property.county||'Location not added'}</span>
                  </div>
                  <span className="property-arrow">→</span>
                </button>
              ))}
          </div>
        </section>
      </div>
      {canCreate && quickAddKind && <DashboardQuickAddFlow
        key={quickAddKind}
        kind={quickAddKind}
        organizationId={organizationId}
        onClose={() => setQuickAddKind(null)}
        onCreated={() => setPortfolioRevision(v => v + 1)}
      />}
    </div>
  )
}

function MetricCard({label,value,sub,icon,muted=false}:{
  label:string;value:string;sub:string;icon:string;muted?:boolean
}) {
  return <article className={`metric-card ${muted?'muted-metric':''}`}>
    <div className="metric-top"><span>{label}</span><i>{icon}</i></div>
    <strong>{value}</strong><small>{sub}</small>
  </article>
}
