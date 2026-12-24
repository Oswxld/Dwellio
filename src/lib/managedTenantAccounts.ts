import { supabase } from './supabase'

export type ManagedTenantAccount = {
  tenant_id: string
  organization_id: string
  managed_auth_enabled: boolean
  username: string | null
  is_active: boolean | null
  must_change_password: boolean | null
  login_locked?: boolean
}

export type CredentialReceipt = {
  organization_code: string
  username: string
  temporary_password: string
}

export type ManagedTenantAction = 'status' | 'provision' | 'reset' | 'suspend' | 'activate' | 'revoke_sessions'
export const managedUsernamePattern = /^[a-z0-9][a-z0-9._-]{2,63}$/

export class ManagedTenantRequestError extends Error {
  constructor(message:string, public readonly status:number|null) { super(message);this.name='ManagedTenantRequestError' }
}

// Only the landlord's authenticated access token reaches the Edge gateway.
// The gateway uses its server-only service role after verifying membership.
export async function invokeManagedTenant<T>(body: Record<string, unknown>): Promise<T> {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession()
  if (sessionError || !session) throw new Error('Sign in again to manage tenant accounts.')
  const { data, error } = await supabase.functions.invoke<T>('dwellio-tenant-auth', {
    body,
    headers: { Authorization: `Bearer ${session.access_token}` },
  })
  if (error) {
    let message = 'Unable to manage tenant account. Please try again.'
    if (error.context instanceof Response) {
      try {
        const payload = await error.context.json()
        if (typeof payload?.error === 'string') message = payload.error
      } catch { /* use the generic message */ }
    }
    throw new ManagedTenantRequestError(message,error.context instanceof Response?error.context.status:null)
  }
  if (!data) throw new Error('The server returned no account details.')
  return data
}

export function manageTenantAccount(tenantId: string, action: ManagedTenantAction, username?: string) {
  return invokeManagedTenant<{ account: ManagedTenantAccount; temporary_password?: string }>({
    action: `admin_${action}`, tenant_id: tenantId, ...(username ? { username } : {}),
  })
}

export async function getTenantOrganizationCode(organizationId: string): Promise<string> {
  const { data, error } = await supabase.from('organizations').select('slug').eq('id', organizationId).single()
  if (error || typeof data?.slug !== 'string') throw new Error('Could not load the organization login code.')
  return data.slug
}

