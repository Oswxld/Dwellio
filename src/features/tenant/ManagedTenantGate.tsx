import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import {
  changeTenantPassword, clearTenantSession, hasTenantSession, loginTenant, logoutTenant,
  onTenantSessionInvalidated, restoreTenantSession, TenantRequestError, validNewTenantPassword,
  type TenantSession,
} from '../../lib/tenantSession'
import TenantPortal from './TenantPortal'

function TenantAuthCard({ children }: { children: React.ReactNode }) {
  return <main className="auth-shell"><section className="auth-card">
    <div className="brand">dwellio<span>.</span></div>
    <div className="auth-portal-switch" role="group" aria-label="Choose your Dwellio portal">
      <Link to="/login" className="auth-portal-option"><span className="material-symbols-outlined" aria-hidden="true">apartment</span><span>Landlord / Manager</span></Link>
      <Link to="/tenant/login" className="auth-portal-option auth-portal-option-active" aria-current="page"><span className="material-symbols-outlined" aria-hidden="true">home</span><span>Tenant</span></Link>
    </div>
    <p className="eyebrow auth-portal-label">TENANT PORTAL</p>
    {children}
  </section></main>
}

function errorMessage(error: unknown) {
  if (error instanceof TenantRequestError && error.status === 429)
    return 'Too many attempts. Wait before trying again. If access remains locked, ask your manager to reset your login.'
  return error instanceof Error ? error.message : 'Unable to complete your request.'
}

function TenantLogin({ onLogin }: { onLogin: (session: TenantSession) => void }) {
  const [organizationCode, setOrganizationCode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try { onLogin(await loginTenant(organizationCode, username, password)); setPassword('') }
    catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <TenantAuthCard>
    <h1>Welcome home.</h1>
    <p className="muted">Sign in with the login details given by your property manager.</p>
    <form className="form-stack" onSubmit={event => void submit(event)}>
      <label>Organization code<input required autoCapitalize="none" autoComplete="off" spellCheck={false} value={organizationCode} onChange={e => setOrganizationCode(e.target.value)} placeholder="skl-plaza" maxLength={120}/></label>
      <label>Username<input required autoCapitalize="none" autoComplete="username" spellCheck={false} value={username} onChange={e => setUsername(e.target.value)} placeholder="Your tenant username" maxLength={64}/></label>
      <label>Password or PIN<input required type="password" autoComplete="current-password" minLength={4} maxLength={512} value={password} onChange={e => setPassword(e.target.value)}/></label>
      {error && <div className="alert error" role="alert">{error}</div>}
      <button className="primary full" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
    <p className="auth-portal-help">Forgot your username, organization code or password? Ask your property manager to reset your tenant login.</p>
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
  return <form className="form-stack" onSubmit={e => void submit(e)}>
    <label>{required ? 'Temporary password' : 'Current password or PIN'}<input type="password" value={currentPassword} required autoComplete="current-password" onChange={e => setCurrentPassword(e.target.value)}/></label>
    <label>New password or PIN<input type="password" value={newPassword} required minLength={4} maxLength={512} autoComplete="new-password" onChange={e => setNewPassword(e.target.value)}/></label>
    <label>Confirm new password or PIN<input type="password" value={confirmation} required minLength={4} maxLength={512} autoComplete="new-password" onChange={e => setConfirmation(e.target.value)}/></label>
    <p className="muted">At least 4 characters. A longer password is safer; avoid common PINs like 1234.</p>
    {error && <div className="alert error" role="alert">{error}</div>}
    <button type="submit" className="primary full" disabled={busy}>{busy ? 'Saving…' : 'Save password or PIN'}</button>
    {onCancel && <button className="text-button" type="button" disabled={busy} onClick={onCancel}>Cancel</button>}
  </form>
}

export default function ManagedTenantGate() {
  const [session, setSession] = useState<TenantSession | null>(null)
  const [loading, setLoading] = useState(hasTenantSession)
  const [error, setError] = useState('')
  const [recheck, setRecheck] = useState(0)
  const [changeOpen, setChangeOpen] = useState(false)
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
  async function signOut() { try { await logoutTenant() } catch { /* local token is cleared even if offline */ } }
  if (loading) return <div className="center-screen"><div className="spinner"/></div>
  if (error && !session) return <TenantAuthCard><h1>Could not restore login.</h1><p role="alert">{error}</p><button className="primary full" onClick={() => setRecheck(n => n + 1)}>Retry</button><button className="text-button" onClick={() => void signOut()}>Sign in again</button></TenantAuthCard>
  if (!session) return <TenantLogin onLogin={setSession}/>
  if (session.must_change_password) return <TenantAuthCard><h1>Choose your password or PIN.</h1><p className="muted">Change the temporary password before opening your tenant account.</p><TenantPasswordForm required onChanged={setSession}/><button className="text-button" onClick={() => void signOut()}>Sign out</button></TenantAuthCard>
  if (changeOpen) return <TenantAuthCard><h1>Change your password or PIN.</h1><TenantPasswordForm required={false} onChanged={value => { setSession(value); setChangeOpen(false) }} onCancel={() => setChangeOpen(false)}/></TenantAuthCard>
  if (location.pathname === '/tenant/login') return <Navigate to="/tenant" replace/>
  return <TenantPortal key={session.tenant_id} session={session} onPasswordChange={() => setChangeOpen(true)} onSignOut={() => void signOut()}/>
}
