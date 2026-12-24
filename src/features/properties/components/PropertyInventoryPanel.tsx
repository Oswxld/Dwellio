import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useWorkspaceAccess } from '../../../lib/WorkspaceAccess'
import Icon from '../../../components/WorkspaceIcon'
import DashboardQuickAddFlow from './DashboardQuickAddFlow'
import UnitBillingPanel from './UnitBillingPanel'
import type { QuickAddKind } from '../data/propertyQuickAddRepository'
import { fetchPropertyStructure, type PropertyStructure, type PropertyUnit } from '../data/propertyStructureRepository'
import { fetchPropertyResidents, fetchResidentMonthStatus, currentBillingMonth, type PropertyResidentIndex } from '../data/propertyResidentRepository'
import type { OrganizationProperty } from '../data/propertiesRepository'
import { SearchField, StateCard, UnitStatus, unitStates, type UnitState } from './propertyUi'

type Props = {
  propertyId: string; organizationId: string; property: OrganizationProperty; initialUnitId?:string
  initialData: PropertyStructure; onStructureChanged: (data: PropertyStructure) => void
  initialAction?: 'building' | 'floor' | 'unit'
}
const money = (n:number) => 'KSh '+Number(n).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})

export default function PropertyInventoryPanel({propertyId,organizationId,property,initialUnitId,initialData:structure,onStructureChanged,initialAction}:Props){
  const navigate=useNavigate()
  const {canCreate}=useWorkspaceAccess()
  const allowed=canCreate&&property.status==='active'
  const [search,setSearch]=useState('')
  const [filter,setFilter]=useState<UnitState|'all'>('all')
  const [closed,setClosed]=useState<Set<string>>(new Set())
  const [selectedId,setSelectedId]=useState('')
  const [meterOpen,setMeterOpen]=useState(false)
  const [residents,setResidents]=useState<PropertyResidentIndex>({})
  const [residentState,setResidentState]=useState<'loading'|'ready'|'error'>('loading')
  const [residentRetry,setResidentRetry]=useState(0)
  const [invoice,setInvoice]=useState('')
  const [builder,setBuilder]=useState<{kind:QuickAddKind;buildingId?:string;floorId?:string}|null>(null)
  const [error,setError]=useState('')
  const [success,setSuccess]=useState('')
  const [refreshRequired,setRefreshRequired]=useState(false)
  const previewRef=useRef<HTMLElement>(null)
  const canAdd=allowed&&!refreshRequired
  const selected=structure.units.find(u=>u.id===selectedId)
  const selectedFloor=structure.floors.find(f=>f.id===selected?.floor_id)
  const selectedBuilding=structure.buildings.find(b=>b.id===selectedFloor?.building_id)
  const resident=selected&&residents[selected.id]
  useEffect(()=>{
    let alive=true
    setResidentState('loading');setResidents({})
    void fetchPropertyResidents(organizationId,structure.units).then(data=>{if(alive){setResidents(data);setResidentState('ready')}}).catch(()=>{if(alive)setResidentState('error')})
    return()=>{alive=false}
  },[organizationId,structure.units,residentRetry])
  useEffect(()=>{
    let alive=true
    setInvoice('')
    if(resident&&selected)void fetchResidentMonthStatus(resident,selected.id).then(value=>{if(alive)setInvoice(value)}).catch(()=>{if(alive)setInvoice('Invoice status unavailable')})
    return()=>{alive=false}
  },[resident,selected])
  useEffect(()=>{
    if(selectedId&&window.matchMedia('(max-width: 760px)').matches)previewRef.current?.scrollIntoView({block:'nearest',behavior:'smooth'})
  },[selectedId])
  useEffect(()=>{
    if(!allowed||!initialAction)return
    if(initialAction==='building')setBuilder({kind:'building'})
    else if(initialAction==='floor'&&structure.buildings.length)setBuilder({kind:'floor'})
    else if(initialAction==='unit'&&structure.floors.length)setBuilder({kind:'units'})
  },[allowed,initialAction])
  useEffect(()=>{
    if(initialUnitId&&structure.units.some(u=>u.id===initialUnitId))setSelectedId(initialUnitId)
  },[initialUnitId,structure.units])
  function clearIntent(){if(initialAction)navigate('/properties/'+propertyId,{replace:true})}
  function openBundle(kind:'building'|'floor',id?:string){if(canAdd){setError('');setSuccess('');setBuilder({kind,buildingId:id})}}
  function openUnits(id?:string){
    if(!canAdd)return
    const f=structure.floors.find(f=>f.id===id)
    setError('');setSuccess('');setBuilder({kind:'units',buildingId:f?.building_id,floorId:f?.id})
  }
  async function refresh(){
    try{const next=await fetchPropertyStructure(propertyId);onStructureChanged(next);setRefreshRequired(false);setError('')}
    catch{setRefreshRequired(true);setError('Could not refresh inventory. Reload the records before creating anything else.')}
  }
  async function saved(message:string){
    setSuccess(message);setRefreshRequired(true);await refresh()
  }
  const total=structure.units.length
  const counts=Object.fromEntries(unitStates.map(s=>[s.key,structure.units.filter(u=>u.status===s.key).length])) as Record<UnitState,number>
  const percent=total?Math.round(counts.occupied/total*100):0
  const q=search.trim().toLowerCase()
  const filtering=!!q||filter!=='all'
  const matches=structure.units.filter(u=>{
    if(filter!=='all'&&u.status!==filter)return false
    const f=structure.floors.find(f=>f.id===u.floor_id),b=structure.buildings.find(b=>b.id===f?.building_id)
    return !q||[u.name,f?.name,b?.name,residents[u.id]?.fullName].some(v=>v?.toLowerCase().includes(q))
  })
  function changeSearch(v:string){setSearch(v);setClosed(new Set());setSelectedId('')}
  function changeFilter(v:UnitState|'all'){setFilter(v);setClosed(new Set());setSelectedId('')}
  function toggle(id:string){setClosed(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next})}
  function selectUnit(u:PropertyUnit){setSelectedId(u.id);setMeterOpen(false)}
  function unitButton(u:PropertyUnit){return <button type="button" key={u.id} className={'ps-unit-row'+(selectedId===u.id?' selected':'')} aria-pressed={selectedId===u.id} aria-label={'View unit '+u.name} onClick={()=>selectUnit(u)}>
    <span className="ps-unit-main"><Icon name="door_open"/><span><strong>{u.name}</strong>{residents[u.id]&&<small>{residents[u.id]?.fullName}</small>}</span></span><UnitStatus status={u.status}/><Icon name="chevron_right"/>
  </button>}
  // Keep the nearby floor's units visible on desktop while the audit pane is open.
  // Mobile uses the same detail content without duplicating the unit list.
  if(meterOpen&&selected){
    const neighbours=structure.units.filter(u=>u.floor_id===selected.floor_id)
    return <div className="ub-workspace">
      <aside className="ps-surface ub-floor-list" aria-label="Units on selected floor">
        <header><h2>{selectedBuilding?.name} · {selectedFloor?.name}</h2><p>{neighbours.length} units</p></header>
        {neighbours.map(u=><button type="button" key={u.id} aria-pressed={u.id===selected.id} className={'ub-floor-unit'+(u.id===selected.id?' selected':'')} onClick={()=>setSelectedId(u.id)}><Icon name="door_open"/><span><strong>{u.name}</strong><small>{u.default_rent_amount===null?'Rent not set':money(u.default_rent_amount)}</small></span><Icon name="chevron_right"/></button>)}
      </aside>
      <UnitBillingPanel key={selected.id} propertyId={propertyId} propertyName={property.name} unit={selected} buildingName={selectedBuilding?.name??'Building'} floorName={selectedFloor?.name??'Floor'} onClose={()=>setMeterOpen(false)}/>
    </div>
  }
  return <div className="ps-inventory">
    <section className="ps-surface ps-occupancy">
      <div className="ps-occupancy-heading"><div><h2>Occupancy overview</h2><p>{counts.occupied} of {total} units occupied</p></div><strong>{percent}%</strong></div>
      <div className="ps-occupancy-track" role="img" aria-label={unitStates.map(s=>s.label+': '+counts[s.key]).join(', ')}>{unitStates.map(s=><i key={s.key} className={'ps-segment-'+s.key} style={{width:total?counts[s.key]/total*100+'%':'0%'}}/>)}</div>
      <div className="ps-legend">{unitStates.map(s=><span key={s.key}><i className={'ps-segment-'+s.key}/>{s.label} <strong>{counts[s.key]}</strong></span>)}</div>
    </section>
    <header className="ps-inventory-heading"><div><h2>Buildings &amp; units</h2><p>{structure.buildings.length} buildings · {structure.floors.length} floors · {total} units</p></div>{allowed&&<div className="ps-action-row"><button className="ps-button ps-secondary" disabled={!canAdd} onClick={()=>openBundle('building')}><Icon name="domain_add"/> Add building</button><button className="ps-button ps-secondary" disabled={!canAdd||!structure.buildings.length} onClick={()=>openBundle('floor')}><Icon name="layers"/> Create floor</button><button className="ps-button ps-primary" disabled={!canAdd||!structure.floors.length} onClick={()=>openUnits()}><Icon name="add"/> Add units</button></div>}</header>
    {success&&<div role="status" className="ps-success">{success}</div>}
    {error&&!builder&&<div role="alert" className="ps-inline-alert">{error}{refreshRequired&&<button type="button" className="ps-button ps-secondary" onClick={()=>void refresh()}>Refresh inventory</button>}</div>}
    {structure.buildings.length>0&&<><SearchField label="Search units" value={search} onChange={changeSearch} placeholder="Search units, floors or residents"/><div className="ps-filters" role="group" aria-label="Unit status filter">{[{key:'all' as const,label:'All units'},...unitStates].map(s=><button key={s.key} type="button" aria-pressed={filter===s.key} onClick={()=>changeFilter(s.key)}>{s.label}</button>)}</div></>}
    {residentState==='error'&&<div className="ps-inline-alert" role="alert">Resident information is unavailable. Unit records remain available.<button type="button" className="ps-button ps-secondary" onClick={()=>setResidentRetry(v=>v+1)}>Retry residents</button></div>}
    {!structure.buildings.length?<StateCard icon="domain_add" title="No buildings yet" description="Add a building, its floors and units to start assigning tenants.">{allowed&&<button className="ps-button ps-primary" disabled={!canAdd} onClick={()=>openBundle('building')}><Icon name="add"/> Add building + floor + units</button>}</StateCard>:filtering&&!matches.length?<StateCard icon="search_off" title={q?'No units match “'+search.trim()+'”':'No units match this status'} description="Try another search or reset the status filter."><button type="button" className="ps-button ps-secondary" onClick={()=>{changeSearch('');changeFilter('all')}}>Reset filters</button></StateCard>:<div className={'ps-inventory-grid'+(selected?' has-preview':'')}>
      <div className="ps-building-list">{structure.buildings.map(b=>{
        const floors=structure.floors.filter(f=>f.building_id===b.id)
        const all=structure.units.filter(u=>floors.some(f=>f.id===u.floor_id))
        const visible=floors.filter(f=>!filtering||matches.some(u=>u.floor_id===f.id))
        if(filtering&&!visible.length)return null
        return <section className="ps-surface ps-building" key={b.id}>
          <button className="ps-group-heading" type="button" aria-expanded={!closed.has(b.id)} onClick={()=>toggle(b.id)}><span><Icon name="apartment"/><strong>{b.name}</strong></span><span>{all.filter(u=>u.status==='occupied').length}/{all.length} occupied <Icon name={closed.has(b.id)?'expand_more':'expand_less'}/></span></button>
          {!closed.has(b.id)&&(!floors.length?<StateCard icon="layers" title={b.name+' has no floors yet'} description="Create a floor and its units to start assigning tenants.">{allowed&&<button className="ps-button ps-primary" disabled={!canAdd} onClick={()=>openBundle('floor',b.id)}><Icon name="add"/> Create floor</button>}</StateCard>:visible.map(f=>{
            const allUnits=structure.units.filter(u=>u.floor_id===f.id)
            const units=matches.filter(u=>u.floor_id===f.id)
            return <div className="ps-floor" key={f.id}><button className="ps-floor-heading" type="button" aria-expanded={!closed.has(f.id)} onClick={()=>toggle(f.id)}><span><Icon name="layers"/><strong>{f.name}</strong></span><span>{allUnits.length} units <Icon name={closed.has(f.id)?'expand_more':'expand_less'}/></span></button>
              {!closed.has(f.id)&&(!allUnits.length?<StateCard icon="door_open" title={f.name+' has 0 units'} description={'Add units to '+f.name+' in '+b.name+' to make them available for tenants and billing.'}>{allowed&&<button className="ps-button ps-primary" disabled={!canAdd} onClick={()=>openUnits(f.id)}><Icon name="add"/> Add units</button>}</StateCard>:<div className="ps-unit-list">{units.map(unitButton)}</div>)}
            </div>
          }))}
        </section>
      })}</div>
      {selected&&<aside className="ps-surface ps-preview" ref={previewRef} aria-label="Selected unit details">
        <header><h2>Unit {selected.name}</h2><button className="ps-icon-button" type="button" aria-label="Close unit preview" onClick={()=>setSelectedId('')}><Icon name="close"/></button></header>
        <p>{selectedBuilding?.name} · {selectedFloor?.name}</p><UnitStatus status={selected.status}/>
        <dl><div><dt>Resident</dt><dd>{resident?.fullName??(selected.status==='occupied'||selected.status==='reserved'?(residentState==='loading'?'Loading…':residentState==='error'?'Unavailable':'No matching current lease'):'Unassigned')}</dd></div>
          <div><dt>{resident?resident.billingFrequency==='monthly'?'Monthly rent':'Lease rent ('+resident.billingFrequency+')':'Default rent'}</dt><dd>{resident?(resident.rent===null?'Not recorded':money(resident.rent)):(selected.default_rent_amount===null?'Not set':money(selected.default_rent_amount))}</dd></div>
          {resident&&<div><dt>{currentBillingMonth().label} invoice</dt><dd>{invoice||'Checking…'}</dd></div>}
        </dl>
        {resident&&<Link className="ps-button ps-primary" to={'/tenants/'+resident.tenantId+'?view=invoices'}>View tenant ledger <Icon name="arrow_forward"/></Link>}
        <button type="button" className="ps-button ps-secondary" onClick={()=>setMeterOpen(true)}><Icon name="data_usage"/> Meter readings &amp; consumption</button>
      </aside>}
    </div>}
    {builder&&<DashboardQuickAddFlow kind={builder.kind} organizationId={organizationId} context={{property,structure,buildingId:builder.buildingId,floorId:builder.floorId}} onClose={()=>{setBuilder(null);clearIntent();void refresh()}} onCreated={result=>saved(result.units_created+' vacant '+(result.units_created===1?'unit':'units')+' created successfully.')}/>}

  </div>
}
