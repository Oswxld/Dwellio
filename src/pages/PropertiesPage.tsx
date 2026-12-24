import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useWorkspaceAccess } from '../lib/WorkspaceAccess'
import { getDashboardInventory, createDashboardProperty } from '../lib/dashboard'
import type { DashboardInventory } from '../types/dashboard'
import Icon from '../components/WorkspaceIcon'
import { fetchOrganizationName, fetchOrganizationProperties, type OrganizationProperty } from '../features/properties/data/propertiesRepository'
import { PropertyLoading, PropertyMiniature, PropertyStatus, SearchField, StateCard, propertyLocation } from '../features/properties/components/propertyUi'
import '../features/properties/properties-stitch.css'

export default function PropertiesPage({organizationId}:{organizationId:string}){
  const location=useLocation(), navigate=useNavigate()
  const {canCreate,decision}=useWorkspaceAccess()
  const canAdd=canCreate&&decision?.can_manage
  const requested=new URLSearchParams(location.search).get('create')
  const intent=requested==='building'||requested==='floor'||requested==='unit'?requested:null
  const [properties,setProperties]=useState<OrganizationProperty[]>([])
  const [organizationName,setOrganizationName]=useState('')
  const [search,setSearch]=useState('')
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState(false)
  const [revision,setRevision]=useState(0)
  const [counts,setCounts]=useState<Record<string,DashboardInventory|null>>({})
  const [showAdd,setShowAdd]=useState(false)
  const [name,setName]=useState('')
  const [address,setAddress]=useState('')
  const [busy,setBusy]=useState(false)
  const [createError,setCreateError]=useState('')
  useEffect(()=>{
    let active=true
    setLoading(true);setError(false);setCounts({})
    void Promise.all([fetchOrganizationProperties(organizationId),fetchOrganizationName(organizationId)]).then(async([rows,org])=>{
      if(!active)return
      setProperties(rows);setOrganizationName(org);setLoading(false)
      for(let i=0;i<rows.length&&active;i+=4){
        await Promise.all(rows.slice(i,i+4).map(async row=>{
          let value:DashboardInventory|null=null
          try{value=await getDashboardInventory(row.id)}catch{}
          if(active)setCounts(old=>({...old,[row.id]:value}))
        }))
      }
    }).catch(()=>{if(active){setError(true);setLoading(false);setProperties([])}})
    return()=>{active=false}
  },[organizationId,revision])
  useEffect(()=>{setSearch('');setShowAdd(false)},[intent,organizationId])
  const filtered=useMemo(()=>{
    const q=search.trim().toLowerCase()
    return properties.filter(p=>(!intent||p.status==='active')&&(!q||[p.name,p.address,p.city,p.county].some(s=>s?.toLowerCase().includes(q))))
  },[properties,search,intent])
  const active=properties.filter(p=>p.status==='active').length, maintenance=properties.filter(p=>p.status==='under_maintenance').length, inactive=properties.filter(p=>p.status==='inactive').length
  const intentLabel=intent==='floor'?'floor':intent==='building'?'building':'unit'
  async function addProperty(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!canAdd||busy||!name.trim()||createError)return
    setBusy(true);setCreateError('')
    try{
      const id=await createDashboardProperty(organizationId,name,address)
      setShowAdd(false);navigate('/properties/'+id+'?create=building')
    }catch{
      setCreateError('Could not confirm that the property was saved. Refresh the directory before trying again.')
    }finally{setBusy(false)}
  }
  function closeAdd(){if(busy)return;setShowAdd(false);setName('');setAddress('');if(createError)setRevision(v=>v+1);setCreateError('')}
  return <div className="properties-stitch">
    <div className="ps-header">
      <div><nav className="ps-crumb" aria-label="Property breadcrumb"><span>{organizationName||'Workspace'}</span><span>/</span><Link to="/properties">Properties</Link></nav>
        <h1>{intent?'Select a property to create a '+intentLabel:'Properties'}</h1>
        {intent?<p>Choose which active property will receive the new {intentLabel}{intent==='floor'?' and units':''}.</p>:!loading&&!error&&<p>{properties.length} total · {active} active · {maintenance} under maintenance · {inactive} inactive</p>}
      </div>
      {intent?<Link className="ps-button ps-secondary" to="/">Cancel</Link>:canAdd&&!loading&&!error&&properties.length>0&&<button className="ps-button ps-primary" onClick={()=>setShowAdd(true)}><Icon name="domain_add"/> Add property</button>}
    </div>
    {loading?<PropertyLoading label="Loading properties…"/>:error?<StateCard icon="cloud_off" title="Could not load properties" description="We couldn’t fetch your property directory right now. Please try again." error><button className="ps-button ps-primary" onClick={()=>setRevision(v=>v+1)}><Icon name="refresh"/> Retry</button></StateCard>:<>
      {intent&&!canCreate?<StateCard icon="lock" title="Creation is paused" description="Existing property records remain available."><Link className="ps-button ps-secondary" to="/properties">Back to Properties</Link></StateCard>:<>
        {!!properties.length&&<SearchField label="Search properties" value={search} onChange={setSearch} placeholder="Search name or location"/>}
        {Object.values(counts).some(v=>v===null)&&<div className="ps-inline-alert" role="alert"><span>Some inventory counts are unavailable.</span><button className="ps-button ps-secondary" onClick={()=>setRevision(v=>v+1)}>Retry</button></div>}
        {!properties.length?<StateCard icon="apartment" title={'No properties in '+organizationName+' yet'} description="Add your first apartment block or estate to organise buildings, floors, and unit rent schedules.">
          {canAdd&&<button className="ps-button ps-primary" onClick={()=>setShowAdd(true)}><Icon name="domain_add"/> Add first property</button>}
        </StateCard>:!filtered.length?<StateCard icon="search_off" title={search.trim()?'No properties match “'+search.trim()+'”':'No eligible active properties'} description={search.trim()?'Try a different property name or location, or clear the search.':'Select an active property to continue creating the structure.'}>
          {search.trim()?<button className="ps-button ps-secondary" onClick={()=>setSearch('')}>Clear search</button>:<Link className="ps-button ps-secondary" to="/properties">Back to Properties</Link>}
        </StateCard>:<div className="ps-property-grid">
          {filtered.map(property=>{
            const inv=counts[property.id], unavailable=inv===null
            const ineligible=intent==='floor'&&inv!==undefined&&inv!==null&&inv.buildings===0||intent==='unit'&&inv!==undefined&&inv!==null&&inv.units===0&&inv.buildings===0
            return <article className="ps-surface ps-property-tile" key={property.id}>
              <div className="ps-tile-heading"><PropertyMiniature/><div className="ps-tile-info"><h2>{property.name}</h2><p>{propertyLocation(property)}</p><p>{inv?inv.buildings+' '+(inv.buildings===1?'building':'buildings')+' · '+inv.units+' units':unavailable?'Inventory unavailable':'Loading inventory…'}</p></div><PropertyStatus status={property.status}/></div>
              <div className="ps-tile-footer"><span>{property.status==='inactive'?'Billing paused':inv?inv.occupied+' of '+inv.units+' occupied':unavailable?'Occupancy unavailable':'Loading occupancy…'}</span>
                {ineligible?<Link className="ps-button ps-secondary" to={'/properties/'+property.id+'?create=building'}>Set up building <Icon name="arrow_forward"/></Link>:<Link className="ps-button ps-secondary" to={'/properties/'+property.id+(intent?'?create='+intent:'')}><Icon name={intent?'arrow_forward':'tune'}/>{intent?'Create '+intentLabel+' in '+property.name:'Configure property'}</Link>}
              </div>
            </article>
          })}
        </div>}
      </>}
    </>}
    {showAdd&&canAdd&&<div className="ps-dialog-backdrop" onClick={closeAdd}><section role="dialog" aria-modal="true" aria-label="Add property" className="ps-surface ps-dialog" onClick={e=>e.stopPropagation()}>
      <header><h2>Add property</h2><button type="button" className="ps-icon-button" aria-label="Close" disabled={busy} onClick={closeAdd}><Icon name="close"/></button></header>
      <form onSubmit={e=>void addProperty(e)}>
        <label>Property name<input required maxLength={150} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. SKL Plaza"/></label>
        <label>Address or location (optional)<input maxLength={300} value={address} onChange={e=>setAddress(e.target.value)} placeholder="e.g. Gataka Road, Nairobi"/></label>
        {createError&&<p className="ps-inline-alert" role="alert">{createError}</p>}
        <footer><button type="button" className="ps-button ps-secondary" disabled={busy} onClick={closeAdd}>{createError?'Refresh directory':'Cancel'}</button><button type="submit" className="ps-button ps-primary" disabled={busy||!name.trim()||!!createError}>{busy?'Creating…':'Create property'}</button></footer>
      </form>
    </section></div>}
  </div>
}
