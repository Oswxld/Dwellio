import { useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import Icon from '../components/WorkspaceIcon'
import BillingServicesPanel from '../features/billing/components/BillingServicesPanel'
import PropertyInventoryPanel from '../features/properties/components/PropertyInventoryPanel'
import { fetchPropertyStructure, type PropertyStructure } from '../features/properties/data/propertyStructureRepository'
import { fetchOrganizationProperty, type OrganizationProperty } from '../features/properties/data/propertiesRepository'
import { PropertyLoading, PropertyStatus, StateCard, propertyLocation } from '../features/properties/components/propertyUi'
import '../features/properties/properties-stitch.css'

function nairobiMonthStart(){
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit'}).formatToParts(new Date())
  return parts.find(p=>p.type==='year')?.value+'-'+parts.find(p=>p.type==='month')?.value+'-01'
}
export default function PropertyDetailsPage({organizationId}:{organizationId:string}){
  const {propertyId}=useParams<{propertyId:string}>()
  return <PropertyWorkspace key={organizationId+':'+propertyId} organizationId={organizationId} propertyId={propertyId??''}/>
}
function PropertyWorkspace({organizationId,propertyId}:{organizationId:string;propertyId:string}){
  const location=useLocation()
  const requested=new URLSearchParams(location.search).get('create')
  const initialAction=requested==='building'||requested==='floor'||requested==='unit'?requested:undefined
  const [view,setView]=useState<'inventory'|'billing'>(location.hash==='#billing-services'?'billing':'inventory')
  const [property,setProperty]=useState<OrganizationProperty|null>(null)
  const [structure,setStructure]=useState<PropertyStructure|null>(null)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState(false)
  const [retry,setRetry]=useState(0)
  const [effectiveFrom]=useState(nairobiMonthStart)
  useEffect(()=>{
    let alive=true
    setLoading(true);setError(false);setStructure(null)
    void (async()=>{
      try{
        const selected=await fetchOrganizationProperty(organizationId,propertyId)
        if(!alive)return
        if(!selected)throw Error('Property unavailable')
        setProperty(selected)
        const next=await fetchPropertyStructure(propertyId)
        if(alive)setStructure(next)
      }catch{if(alive)setError(true)}
      finally{if(alive)setLoading(false)}
    })()
    return()=>{alive=false}
  },[organizationId,propertyId,retry])
  useEffect(()=>{
    if(initialAction)setView('inventory')
    else if(location.hash==='#billing-services')setView('billing')
  },[initialAction,location.hash,location.key])
  const back=<Link className="ps-back" to="/properties"><Icon name="arrow_back"/> Back to Properties</Link>
  if(loading)return <div className="properties-stitch">{back}<PropertyLoading/></div>
  if(error||!property||!structure)return <div className="properties-stitch">{back}<StateCard icon="cloud_off" title={property?'Couldn’t load '+property.name:'Could not load property'} description="We couldn’t fetch the buildings and units for this property right now. Please try again." error><button className="ps-button ps-primary" onClick={()=>setRetry(v=>v+1)}><Icon name="refresh"/> Retry</button><Link className="ps-button ps-secondary" to="/properties">Back to Properties</Link></StateCard></div>
  const occupied=structure.units.filter(u=>u.status==='occupied').length
  return <div className="properties-stitch">
    {view==='billing'?<button type="button" className="ps-back" onClick={()=>setView('inventory')}><Icon name="arrow_back"/> {property.name}</button>:back}
    {view==='billing'?<nav className="ps-crumb" aria-label="Property breadcrumb"><Link to="/properties">Properties</Link><span>/</span><button type="button" onClick={()=>setView('inventory')} className="text-primary">{property.name}</button><span>/</span><span>Billing services</span></nav>:<div className="ps-header ps-workspace-header">
      <div>
        <nav className="ps-crumb" aria-label="Property breadcrumb"><Link to="/properties">Properties</Link><span>/</span><span>{property.name}</span></nav>
        <div className="ps-title-row"><h1>{property.name}</h1><PropertyStatus status={property.status}/></div>
        <p>{propertyLocation(property)} · {structure.buildings.length} buildings · {structure.units.length} units</p>
        <p className="ps-mobile-occupancy-summary">{occupied} of {structure.units.length} occupied</p>
      </div>
      <div className="ps-view-switch" role="group" aria-label="Property workspace section">
        <button type="button" className="ps-button ps-primary" aria-pressed={true} onClick={()=>setView('inventory')}><Icon name="layers"/> Property structure</button>
        <button type="button" className="ps-button ps-secondary" aria-pressed={false} onClick={()=>setView('billing')}><Icon name="receipt_long"/> Billing services</button>
      </div>
    </div>}
    {view==='inventory'?<PropertyInventoryPanel key={propertyId} propertyId={propertyId} organizationId={organizationId} property={property} initialUnitId={new URLSearchParams(location.search).get('unit')??undefined} initialAction={initialAction} initialData={structure}
      onStructureChanged={setStructure}/>:<div className="ps-billing-view">
      <BillingServicesPanel key={propertyId} propertyId={propertyId} propertyName={property.name} effectiveFrom={effectiveFrom} effectiveDate={effectiveFrom} allowDateEdit onChanged={async()=>{}}/>
    </div>}
  </div>
}
