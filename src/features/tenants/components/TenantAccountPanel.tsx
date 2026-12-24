import { useEffect, useState } from 'react'
import {
  getTenantOrganizationCode, managedUsernamePattern, manageTenantAccount,
  type CredentialReceipt, type ManagedTenantAccount, type ManagedTenantAction,
} from '../../../lib/managedTenantAccounts'
import { Detail, Icon } from './tenantUi'

export default function TenantAccountPanel({ organizationId, tenantId, onUsernameChange }: { organizationId: string; tenantId: string; onUsernameChange?: (value: string) => void }) {
  const [account, setAccount] = useState<ManagedTenantAccount | null>(null)
  const [code, setCode] = useState('')
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [receipt, setReceipt] = useState<CredentialReceipt | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let active = true
    setBusy(true)
    setError('')
    Promise.all([manageTenantAccount(tenantId, 'status'), getTenantOrganizationCode(organizationId)])
      .then(([result, slug]) => {
        if (!active) return
        if (result.account.organization_id !== organizationId) throw new Error('Account organization mismatch.')
        setAccount(result.account)
        setCode(slug)
      })
      .catch(err => { if (active) { setAccount(null); setError(err instanceof Error ? err.message : 'Could not load account.') } })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [organizationId, tenantId, reload])

  useEffect(() => {
    onUsernameChange?.(account ? account.username ?? 'Not provisioned' : busy ? 'Loading…' : 'Unavailable')
  }, [account, busy, onUsernameChange])

  async function perform(action: Exclude<ManagedTenantAction, 'status'>) {
    if (!account || busy || receipt) return
    const normalized = username.trim().toLowerCase()
    if (action === 'provision' && !managedUsernamePattern.test(normalized)) {
      setError('Enter a username of 3–64 letters, numbers, dots, underscores or hyphens.')
      return
    }
    const confirmations = {
      provision: 'Create a managed tenant login? Any previous email-based tenant link will be detached; its Auth user and profile will remain unchanged.',
      reset: 'Reset the password and invalidate all existing tenant sessions?',
      suspend: 'Suspend the tenant portal login and invalidate all sessions? Lease and billing records will remain unchanged.',
      activate: 'Reactivate the tenant portal login?',
      revoke_sessions: 'Sign this tenant out of every existing portal session?',
    }
    if (!window.confirm(confirmations[action])) return
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const result = await manageTenantAccount(tenantId, action, action === 'provision' ? normalized : undefined)
      if (result.account.organization_id !== organizationId) throw new Error('Account organization mismatch.')
      setAccount(result.account)
      if (result.temporary_password && result.account.username) {
        setReceipt({ organization_code: code, username: result.account.username, temporary_password: result.temporary_password })
      } else {
        setMessage('Tenant portal account updated.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete account change.')
    } finally { setBusy(false) }
  }

  async function copy() {
    if (!receipt) return
    try {
      await navigator.clipboard.writeText(`Organization code: ${receipt.organization_code}\nUsername: ${receipt.username}\nTemporary password: ${receipt.temporary_password}`)
      setMessage('Copied. Share privately with the tenant.')
    } catch { setMessage('Could not copy. Select and copy the values manually.') }
  }

  return (
    <section className="ts-surface ts-info-card">
      <div className="ts-card-heading"><span className="ts-card-icon"><Icon name="key"/></span><h3>Tenant portal access</h3></div>
      {error && <p role="alert" className="ts-form-error">{error}</p>}
      {message && <p role="status" className="ts-muted-note">{message}</p>}
      {!account ? busy ? <p className="ts-muted-note">Loading login details…</p> :
        <button type="button" className="ts-button ts-button--secondary" onClick={() => setReload(n => n + 1)}>Retry</button> : <>
        <div className="ts-stack-sm">
          <Detail label="Organization code" value={code}/>
          {!onUsernameChange && <Detail label="Username" value={account.username ?? 'Not provisioned'}/>}
          <Detail label="Portal access" value={!account.username ? 'Not provisioned' : account.is_active ? (account.login_locked ? 'Login locked — reset password' : account.must_change_password ? 'Password change required' : 'Active') : 'Suspended'}/>
        </div>
        {!account.username ? <div className="ts-form-stack">
          <label>Portal username<input value={username} maxLength={64} autoComplete="off" onChange={e => setUsername(e.target.value.toLowerCase())} placeholder="john.kamau"/></label>
          <button type="button" className="ts-button ts-button--primary" disabled={busy || !!receipt} onClick={() => void perform('provision')}>Create login</button>
        </div> : <div className="ts-stack-sm">
          <button type="button" className="ts-button ts-button--secondary" disabled={busy || !!receipt} onClick={() => void perform('reset')}>Reset password</button>
          <button type="button" className="ts-button ts-button--secondary" disabled={busy || !!receipt} onClick={() => void perform(account.is_active ? 'suspend' : 'activate')}>{account.is_active ? 'Suspend access' : 'Reactivate access'}</button>
          <button type="button" className="ts-button ts-button--secondary" disabled={busy || !!receipt} onClick={() => void perform('revoke_sessions')}>Sign out all sessions</button>
        </div>}
      </>}
      {receipt && <div className="ts-soft-notice">
        <div className="ts-form-stack">
          <strong>New temporary login</strong>
          <p>This password is shown only now. Share it privately; the tenant must change it on first sign-in.</p>
          <label>Organization code<input readOnly value={receipt.organization_code}/></label>
          <label>Username<input readOnly value={receipt.username}/></label>
          <label>Temporary password<input readOnly autoComplete="off" value={receipt.temporary_password}/></label>
          <button type="button" className="ts-button ts-button--secondary" onClick={() => void copy()}>Copy login details</button>
          <button type="button" className="ts-button ts-button--primary" onClick={() => { setReceipt(null); setMessage('Temporary password hidden.') }}>Done</button>
        </div>
      </div>}
    </section>
  )
}

