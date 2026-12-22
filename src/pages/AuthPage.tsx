import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'

type Mode = 'login' | 'signup'

export default function AuthPage() {
  const [mode, setMode] = useState<Mode>('login')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  function chooseMode(next: Mode) { setMode(next); setPassword(''); setMessage(''); setError('') }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setMessage(''); setError('')
    try {
      if (mode === 'signup') {
        if (!fullName.trim()) throw new Error('Enter your full name.')
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(), password, options: { data: { full_name: fullName.trim() } },
        })
        if (signUpError) throw signUpError
        if (!data.session) setMessage('If your account was created, check your inbox for the confirmation link, then sign in.')
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (signInError) throw signInError
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Something went wrong.') }
    finally { setBusy(false) }
  }
  return <main className="auth-shell"><section className="auth-card">
    <div className="brand">dwellio<span>.</span></div>
    <p className="muted auth-tagline">Your property. Your home. Simplified.</p>
    <div className="auth-portal-switch" role="group" aria-label="Choose your Dwellio portal">
      <Link to="/login" className="auth-portal-option auth-portal-option-active" aria-current="page"><span className="material-symbols-outlined" aria-hidden="true">apartment</span><span>Landlord / Manager</span></Link>
      <Link to="/tenant/login" className="auth-portal-option"><span className="material-symbols-outlined" aria-hidden="true">home</span><span>Tenant</span></Link>
    </div>
    <p className="eyebrow auth-portal-label">LANDLORD PORTAL</p>
    <h1>{mode === 'login' ? 'Welcome back.' : 'Create your Dwellio account.'}</h1>
    <p className="muted">Manage your properties, units, tenants and rent from one place.</p>
    <form onSubmit={submit} className="form-stack">
      {mode === 'signup' && <label>Full name<input value={fullName} onChange={e => setFullName(e.target.value)} placeholder="Your full name" autoComplete="name" required/></label>}
      <label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required/></label>
      <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={6} required/></label>
      {error && <div className="alert error" role="alert">{error}</div>}
      {message && <div className="alert success" role="status">{message}</div>}
      <button className="primary full" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}</button>
    </form>
    <button className="text-button" type="button" onClick={() => chooseMode(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? "Don't have an account? Create one" : 'Already have an account? Sign in'}</button>
  </section></main>
}
