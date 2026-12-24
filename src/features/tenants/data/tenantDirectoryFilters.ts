import type { TenantProfile } from './tenantManagementRepository'
import { currentLease } from '../components/tenantUi'

export type DirectorySort = 'unit' | 'name' | 'balance'
export type DirectoryStatus = 'all' | 'active' | 'pending' | 'not_moved_in_yet' | 'notice_given' | 'former'
export type DirectoryFilters = {
  property: string
  status: DirectoryStatus
  hasBalance: boolean
  sort: DirectorySort
}
export const defaultDirectoryFilters: DirectoryFilters = {
  property: 'all', status: 'all', hasBalance: false, sort: 'unit',
}

export const statusOptions: { value: DirectoryStatus; label: string }[] = [
  {value:'all',label:'All statuses'},
  {value:'active',label:'Active'},
  {value:'pending',label:'Awaiting acceptance'},
  {value:'not_moved_in_yet',label:'Not moved in yet'},
  {value:'notice_given',label:'Notice given'},
  {value:'former',label:'Former tenant'},
]

export const sortOptions: { value: DirectorySort; label: string; short: string }[] = [
  {value:'unit',label:'Unit (A–Z)',short:'Unit'},
  {value:'name',label:'Name (A–Z)',short:'Name'},
  {value:'balance',label:'Balance (highest first)',short:'Balance'},
]

export function isFormer(status: string | undefined) {
  return !!status && ['expired','terminated','declined'].includes(status)
}

export function hasRecordedBalance(profile: TenantProfile) {
  return profile.balance !== null && Number.isFinite(profile.balance) && profile.balance > 0
}

export function filterCount(filters: DirectoryFilters) {
  return Number(filters.property !== 'all') + Number(filters.status !== 'all') + Number(filters.hasBalance)
}

export function filterDirectory(profiles: TenantProfile[], query: string, filters: DirectoryFilters) {
  const text = query.trim().toLowerCase()
  const phoneSearch = /^[+\d\s()-]+$/.test(text) ? text.replace(/\D/g,'') : ''
  const compare = (a: string,b: string) => a.localeCompare(b,'en',{numeric:true,sensitivity:'base'})
  const results = profiles.filter(profile => {
    const lease = currentLease(profile)
    // Search and filters describe the same lease as the row: current, upcoming, or most recent historical.
    const matchesText = !text || [
      profile.tenant.full_name,profile.tenant.email,profile.tenant.phone,
      lease?.unitName,lease?.propertyName,lease?.buildingName,lease?.floorName,
    ].some(value => (value ?? '').toLowerCase().includes(text)) ||
      (!!phoneSearch && profile.tenant.phone.replace(/\D/g,'').includes(phoneSearch))
    const matchesProperty = filters.property === 'all' || lease?.propertyId === filters.property
    const matchesStatus = filters.status === 'all' ||
      (filters.status === 'pending' && ['pending_confirmation','pending_acceptance'].includes(lease?.status ?? '')) ||
      (filters.status === 'former' && isFormer(lease?.status)) ||
      lease?.status === filters.status
    return matchesText && matchesProperty && matchesStatus && (!filters.hasBalance || hasRecordedBalance(profile))
  })
  return results.sort((a,b) => {
    const byName = compare(a.tenant.full_name,b.tenant.full_name) || a.tenant.id.localeCompare(b.tenant.id)
    if (filters.sort === 'balance') {
      if (a.balance === null && b.balance !== null) return 1
      if (a.balance !== null && b.balance === null) return -1
      return (b.balance ?? 0) - (a.balance ?? 0) || byName
    }
    if (filters.sort === 'unit') {
      const au=currentLease(a)?.unitName, bu=currentLease(b)?.unitName
      if (!au && bu) return 1
      if (au && !bu) return -1
      return compare(au ?? '',bu ?? '') || compare(currentLease(a)?.propertyName ?? '',currentLease(b)?.propertyName ?? '') || byName
    }
    return byName
  })
}

export function maskedPhone(phone: string) {
  const digits = phone.replace(/\D/g,'')
  if (digits.length < 7) return 'Phone unavailable'
  if (digits.startsWith('254') && digits.length === 12) return '+254 ' + digits[3] + '•• ••• ' + digits.slice(-3)
  return '••• ••• ' + digits.slice(-3)
}
