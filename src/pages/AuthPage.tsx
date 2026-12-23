import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { AuthAlert, AuthHeading, AuthPassword, AuthSubmit, MeridianAuth } from '../components/auth/MeridianAuth'

type Mode = 'login' | 'signup' | 'confirm'
type FormError = { message: string; field?: 'email' | 'password' | 'credentials' | 'name' }

function describeError(caught: unknown, mode: Mode): FormError {
  const code = caught && typeof caught === 'object' && 'code' in caught ? caught.code : undefined
  const message = caught instanceof Error ? caught.message : ''
  if (mode === 'login' && (code === 'invalid_credentials' || message === 'Invalid login credentials')) return {message:'Email or password did not match. Check your details and try again.',field:'credentials'}
  if (mode === 'login' && (code === 'email_not_confirmed' || message === 'Email not confirmed')) return {message:'Confirm your email before signing in. Check your inbox for the confirmation link.'}
  if (mode === 'signup' && (code === 'user_already_exists' || code === 'email_exists' || message === 'User already registered')) return {message:'An account with this email already exists. Sign in or use another email address.',field:'email'}
  if (code === 'weak_password') return {message:'Choose a stronger password and try again.',field:'password'}
  return {message:caught instanceof Error ? caught.message : 'Something went wrong. Please try again.'}
}

export default function AuthPage() {
  const [mode, setMode] = useState<Mode>('login')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FormError | null>(null)

  function chooseMode(next: Mode) { setMode(next); setPassword(''); setError(null) }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || mode === 'confirm') return
    if (mode === 'signup' && !fullName.trim()) { setError({message:'Enter your full name.',field:'name'}); return }
    setBusy(true); setError(null)
    try {
      if (mode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(), password, options: { data: { full_name: fullName.trim() } },
        })
        if (signUpError) throw signUpError
        if (!data.session) chooseMode('confirm')
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (signInError) throw signInError
      }
    } catch (caught) { setError(describeError(caught, mode)) }
    finally { setBusy(false) }
  }

  if (mode === 'confirm') return <MeridianAuth portal="landlord" hideMobileSwitch>
    <section className="meridian-auth-panel" aria-label="Email confirmation">
      <span className="meridian-auth-status-icon"><svg className="meridian-auth-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/></svg></span>
      <AuthHeading title="Check your email">If a confirmation link was sent to <strong>{email.trim()}</strong>, open it to activate your landlord account.</AuthHeading>
      <button className="meridian-auth-primary" type="button" onClick={()=>chooseMode('login')}>Back to sign in</button>
    </section>
  </MeridianAuth>

  const signup = mode === 'signup'
  const emailInvalid = error?.field === 'email' || error?.field === 'credentials'
  const passwordInvalid = error?.field === 'password' || error?.field === 'credentials'
  return <MeridianAuth portal="landlord" busy={busy}>
    <AuthHeading title={signup ? 'Create landlord account' : 'Welcome back'} compact={!signup}>
      {signup ? 'Set up your manager login first. You can add properties next.' : 'Sign in to manage your properties and rent ledger.'}
    </AuthHeading>
    {error && <AuthAlert id="landlord-auth-error">{error.message}</AuthAlert>}
    <form onSubmit={submit} className="meridian-auth-form" aria-busy={busy}>
      {signup && <label className="meridian-auth-field">Full name<input value={fullName} onChange={e => {setFullName(e.target.value);setError(null)}} placeholder="Your full name" autoComplete="name" disabled={busy} aria-invalid={error?.field === 'name'} aria-describedby={error?.field === 'name' ? 'landlord-auth-error' : undefined} required/></label>}
      <label className="meridian-auth-field">Email<input type="email" value={email} onChange={e => {setEmail(e.target.value);setError(null)}} placeholder="you@example.com" autoComplete="email" disabled={busy} required aria-invalid={emailInvalid} aria-describedby={emailInvalid ? 'landlord-auth-error' : undefined}/></label>
      <AuthPassword key={mode} label="Password" value={password} onChange={e => {setPassword(e.target.value);setError(null)}} placeholder={signup ? 'Create a password' : 'Enter your password'} autoComplete={signup ? 'new-password' : 'current-password'} minLength={6} required disabled={busy} aria-invalid={passwordInvalid} aria-describedby={passwordInvalid ? 'landlord-auth-error' : undefined} hint={signup ? 'Minimum 6 characters' : undefined}/>
      <AuthSubmit busy={busy}>{busy ? signup ? 'Creating account…' : 'Signing in…' : signup ? 'Create account' : 'Sign in'}</AuthSubmit>
    </form>
    {!busy && <div className="meridian-auth-links"><span>{signup ? 'Already have an account?' : 'New to Dwellio?'}</span>
      <button type="button" onClick={()=>chooseMode(signup ? 'login' : 'signup')}>{signup ? 'Sign in' : 'Create account'}</button>
    </div>}
  </MeridianAuth>
}
