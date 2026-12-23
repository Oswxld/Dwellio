import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { AuthAlert, AuthHeading, AuthPassword, AuthRestoring, AuthSubmit, MeridianAuth } from '../../components/auth/MeridianAuth'
import {
  changeTenantPassword, clearTenantSession, hasTenantSession, loginTenant, logoutTenant,
  onTenantSessionInvalidated, restoreTenantSession, TenantRequestError, validNewTenantPassword,
  type TenantSession,
} from '../../lib/tenantSession'
import TenantPortal from './TenantPortal'

function TenantAuthCard({ children, busy = false }: { children: React.ReactNode; busy?: boolean }) {
  return <MeridianAuth portal="tenant" busy={busy}>{children}</MeridianAuth>
}

function errorMessage(error: unknown) {
  if (error instanceof TenantRequestError && error.status === 429)
    return 'Too many attempts. Wait before trying again. If access remains locked, ask your manager to reset your login.'
  return error instanceof Error ? error.message : 'Unable to complete your request.'
}

function TenantLogin({ onLogin }: { onLogin: (session: TenantSession) => void }) {
  const [step, setStep] = useState<'organization' | 'credentials'>('organization')
  const [organizationCode, setOrganizationCode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (step === 'organization') {
      if (!organizationCode.trim()) { setError('Enter your organization code.'); return }
      setError(''); setStep('credentials'); return
    }
    setBusy(true)
    setError('')
    try { onLogin(await loginTenant(organizationCode, username, password)); setPassword('') }
    catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <TenantAuthCard busy={busy}>
    {step === 'organization' ? <>
      <AuthHeading title="Enter organisation code">Use the code shared by your landlord or property manager.</AuthHeading>
      {error && <AuthAlert>{error}</AuthAlert>}
      <form key="organization" className="meridian-auth-form" onSubmit={event => void submit(event)}>
        <label className="meridian-auth-field">Organization code<input required autoCapitalize="none" autoComplete="off" spellCheck={false} value={organizationCode} onChange={e => {setOrganizationCode(e.target.value);setError('')}} placeholder="e.g. skl-plaza" maxLength={120}/></label>
        <AuthSubmit>Continue to tenant portal</AuthSubmit>
      </form>
    </> : <>
      <AuthHeading title="Welcome home.">Sign in with the login details given by your property manager.</AuthHeading>
      <div className="meridian-auth-code-summary">
        <div><small>Organization code</small><strong>{organizationCode.trim()}</strong></div>
        <button type="button" className="meridian-auth-text" disabled={busy} onClick={()=>{setStep('organization');setPassword('');setError('')}}>Change</button>
      </div>
      {error && <AuthAlert>{error}</AuthAlert>}
      <form key="credentials" className="meridian-auth-form" onSubmit={event => void submit(event)} aria-busy={busy}>
        <label className="meridian-auth-field">Username<input required autoCapitalize="none" autoComplete="username" spellCheck={false} value={username} onChange={e => {setUsername(e.target.value);setError('')}} placeholder="Your tenant username" maxLength={64} disabled={busy}/></label>
        <AuthPassword label="Password or PIN" required autoComplete="current-password" minLength={4} maxLength={512} value={password} onChange={e => {setPassword(e.target.value);setError('')}} disabled={busy}/>
        <AuthSubmit busy={busy}>{busy ? 'Signing in…' : 'Sign in'}</AuthSubmit>
      </form>
    </>}
    <p className="meridian-auth-help">Forgot your login details? Ask your property manager to reset your tenant login.</p>
  </TenantAuthCard>
}

export function TenantPasswordForm({ required, onChanged, onCancel }: {
  required: boolean; onChanged: (session: TenantSession) => void; onCancel?: () => void
}) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setError('')
    if (!validNewTenantPassword(newPassword)) { setError('Use at least 4 characters.'); return }
    if (newPassword !== confirmation) { setError('Passwords or PINs do not match.'); return }
    if (newPassword === currentPassword) { setError('Choose a different password or PIN.'); return }
    setBusy(true)
    try {
      const session = await changeTenantPassword(currentPassword,newPassword)
      setCurrentPassword(''); setNewPassword(''); setConfirmation('')
      onChanged(session)
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <form className="meridian-auth-form" onSubmit={e => void submit(e)} aria-busy={busy}>
    <AuthPassword label={required ? 'Temporary password' : 'Current password or PIN'} value={currentPassword} required autoComplete="current-password" onChange={e => setCurrentPassword(e.target.value)} disabled={busy}/>
    <AuthPassword label="New password or PIN" value={newPassword} required minLength={4} maxLength={512} autoComplete="new-password" onChange={e => setNewPassword(e.target.value)} disabled={busy}/>
    <AuthPassword label="Confirm new password or PIN" value={confirmation} required minLength={4} maxLength={512} autoComplete="new-password" onChange={e => setConfirmation(e.target.value)} disabled={busy}/>
    <p className="meridian-auth-help">At least 4 characters. A longer password is safer; avoid common PINs like 1234.</p>
    {error && <AuthAlert>{error}</AuthAlert>}
    <AuthSubmit busy={busy}>{busy ? 'Saving…' : 'Save password or PIN'}</AuthSubmit>
    {onCancel && <button className="meridian-auth-text" type="button" disabled={busy} onClick={onCancel}>Cancel</button>}
  </form>
}

export default function ManagedTenantGate() {
  const [session, setSession] = useState<TenantSession | null>(null)
  const [loading, setLoading] = useState(hasTenantSession)
  const [error, setError] = useState('')
  const [recheck, setRecheck] = useState(0)
  const [changeOpen, setChangeOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const location = useLocation()
  useEffect(() => onTenantSessionInvalidated(() => { setSession(null); setLoading(false); setError(''); setChangeOpen(false) }), [])
  useEffect(() => {
    let live = true
    if (!hasTenantSession()) { setLoading(false); return }
    setLoading(true)
    restoreTenantSession().then(value => { if (live) { setSession(value); setError('') } })
      .catch(err => { if (live && hasTenantSession()) setError(errorMessage(err)) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [recheck])
  // Revalidate on return to the tab, and periodically while showing private data.
  useEffect(() => {
    if (!session) return
    let live = true
    let checking = false
    const verify = async () => {
      if (checking || !hasTenantSession()) return
      if (Date.parse(session.expires_at) <= Date.now()) { clearTenantSession(); return }
      checking = true
      try { const value = await restoreTenantSession(); if (live) setSession(value) }
      catch { /* invalid-token responses clear the session; network errors don't invent a logout */ }
      finally { checking = false }
    }
    const timer = window.setInterval(() => void verify(), 30000)
    const visibility = () => { if (document.visibilityState === 'visible') void verify() }
    document.addEventListener('visibilitychange', visibility)
    return () => { live = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', visibility) }
  }, [session?.tenant_id, session?.expires_at])
  async function signOut() {
    if (signingOut) return
    setSigningOut(true)
    try { await logoutTenant() } catch { /* local token is cleared even if offline */ }
    finally { setSigningOut(false) }
  }
  if (loading || signingOut) return <AuthRestoring description="Checking your tenant session." onSwitch={()=>void signOut()} switching={signingOut}/>
  if (error && !session) return <TenantAuthCard><AuthHeading title="Could not restore login."/><AuthAlert>{error}</AuthAlert><button className="meridian-auth-primary" onClick={() => setRecheck(n => n + 1)}>Retry</button><button className="meridian-auth-text" onClick={() => void signOut()}>Sign in again</button></TenantAuthCard>
  if (!session) return <TenantLogin onLogin={setSession}/>
  if (session.must_change_password) return <TenantAuthCard><AuthHeading title="Choose your password or PIN.">Change the temporary password before opening your tenant account.</AuthHeading><TenantPasswordForm required onChanged={setSession}/><button className="meridian-auth-text" onClick={() => void signOut()}>Sign out</button></TenantAuthCard>
  if (changeOpen) return <TenantAuthCard><AuthHeading title="Change your password or PIN."/><TenantPasswordForm required={false} onChanged={value => { setSession(value); setChangeOpen(false) }} onCancel={() => setChangeOpen(false)}/></TenantAuthCard>
  if (location.pathname === '/tenant/login') return <Navigate to="/tenant" replace/>
  return <TenantPortal key={session.tenant_id} session={session} onPasswordChange={() => setChangeOpen(true)} onSignOut={() => void signOut()}/>
}

