import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'

import PageSkeleton from '../components/loading/PageSkeleton'
import TenantDirectoryView, { DirectoryLoadError } from '../features/tenants/components/TenantDirectoryView'
import TenantProfileView from '../features/tenants/components/TenantProfileView'
import { ResidentUnavailable } from '../features/tenants/components/ResidentProfileSections'
import {
  fetchTenantDirectory,
  type TenantDirectoryData,
} from '../features/tenants/data/tenantManagementRepository'
import '../features/tenants/tenants-stitch.css'

type Props = { organizationId: string }

export default function TenantsPage({ organizationId }: Props) {
  const { tenantId } = useParams<{ tenantId: string }>()
  const [data, setData] = useState<TenantDirectoryData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [loadedScope, setLoadedScope] = useState('')
  const scope = organizationId + ':' + (tenantId ?? '')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        const next = await fetchTenantDirectory(organizationId, tenantId)
        if (active) setData(next)
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : 'Could not load tenants.')
      } finally {
        if (active) { setLoadedScope(scope); setLoading(false) }
      }
    }
    void load()
    return () => { active = false }
  }, [organizationId, tenantId, scope, revision])

  if (loading || loadedScope !== scope) return <PageSkeleton variant="dashboard" />

  if (error || !data) return (
    <main className={"tenants-stitch "+(tenantId?"tenants-profile-shell":"tenants-directory-shell")}>
      {tenantId ? <ResidentUnavailable onRetry={() => setRevision(v => v+1)}/> : <DirectoryLoadError onRetry={() => setRevision(v => v+1)}/>}
    </main>
  )

  const profile = tenantId ? data.profiles.find(item => item.tenant.id === tenantId) : null

  return (
    <main className={'tenants-stitch'+(!tenantId?' tenants-directory-shell':' tenants-profile-shell')}>
      {tenantId
        ? profile
          ? <TenantProfileView
              key={scope}
              organizationId={organizationId}
              organizationName={data.organizationName}
              profile={profile}
              onRefresh={() => setRevision(v => v+1)}
              onContactSaved={contact=>setData(prev=>prev?{...prev,profiles:prev.profiles.map(p=>p.tenant.id===tenantId?{...p,tenant:{...p.tenant,...contact}}:p)}:prev)}
            />
          : <ResidentUnavailable organizationName={data.organizationName}/>
        : <TenantDirectoryView data={data}/>}
    </main>
  )
}
