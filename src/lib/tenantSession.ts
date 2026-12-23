// Tenant sessions are independent of the Supabase landlord Auth session.
const STORAGE_KEY = 'dwellio.tenant.session.v2'
const tokenPattern = /^dwellio_t1_[0-9a-f]{64}$/
const encoder = new TextEncoder()
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const publicKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
let token: string | null = null
try {
  const stored = window.sessionStorage.getItem(STORAGE_KEY)
  if (stored && tokenPattern.test(stored)) token = stored
} catch { /* privacy-mode browsers can use an in-memory session */ }
export type TenantInvalidationReason = 'expired' | 'signed-out'
const invalidationListeners = new Set<(reason: TenantInvalidationReason) => void>()

export type TenantSession = {
  tenant_id: string
  organization_id: string
  username: string
  must_change_password: boolean
  expires_at: string
}

export class TenantRequestError extends Error {
  constructor(message: string, public status: number, public retryAfter: number | null = null) { super(message) }
}

export const hasTenantSession = () => !!token
export const validNewTenantPassword = (value: string) =>
  [...value].length >= 4 && encoder.encode(value).length <= 512

export function onTenantSessionInvalidated(listener: (reason: TenantInvalidationReason) => void) {
  invalidationListeners.add(listener)
  return () => { invalidationListeners.delete(listener) }
}

function setToken(next: string | null) {
  token = next
  try {
    if (next) window.sessionStorage.setItem(STORAGE_KEY, next)
    else window.sessionStorage.removeItem(STORAGE_KEY)
  } catch { /* in-memory fallback */ }
}

export function clearTenantSession(reason: TenantInvalidationReason = 'expired') {
  setToken(null)
  invalidationListeners.forEach(listener => listener(reason))
}

export async function tenantRequest<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!url || !publicKey) throw new Error('Tenant portal configuration is unavailable.')
  const login = action === 'login'
  const requestToken = token
  if (!login && !requestToken) throw new TenantRequestError('Sign in to your tenant account.', 401)
  // Explicit headers: never use the Supabase client's landlord access token.
  const response = await fetch(`${url.replace(/\/$/, '')}/functions/v1/dwellio-tenant-auth`, {
    method: 'POST',
    headers: {
      apikey: publicKey,
      'Content-Type': 'application/json',
      ...(login ? {} : { Authorization: `Bearer ${requestToken}` }),
    },
    credentials: 'omit',
    cache: 'no-store',
    body: JSON.stringify({ ...payload, action }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    // The edge handler explicitly distinguishes an incorrect current password from
    // an invalid/revoked managed session. Do not turn a password typo into logout.
    const wrongCurrentPassword = action === 'change_password' && data?.error === 'Invalid current password'
    if (response.status === 401 && !login && action !== 'logout' && !wrongCurrentPassword && token === requestToken) clearTenantSession('expired')
    const retryHeader = Number(response.headers.get('Retry-After'))
    throw new TenantRequestError(
      typeof data?.error === 'string' ? data.error : 'Unable to connect to the tenant portal.',
      response.status, retryHeader > 0 ? retryHeader : null,
    )
  }
  if (!login && token !== requestToken) throw new TenantRequestError('Tenant session changed. Please retry.', 401)
  if (data === null || typeof data !== 'object') throw new Error('Invalid server response.')
  return data as T
}

function sessionFrom(response: { token?: string; session?: TenantSession }, replace = false): TenantSession {
  const session = response.session
  if (!session || typeof session.tenant_id !== 'string' || typeof session.organization_id !== 'string'
    || typeof session.username !== 'string' || typeof session.must_change_password !== 'boolean'
    || !Number.isFinite(Date.parse(session.expires_at)) || Date.parse(session.expires_at) <= Date.now())
    throw new Error('The server returned an invalid tenant session.')
  if (replace) {
    if (!response.token || !tokenPattern.test(response.token)) throw new Error('The server returned an invalid login token.')
    setToken(response.token)
  }
  return session
}

export async function loginTenant(organizationCode: string, username: string, password: string) {
  const result = await tenantRequest<{ token: string; session: TenantSession }>('login', {
    organization_code: organizationCode.trim().toLowerCase(), username: username.trim().toLowerCase(), password,
  })
  return sessionFrom(result, true)
}
export async function restoreTenantSession() {
  return sessionFrom(await tenantRequest<{ session: TenantSession }>('session'))
}
export async function changeTenantPassword(currentPassword: string, newPassword: string) {
  const result = await tenantRequest<{ token: string; session: TenantSession }>('change_password', {
    current_password: currentPassword, new_password: newPassword,
  })
  return sessionFrom(result, true)
}
export async function logoutTenant() {
  const previous = token
  try { if (previous) await tenantRequest('logout') }
  finally { if (token === previous || token === null) clearTenantSession('signed-out') }
}

