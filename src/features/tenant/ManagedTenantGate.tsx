import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { AuthAlert, AuthHeading, AuthPassword, AuthRestoring, AuthSubmit, MeridianAuth } from '../../components/auth/MeridianAuth'
import { SecurityIcon, TenantAuthNotice, TenantSecurityFrame } from '../../components/auth/TenantSecurityFrame'
import {
  changeTenantPassword, clearTenantSession, hasTenantSession, loginTenant, logoutTenant,
  onTenantSessionInvalidated, restoreTenantSession, TenantRequestError, validNewTenantPassword,
  type TenantSession,
} from '../../lib/tenantSession'
import TenantPortal from './TenantPortal'

function errorMessage(error: unknown) {
  if (error instanceof TenantRequestError && error.status === 429)
    return 'Too many attempts. Wait before trying again. If access remains locked, ask your manager to reset your login.'
  return error instanceof Error ? error.message : 'Unable to complete your request.'
}

function TenantLogin({ onLogin, expired }: { onLogin: (session: TenantSession) => void; expired: boolean }) {
  const [step, setStep] = useState<'organization' | 'credentials'>(expired ? 'credentials' : 'organization')
  const [organizationCode, setOrganizationCode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!organizationCode.trim()) { setError('Enter your organization code.'); return }
    if (step === 'organization') { setError(''); setStep('credentials'); return }
    setBusy(true); setError('')
    try { onLogin(await loginTenant(organizationCode, username, password)); setPassword('') }
    catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  const codeField = <label className="meridian-auth-field">Organization code<input required autoCapitalize="none" autoComplete="organization" spellCheck={false} value={organizationCode} onChange={e => {setOrganizationCode(e.target.value);setError('')}} placeholder="e.g. skl-homes" maxLength={120} disabled={busy}/></label>
  return <MeridianAuth portal="tenant" busy={busy} tenantCredentials={step==='credentials'} expired={expired}>
    {expired && <TenantAuthNotice tone="warning" title="Your session expired">Sign in again to continue using your tenant account.</TenantAuthNotice>}
    {step === 'organization' ? <>
      <AuthHeading title="Enter organisation code">Use the code shared by your landlord or property manager.</AuthHeading>
      {error && <AuthAlert>{error}</AuthAlert>}
      <form key="organization" className="meridian-auth-form" onSubmit={event => void submit(event)}>
        {codeField}
        <AuthSubmit>Continue to tenant portal</AuthSubmit>
      </form>
    </> : <>
      <AuthHeading title="Welcome home">Enter the details shared by your property manager.</AuthHeading>
      {error && <AuthAlert>{error}</AuthAlert>}
      <form key="credentials" className="meridian-auth-form" onSubmit={event => void submit(event)} aria-busy={busy}>
        {codeField}
        <label className="meridian-auth-field">Username<input required autoCapitalize="none" autoComplete="username" spellCheck={false} value={username} onChange={e => {setUsername(e.target.value);setError('')}} placeholder="Your tenant username" maxLength={64} disabled={busy}/></label>
        <AuthPassword label="Password or PIN" visibilityLabel="password or PIN" placeholder="Enter password or 4-digit PIN" required autoComplete="current-password" minLength={4} maxLength={512} value={password} onChange={e => {setPassword(e.target.value);setError('')}} disabled={busy}/>
        <AuthSubmit busy={busy}>{busy ? 'Signing in…' : 'Sign in'}</AuthSubmit>
      </form>
    </>}
    <div className="tenant-auth-help-panel"><SecurityIcon name="help"/><p>Forgot your organisation code, username, or password? Ask your property manager to share or reset them.</p></div>
  </MeridianAuth>
}

export function TenantPasswordForm({ required, onChanged, onCancel, onSignOut }: {
  required: boolean; onChanged: (session: TenantSession) => void; onCancel?: () => void; onSignOut?: () => void
}) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [mismatch, setMismatch] = useState(false)
  const [wrongCurrent, setWrongCurrent] = useState(false)
  const [busy, setBusy] = useState(false)
  function clearError() { setError('');setMismatch(false);setWrongCurrent(false) }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    clearError()
    if (!validNewTenantPassword(newPassword)) { setError('Use at least 4 characters.'); return }
    if (newPassword !== confirmation) {
      setMismatch(true);setError('New password or PIN and confirmation do not match. Re-enter both fields to continue.'); return
    }
    if (newPassword === currentPassword) { setError('Choose a different password or PIN.'); return }
    setBusy(true)
    try {
      const session = await changeTenantPassword(currentPassword,newPassword)
      setCurrentPassword(''); setNewPassword(''); setConfirmation('')
      onChanged(session)
    } catch (err) {
      setWrongCurrent(err instanceof TenantRequestError && err.status===401 && err.message==='Invalid current password')
      setError(errorMessage(err))
    } finally { setBusy(false) }
  }
  const title = required ? 'Choose your password or PIN.' : 'Change password or PIN'
  return <TenantSecurityFrame locked={required} back={!required && <button type="button" className="tenant-security-back" disabled={busy} onClick={onCancel}><SecurityIcon name="arrow_back"/>Back to Profile</button>}>
    <section className="tenant-security-card" aria-label={title}>
      <AuthHeading title={title}>{required ? 'Your property manager gave you a temporary password. Replace it now before opening your resident home.' : 'Confirm your current password or PIN, then enter a 4-digit PIN or longer password.'}</AuthHeading>
      {error && <AuthAlert id="tenant-password-error">{error}</AuthAlert>}
      <form className="meridian-auth-form" onSubmit={e => void submit(e)} aria-busy={busy}>
        <AuthPassword label={required ? 'Temporary password' : 'Current password or PIN'} visibilityLabel={required ? 'temporary password':'current password or PIN'} placeholder={required ? 'Enter temporary password':'Enter current password or PIN'} value={currentPassword} required autoComplete="current-password" onChange={e => {setCurrentPassword(e.target.value);clearError()}} disabled={busy} aria-invalid={wrongCurrent} aria-describedby={wrongCurrent?'tenant-password-error':undefined}/>
        <AuthPassword label="New password or PIN" visibilityLabel="new password or PIN" placeholder="4 digits or longer password" value={newPassword} required minLength={4} maxLength={512} autoComplete="new-password" onChange={e => {setNewPassword(e.target.value);clearError()}} disabled={busy} hint="Use at least 4 characters. Avoid common PINs." aria-describedby={mismatch?'tenant-password-error':undefined}/>
        <AuthPassword label="Confirm new password or PIN" visibilityLabel="confirmation" placeholder="Re-enter new password or PIN" value={confirmation} required minLength={4} maxLength={512} autoComplete="new-password" onChange={e => {setConfirmation(e.target.value);clearError()}} disabled={busy} aria-invalid={mismatch} fieldError={mismatch?'Confirmation does not match.':undefined} aria-describedby={mismatch?'tenant-password-error':undefined}/>
        <div className="tenant-security-actions">
          <button className="meridian-auth-secondary" type="button" disabled={busy} onClick={required ? onSignOut : onCancel}>{required ? 'Sign out' : 'Cancel'}</button>
          <AuthSubmit busy={busy}>{busy ? 'Saving…' : required ? 'Save' : 'Save changes'}</AuthSubmit>
        </div>
      </form>
    </section>
  </TenantSecurityFrame>
}

export default function ManagedTenantGate() {
  const [session, setSession] = useState<TenantSession | null>(null)
  const [loading, setLoading] = useState(hasTenantSession)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const [recheck, setRecheck] = useState(0)
  const [changeOpen, setChangeOpen] = useState(false)
  const [passwordUpdated, setPasswordUpdated] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => onTenantSessionInvalidated(reason => {
    setSession(null);setLoading(false);setError('');setChangeOpen(false);setPasswordUpdated(false);setExpired(reason==='expired')
  }), [])
  useEffect(() => {
    let live = true
    if (!hasTenantSession()) { setLoading(false); return }
    setLoading(true)
    restoreTenantSession().then(value => { if (live) { setSession(value); setError('');setExpired(false) } })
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
      if (!live || !hasTenantSession()) return
      if (Date.parse(session.expires_at) <= Date.now()) { clearTenantSession('expired'); return }
      if (checking) return
      checking = true
      try { const value = await restoreTenantSession(); if (live) setSession(value) }
      catch { /* invalid-token responses clear the session; network errors don't invent a logout */ }
      finally { checking = false }
    }
    const timer = window.setInterval(() => void verify(), 30000)
    const remaining = Date.parse(session.expires_at)-Date.now()
    const expiryTimer = remaining<=2147483647 ? window.setTimeout(()=>void verify(),Math.max(0,remaining)) : undefined
    const visibility = () => { if (document.visibilityState === 'visible') void verify() }
    document.addEventListener('visibilitychange', visibility)
    return () => { live = false; window.clearInterval(timer);window.clearTimeout(expiryTimer); document.removeEventListener('visibilitychange', visibility) }
  }, [session?.tenant_id, session?.expires_at])
  useEffect(() => {
    if (location.pathname !== '/tenant/profile') setPasswordUpdated(false)
  }, [location.pathname])
  async function signOut() {
    if (signingOut) return
    setSigningOut(true)
    try { await logoutTenant() } catch { /* local token is cleared even if offline */ }
    finally { setSigningOut(false) }
  }
  function closeChange() { setChangeOpen(false); navigate('/tenant/profile', {replace:true}) }

  if (loading || signingOut) return <AuthRestoring description="Checking your tenant session." onSwitch={()=>void signOut()} switching={signingOut}/>
  if (error && !session) return <TenantSecurityFrame recovery>
    <section className="tenant-security-card" aria-label="Login recovery">
      <span className="meridian-auth-status-icon tenant-recovery-icon"><SecurityIcon name="wifi_off"/></span>
      <AuthHeading title="Could not restore login">We could not verify your saved resident session. Check your connection and try again, or sign in with your details.</AuthHeading>
      <button type="button" className="meridian-auth-primary" onClick={() => setRecheck(n => n + 1)}>Retry</button>
      <button type="button" className="meridian-auth-secondary" onClick={() => void signOut()}>Sign in again</button>
    </section>
  </TenantSecurityFrame>
  if (!session) return <TenantLogin key={expired?'expired':'login'} expired={expired} onLogin={value=>{setSession(value);setExpired(false)}}/>
  if (session.must_change_password) return <TenantPasswordForm key="required" required onChanged={setSession} onSignOut={()=>void signOut()}/>
  if (changeOpen) return <TenantPasswordForm key="change" required={false} onChanged={value => {setSession(value);setPasswordUpdated(true);closeChange()}} onCancel={closeChange}/>
  if (location.pathname === '/tenant/login') return <Navigate to="/tenant" replace/>
  return <TenantPortal key={session.tenant_id} session={session} passwordUpdated={passwordUpdated} onPasswordChange={() => {setPasswordUpdated(false);setChangeOpen(true)}} onSignOut={() => void signOut()}/>
}
