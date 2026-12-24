import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
} from 'react'

import type {
  Session,
  User,
} from '@supabase/supabase-js'

import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom'

import { CreationGate, WorkspaceAccessProvider } from './lib/WorkspaceAccess'
import { supabase } from './lib/supabase'

import WorkspaceRecovery from './components/WorkspaceRecovery'
import DwellioShell
  from './layouts/DwellioShell'
import ManagedTenantGate from './features/tenant/ManagedTenantGate'

import AuthPage from './pages/AuthPage'
import { AuthRestoring } from './components/auth/MeridianAuth'
import PaymentOperationsPage from './pages/PaymentOperationsPage'
import OnboardingPage from './pages/OnboardingPage'
import TenantOnboardingPage
  from './pages/TenantOnboardingPage'

const MeridianAdminPage = lazy(() => import('./pages/MeridianAdminPage'))

const DashboardPage = lazy(
  () => import('./pages/DashboardPage'),
)

const AnnualCashPage = lazy(() => import('./pages/AnnualCashPage'))
const ExpensesPage = lazy(() => import('./pages/ExpensesPage'))
const BillingPage = lazy(
  () => import('./pages/BillingPage'),
)

const PropertiesPage = lazy(
  () => import('./pages/PropertiesPage'),
)

const TenantsPage = lazy(
  () => import('./pages/TenantsPage'),
)

const PropertyDetailsPage = lazy(
  () => import('./pages/PropertyDetailsPage'),
)

const MpesaSettingsPage = lazy(
  () => import('./pages/MpesaSettingsPage'),
)

const UsageBillingPage = lazy(() => import('./pages/UsageBillingPage'))
const SubscriptionPage = lazy(() => import('./pages/SubscriptionPage'))

export default function App() {
  const location = useLocation()
  if (location.pathname === '/tenant' || location.pathname.startsWith('/tenant/')) {
    return <Routes><Route path="/tenant/*" element={<ManagedTenantGate/>}/></Routes>
  }
  return <LandlordApp/>
}

function LandlordApp() {
  const navigate = useNavigate()

  const [session, setSession] =
    useState<Session | null>(null)

  const [user, setUser] =
    useState<User | null>(null)

  const [loading, setLoading] =
    useState(true)

  const [contextError, setContextError] = useState(false)

  const [hasOrganization, setHasOrganization] =
    useState(false)

  const contextRequestId = useRef(0)
  const authUserId = useRef<string | null>(null)
  const [switchingAccount, setSwitchingAccount] = useState(false)
  const [switchAccountError, setSwitchAccountError] = useState('')

  const [setupCompleted, setSetupCompleted] =
    useState(false)

  const [organizationId, setOrganizationId] =
    useState<string | null>(null)

  async function loadContext(currentUser: User) {
    const requestId = ++contextRequestId.current
    setLoading(true)
    setContextError(false)

    try {
      const membershipResult = await supabase
        .from('organization_members')
        .select('organization_id, organizations!inner(id, name, setup_completed)')
        .eq('user_id', currentUser.id)
        .eq('status', 'active')
        .in('role', ['owner','admin','manager','staff'])
        .limit(1)
        .abortSignal(AbortSignal.timeout(15000))
        .maybeSingle()

      if (requestId !== contextRequestId.current) return

      if (membershipResult.error) {
        throw membershipResult.error
      }

      const membership = membershipResult.data
      const organization = Array.isArray(membership?.organizations)
        ? membership.organizations[0]
        : membership?.organizations

      if (membership && (!organization || !membership.organization_id)) throw new Error('Incomplete organization membership response')
      setHasOrganization(Boolean(membership))
      setOrganizationId(membership?.organization_id ?? null)
      setSetupCompleted(organization?.setup_completed === true)

    } catch (caught) {
      if (requestId !== contextRequestId.current) return
      console.error('[Auth] Could not load landlord account context:', caught)
      setContextError(true)
      setHasOrganization(false)
      setOrganizationId(null)
      setSetupCompleted(false)
    } finally {
      if (requestId === contextRequestId.current) setLoading(false)
    }
  }

  useEffect(() => {
    let mounted = true
    const pendingTimers: ReturnType<typeof setTimeout>[] = []

    function applySession(nextSession: Session | null) {
      if (!mounted) return
      authUserId.current = nextSession?.user.id ?? null
      setSession(nextSession)
      setUser(nextSession?.user ?? null)

      if (nextSession?.user) {
        setLoading(true)
        // Supabase advises deferring other auth-dependent requests from the
        // auth-state callback to avoid holding its internal auth lock.
        const timer = setTimeout(() => {
          if (mounted && authUserId.current === nextSession.user.id) void loadContext(nextSession.user)
        }, 0)
        pendingTimers.push(timer)
      } else {
        contextRequestId.current += 1
        setLoading(false)
        setContextError(false)
        setHasOrganization(false)
        setSetupCompleted(false)
        setOrganizationId(null)
      }
    }

    void supabase.auth.getSession()
      .then(({ data }) => applySession(data.session))
      .catch((error: unknown) => {
        if (!mounted) return
        console.error('[Auth] Could not restore session:', error)
        setLoading(false)
      })

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => applySession(nextSession),
    )

    return () => {
      mounted = false
      pendingTimers.forEach(clearTimeout)
      contextRequestId.current += 1
      listener.subscription.unsubscribe()
    }
  }, [])

  async function switchAccount() {
    if (switchingAccount) return
    setSwitchingAccount(true)
    setSwitchAccountError('')
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) throw error
      authUserId.current = null
      contextRequestId.current += 1
      setSession(null)
      setUser(null)
      setHasOrganization(false)
      setOrganizationId(null)
      setSetupCompleted(false)
      setLoading(false)
    } catch {
      setSwitchAccountError('Could not sign out. Please try again.')
    } finally { setSwitchingAccount(false) }
  }

  if (loading || switchingAccount || (switchAccountError && user)) {
    return <AuthRestoring
      description={user?.email ? `Signing in as ${user.email}` : undefined}
      onSwitch={user ? () => void switchAccount() : undefined}
      onContinue={switchAccountError && user ? () => setSwitchAccountError('') : undefined}
      switching={switchingAccount}
      error={switchAccountError}
    />
  }

  if (
    !session ||
    !user
  ) {
    return <AuthPage />
  }

  // Operator access is independently checked by the server; no landlord
  // organisation membership is required for Meridian payment operations.
  if (window.location.pathname === '/ops/meridian') return (
    <Suspense fallback={<div className="center-screen">Opening Meridian…</div>}>
      <MeridianAdminPage key={user.id}/>
    </Suspense>
  )
  if (window.location.pathname === '/ops/payment-destinations') return <PaymentOperationsPage />

  if (contextError) return <WorkspaceRecovery standalone retry={() => void loadContext(user)} signOut={() => void switchAccount()}/>

  if (
    !hasOrganization ||
    !setupCompleted ||
    !organizationId
  ) {
    return (
      <OnboardingPage
        key={user.id}
        user={user}
        onComplete={
          () =>
            loadContext(user)
        }
      />
    )
  }

  return (
    <WorkspaceAccessProvider key={organizationId} organizationId={organizationId}>
    <Routes>
      <Route
        path="/tenants/new"
        element={
          <CreationGate><TenantOnboardingPage
            organizationId={organizationId}
            onCancel={() => navigate('/tenants')}
            onComplete={() => navigate('/tenants')}
          /></CreationGate>
        }
      />

      <Route
        element={
          <DwellioShell
            user={user}
            organizationId={organizationId}
          />
        }
      >
        <Route
          index
          element={
            <DashboardPage
              user={user}
              organizationId={organizationId}
            />
          }
        />

        <Route
          path="billing"
          element={<BillingPage />}
        />

        <Route
          path="tenants"
          element={<TenantsPage organizationId={organizationId} />}
        />

        <Route
          path="tenants/:tenantId"
          element={<TenantsPage organizationId={organizationId} />}
        />

        <Route
          path="properties"
          element={<PropertiesPage organizationId={organizationId} />}
        />

        <Route
          path="properties/:propertyId"
          element={<PropertyDetailsPage organizationId={organizationId} />}
        />

        <Route path="expenses/annual" element={<AnnualCashPage key={organizationId} organizationId={organizationId} />} />
        <Route path="expenses" element={<ExpensesPage key={organizationId} organizationId={organizationId} />} />
        <Route path="settings/subscription" element={<SubscriptionPage key={organizationId} organizationId={organizationId} />} />
        <Route path="settings/usage" element={<UsageBillingPage key={organizationId} organizationId={organizationId} />} />

        <Route
          path="settings/payments"
          element={<MpesaSettingsPage organizationId={organizationId} />}
        />

        <Route
          path="*"
          element={
            <Navigate
              to="/"
              replace
            />
          }
        />
      </Route>
    </Routes>
    </WorkspaceAccessProvider>
  )
}


