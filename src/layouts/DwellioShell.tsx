import { WorkspaceNotice, useWorkspaceAccess } from '../lib/WorkspaceAccess'
import { Suspense, useEffect, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import mark from '../assets/dwellio-mark.svg'
import WorkspaceIcon from '../components/WorkspaceIcon'
import WorkspaceRecovery from '../components/WorkspaceRecovery'
import PageSkeleton from '../components/loading/PageSkeleton'

type Props = { user: User; organizationId: string }
const navItems = [
  { label: 'Dashboard', icon: 'dashboard', href: '/' },
  { label: 'Properties', icon: 'apartment', href: '/properties' },
  { label: 'Tenants', icon: 'group', href: '/tenants' },
  { label: 'Billing', icon: 'receipt_long', href: '/billing' },
  { label: 'Expenses', icon: 'account_balance_wallet', href: '/expenses' },
  { label: 'Dwellio usage', icon: 'data_usage', href: '/settings/usage' },
  { label: 'Subscription', icon: 'verified', href: '/settings/subscription' },
] as const

export default function DwellioShell({user, organizationId}: Props) {
  const {decision, failed, refresh} = useWorkspaceAccess()
  const navigate = useNavigate()
  const location = useLocation()
  const [organizationName, setOrganizationName] = useState('Your organization')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [now, setNow] = useState(()=>new Date())
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(new Date()),60000)
    return ()=>window.clearInterval(timer)
  },[])
  const timeLabel=new Intl.DateTimeFormat('en-KE',{timeZone:'Africa/Nairobi',weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h12'}).format(now)+' EAT'

  const activeNav = location.pathname.startsWith('/settings/subscription') ? 'Subscription'
    : location.pathname.startsWith('/settings/usage') ? 'Dwellio usage'
    : location.pathname.startsWith('/settings/payments')
    ? 'Payment Settings'
    : location.pathname.startsWith('/expenses') ? 'Expenses'
    : location.pathname.startsWith('/billing') ? 'Billing'
    : location.pathname.startsWith('/properties') ? 'Properties'
    : location.pathname.startsWith('/tenants') ? 'Tenants'
    : 'Dashboard'

  const firstName = user.user_metadata?.full_name?.split(' ')[0] ||
    user.email?.split('@')[0] || 'there'

  useEffect(() => {
    let alive = true
    void supabase.from('organizations').select('name').eq('id', organizationId)
      .maybeSingle()
      .then(({data}) => {
        if (alive && data?.name) setOrganizationName(data.name)
      })
    return () => { alive = false }
  }, [organizationId])

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname, location.search])

  useEffect(() => {
    if (!mobileOpen) return
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') setMobileOpen(false) }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [mobileOpen])

  function go(href: string) {
    setMobileOpen(false)
    navigate(href)
  }

  return (
    <div className="app-shell meridian-shell">
      {mobileOpen && <button
        type="button" aria-label="Close navigation"
        className="mobile-nav-backdrop" onClick={() => setMobileOpen(false)}/>}
      <aside id="workspace-navigation" className={`sidebar ${mobileOpen ? 'mobile-open' : ''}`}>
        <div className="sidebar-brand">
          <img className="brand-mark" src={mark} alt=""/>
          <div className="brand-word">dwellio<span>.</span></div>
          <button type="button" className="mobile-nav-close"
            aria-label="Close menu" onClick={() => setMobileOpen(false)}>×</button>
        </div>

        <div className="workspace-label">WORKSPACE</div>
        <div className="workspace-card">
          <div className="workspace-avatar">{organizationName[0]?.toUpperCase() ?? 'D'}</div>
          <div className="workspace-copy">
            <strong>{organizationName}</strong>
            <span>Landlord workspace</span>
          </div>
        </div>

        <nav className="main-nav" aria-label="Main navigation">
          {navItems.filter(item => item.href !== '/expenses' || decision?.can_manage).map(item => (
            <div className="workspace-nav-group" key={item.label}>{item.href === '/settings/usage' && <div className="workspace-label workspace-admin-label">ADMINISTRATION</div>}<button type="button"
              className={`nav-item ${activeNav === item.label ? 'active' : ''}`}
              aria-current={activeNav === item.label ? "page" : undefined}
              onClick={() => go(item.href)}>
              <WorkspaceIcon name={item.icon} className="nav-icon"/>
              <span>{item.label}</span>
              {activeNav === item.label && <span className="nav-live"/>}
            </button></div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button className={`nav-item ${activeNav === 'Payment Settings'?'active':''}`}
            type="button" aria-current={activeNav === "Payment Settings" ? "page" : undefined} onClick={() => go('/settings/payments')}>
            <WorkspaceIcon name="payments" className="nav-icon"/><span>Payment Settings</span>
          </button>
          <button type="button" className="profile-mini"
            onClick={() => void supabase.auth.signOut()}>
            <div className="avatar">{firstName[0]?.toUpperCase() ?? 'D'}</div>
            <div><strong>{firstName}</strong><span>Sign out</span></div>
            <span>↪</span>
          </button>
        </div>
      </aside>

      <main className="dashboard-main">
        <header className="topbar">
          <button className="mobile-menu-toggle" type="button"
            aria-label="Open navigation" aria-expanded={mobileOpen}
            aria-controls="workspace-navigation" onClick={() => setMobileOpen(true)}><WorkspaceIcon name="menu"/> Menu</button>
          <div className="meridian-breadcrumb">
            <span className="meridian-mobile-word"><img src={mark} alt=""/>dwellio<span>.</span></span>
            <span className="workspace-word">Workspace</span><span className="breadcrumb-slash">/</span>
            <strong>{organizationName}</strong><span className="breadcrumb-slash">/</span><span className="workspace-word">{activeNav}</span>
          </div>
          <div className="topbar-right"><span className="workspace-clock">{timeLabel}</span><span className="meridian-name">{firstName}</span>
            <div className="topbar-avatar" aria-label={`Signed in as ${firstName}`}>
              {firstName[0]?.toUpperCase() ?? 'D'}
            </div>
          </div>
        </header>
        {!decision?<WorkspaceRecovery loading={!failed} retry={refresh} signOut={()=>void supabase.auth.signOut({scope:'local'})}/>:<>
        <WorkspaceNotice/>
        <Suspense fallback={<PageSkeleton variant={activeNav === 'Billing' ? 'billing' : 'dashboard'}/>}>
          <Outlet/>
        </Suspense></>}
      </main>
    </div>
  )
}

