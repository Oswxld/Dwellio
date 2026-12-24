import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from '../../../components/WorkspaceIcon'
import type { PropertyUnit } from '../data/propertyStructureRepository'
import {
  fetchUnitBillingBreakdown,
  fetchUnitBillingCycles,
  type UnitBillingBreakdown,
  type UnitBillingCycle,
  type UnitMeterUsage,
  type UnitServiceUsage,
  type UnitReadingHistory,
} from '../data/unitBillingRepository'
import { PropertyLoading, StateCard, UnitStatus } from './propertyUi'

type Props = {
  propertyId: string
  propertyName: string
  unit: PropertyUnit
  buildingName: string
  floorName: string
  onClose: () => void
}

export function currency(value: number | null) {
  return value === null ? '—' : 'KSh ' + value.toLocaleString('en-KE', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })
}
function number(value: number | null) {
  return value === null ? '—' : value.toLocaleString('en-KE', { maximumFractionDigits: 3 })
}
function monthLabel(date: string) {
  return new Date(date + 'T12:00:00').toLocaleDateString('en-KE', { month: 'long', year: 'numeric' })
}
function shortDate(value: string) {
  return new Date(value + 'T12:00:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })
}
function cycleLabel(cycle: UnitBillingCycle) {
  return monthLabel(cycle.period_start) + (['invoiced','sent','closed'].includes(cycle.status) ? ' (Finalised)' : ' (Draft)')
}

function Badge({kind,label,icon}:{kind:'good'|'warn'|'neutral';label:string;icon:string}){
  return <span className={'ps-badge ps-'+kind}><Icon name={icon}/>{label}</span>
}

function ChargeStatus({kind}:{kind:UnitServiceUsage['chargeKind']|UnitMeterUsage['amountKind']}){
  if(kind==='billed')return <Badge kind="good" icon="check_circle" label="Billed"/>
  if(kind==='draft')return <Badge kind="neutral" icon="receipt_long" label="Draft"/>
  if(kind==='estimate')return <Badge kind="warn" icon="data_usage" label="Estimated from readings"/>
  if(kind==='configured')return <Badge kind="neutral" icon="tune" label="Configured · not billed"/>
  return <Badge kind="warn" icon="warning" label="Unavailable"/>
}

function MeterIllustration({reading}:{reading:number|null}){
  return <svg className="ub-meter-icon" width="48" height="48" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <rect x="4" y="18" width="40" height="12" rx="3" fill="#C8D3CC"/>
    <circle cx="24" cy="24" r="17" fill="#FCFDF9" stroke="#105B4B" strokeWidth="2.5"/>
    <circle cx="24" cy="24" r="13" fill="#F5F6F1" stroke="#C8D3CC"/>
    <rect x="15" y="17" width="18" height="6" rx="1.5" fill="#122E29"/>
    <text x="24" y="21.5" textAnchor="middle" fill="#FCFDF9" fontSize="4.8" fontFamily="Inter, sans-serif" fontWeight="600">{reading!==null&&String(reading).length<=6?String(reading):'—'}</text>
    <circle cx="24" cy="29" r="3.5" fill="#D9F1E4" stroke="#105B4B"/>
    <path d="M24 29L26 27" stroke="#C86D51" strokeWidth="1.2" strokeLinecap="round"/>
  </svg>
}
function BillingLink({to,children='Go to Billing'}:{to:string;children?:string}){
  return <Link className="ps-back ub-link" to={to}>{children}<Icon name="arrow_forward"/></Link>
}

function readingType(reading:UnitReadingHistory,cycle:UnitBillingCycle|null){
  if(reading.type==='opening')return {label:'Opening reading',kind:'neutral' as const,icon:'event_available'}
  if(cycle&&reading.cycleId===cycle.id)return {label:'Current reading',kind:'good' as const,icon:'data_usage'}
  if(cycle&&reading.cycleLabel&&reading.cycleLabel<cycle.period_start)return {label:'Previous reading',kind:'neutral' as const,icon:'data_usage'}
  return {label:'Periodic reading',kind:'neutral' as const,icon:'data_usage'}
}
export function MeterHistory({meter,serviceName,cycle,unitName,location,billingTo,onBack}:{
  meter:UnitMeterUsage;serviceName:string;cycle:UnitBillingCycle|null;unitName:string;location:string;billingTo:string;onBack:()=>void
}){
  return <section className="ub-detail" aria-label={serviceName+' meter history'}>
    <button className="ps-back ub-back" type="button" onClick={onBack}><Icon name="arrow_back"/> Back to Unit {unitName}</button>
    <div className="ub-heading"><div><p className="ub-context">Unit {unitName} · Meter {meter.serial}</p><h1>Meter history</h1><p>{location}</p></div><MeterIllustration reading={meter.current}/></div>
    {meter.history.length===0?
      <StateCard icon="data_usage" title="No recorded history" description={'Meter '+meter.serial+' has no readings yet. Once an opening or monthly reading is entered in Billing, it will appear here.'}><BillingLink to={billingTo}/></StateCard>:
      <>
        <p>Read-only audit log in descending order. Enter new readings in Billing.</p>
        <div className="ps-surface ub-history" role="table" aria-label="Meter reading history">
          <div className="ub-history-head" role="row"><span role="columnheader">Date</span><span role="columnheader">Reading</span><span role="columnheader">Type</span><span role="columnheader">Billing month</span></div>
          {meter.history.map(reading=>{
            const status=readingType(reading,cycle)
            return <div className="ub-history-row" key={reading.id} role="row">
              <span role="cell" className="ub-history-date">{shortDate(reading.date)}</span>
              <strong role="cell" className="ub-history-value">{number(reading.value)}</strong>
              <span role="cell" className="ub-history-type"><Badge {...status}/></span>
              <span role="cell" className="ub-history-month">{reading.cycleLabel?monthLabel(reading.cycleLabel):reading.type==='opening'?'Opening / baseline':'Cycle unavailable'}</span>
            </div>
          })}
        </div>
        <div className="ub-history-footer"><p>Need to record a new meter reading?</p><BillingLink to={billingTo}/></div>
      </>
    }
  </section>
}

export function MeterCard({meter,service,cycle,billingTo,onHistory}:{
  meter:UnitMeterUsage;service:UnitServiceUsage;cycle:UnitBillingCycle|null;billingTo:string;onHistory:()=>void
}){
  const [formulaOpen,setFormulaOpen]=useState(false)
  const calculationReady=meter.consumption!==null&&meter.rate!==null&&meter.amount!==null
  const missing=meter.current===null||meter.previous===null
  const month=cycle?monthLabel(cycle.period_start):'No billing cycle'
  return <section className="ps-surface ub-card" aria-label={service.name+' meter '+meter.serial}>
    <div className="ub-service-header">
      <div className="ub-service-name"><MeterIllustration reading={meter.current??meter.previous}/><div><h2>{service.name}</h2><p>Meter {meter.serial}{cycle?' · '+month:''}</p></div></div>
      <div className="ub-charge"><strong>{currency(meter.amount)}</strong><ChargeStatus kind={meter.amountKind}/>{meter.status!=='active'&&<Badge kind="neutral" icon="pause_circle" label={meter.status.replaceAll('_',' ')}/>}</div>
    </div>
    {meter.rate!==null&&<p className="ub-rate">Rate <strong>{currency(meter.rate)} / unit</strong></p>}
    <div className="ub-metrics">
      <div><span>Previous</span><strong>{number(meter.previous)}</strong></div>
      <div><span>Current</span><strong className={cycle&&meter.current===null?'ub-warning-text':''}>{cycle&&meter.current===null?'Missing':number(meter.current)}</strong></div>
      <div><span>Consumption</span><strong>{meter.consumption===null?'—':number(meter.consumption)+' units'}</strong></div>
    </div>
    {calculationReady?
      <>
        <div className="ub-formula"><strong>{number(meter.consumption)} × {currency(meter.rate)} = {currency(meter.amount)}</strong></div>
        <button className="ub-disclosure" type="button" aria-expanded={formulaOpen} onClick={()=>setFormulaOpen(v=>!v)}><Icon name="data_usage"/> How this is calculated <Icon name={formulaOpen?'expand_less':'expand_more'}/></button>
        {formulaOpen&&<div className="ub-explanation"><strong>Formula: (Current reading − Previous reading) × Unit rate</strong>
          <p>{meter.current!==null&&meter.previous!==null?'('+number(meter.current)+' − '+number(meter.previous)+') = ':'Recorded consumption: '}{number(meter.consumption)} units × {currency(meter.rate)} = {currency(meter.amount)}.</p>
          <p>{meter.amountKind==='billed'?'This uses the recorded billed calculation.':meter.amountKind==='draft'?'This uses the recorded draft calculation, not a final invoice.':'This is estimated from recorded readings and the applicable rate, not a billed charge.'}</p>
        </div>}
      </>:
      cycle?<div className="ub-warning" role="status"><Icon name="warning"/><div>{meter.current===null?'Missing reading for '+month+'. Record the current meter reading in Billing to calculate this charge.':meter.previous===null?'No previous or opening reading is available. A baseline is required to calculate consumption.':meter.rate===null?'No applicable rate is available for this billing month.':'These readings do not yield a valid consumption calculation. Review the readings in Billing.'}{missing&&<BillingLink to={billingTo}/>}</div></div>:
        <p>No billing period selected. Opening readings can still be inspected in meter history.</p>
    }
    <div className="ub-history-action">
      <div><strong>Meter reading history</strong><p>Read-only audit log</p></div>
      <button className="ps-back ub-link" type="button" onClick={onHistory}>View meter history ({meter.history.length} readings)<Icon name="chevron_right"/></button>
    </div>
  </section>
}

export function FixedService({service}:{service:UnitServiceUsage}){
  return <section className="ps-surface ub-card ub-fixed" aria-label={service.name+' fixed service'}>
    <div className="ub-service-header">
      <div className="ub-service-name"><span className="ub-fixed-icon"><Icon name="receipt_long"/></span><div><div className="ub-fixed-title"><h2>{service.name}</h2><Badge kind="neutral" icon="lock" label="Fixed"/></div><p>Flat charge · No meter readings</p></div></div>
      <div className="ub-charge"><strong>{currency(service.chargedAmount??service.applicableRate)}</strong><ChargeStatus kind={service.chargeKind}/></div>
    </div>
    {(!service.isActive||service.applicability==='off'||service.applicability==='optional')&&<p>{!service.isActive?'Inactive service':service.applicability==='off'?'Service disabled':'Optional service'}</p>}
  </section>
}

export default function UnitBillingPanel({propertyId,propertyName,unit,buildingName,floorName,onClose}:Props){
  const [cycles,setCycles]=useState<UnitBillingCycle[]>([])
  const [selectedCycleId,setSelectedCycleId]=useState<string|null>(null)
  const [data,setData]=useState<UnitBillingBreakdown|null>(null)
  const [loadingCycles,setLoadingCycles]=useState(true)
  const [loadingData,setLoadingData]=useState(false)
  const [error,setError]=useState(false)
  const [retry,setRetry]=useState(0)
  const [historyMeterId,setHistoryMeterId]=useState<string|null>(null)
  useEffect(()=>{
    let cancelled=false
    setLoadingCycles(true);setError(false);setData(null)
    void fetchUnitBillingCycles(propertyId,unit.id).then(next=>{
      if(cancelled)return
      setCycles(next)
      const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit'}).formatToParts(new Date())
      const todayMonth=parts.find(p=>p.type==='year')?.value+'-'+parts.find(p=>p.type==='month')?.value
      const preferred=next.find(c=>c.period_start.startsWith(todayMonth))??next.find(c=>c.period_start.slice(0,7)<todayMonth)??next[0]
      setSelectedCycleId(old=>next.some(c=>c.id===old)?old:preferred?.id??null)
    }).catch(()=>{if(!cancelled)setError(true)}).finally(()=>{if(!cancelled)setLoadingCycles(false)})
    return()=>{cancelled=true}
  },[propertyId,unit.id,retry])
  useEffect(()=>{
    if(loadingCycles||error)return
    let cancelled=false
    setLoadingData(true);setData(null)
    void fetchUnitBillingBreakdown(propertyId,unit.id,cycles,selectedCycleId).then(next=>{if(!cancelled)setData(next)}).catch(()=>{if(!cancelled)setError(true)}).finally(()=>{if(!cancelled)setLoadingData(false)})
    return()=>{cancelled=true}
  },[propertyId,unit.id,cycles,selectedCycleId,loadingCycles,error])
  const location=[propertyName,buildingName,floorName].join(' → ')
  const configurationTo='/properties/'+encodeURIComponent(propertyId)+'#billing-services'
  const cycle=data?.selectedCycle??null
  const billingTo='/billing?'+new URLSearchParams({property:propertyId,...(cycle?{month:cycle.period_start.slice(0,7)}:{})}).toString()
  const matchingService=data?.services.find(s=>s.meters.some(m=>m.id===historyMeterId))
  const matchingMeter=matchingService?.meters.find(m=>m.id===historyMeterId)
  function switchMonth(id:string){
    setError(false);setData(null);setHistoryMeterId(null);setSelectedCycleId(id||null)
  }
  const loading=loadingCycles||loadingData||!data
  const noUnitCycles=unit.status==='vacant'&&data&&!data.hasUnitBillingRecords
  if(matchingMeter&&matchingService&&!error&&!loading)return <MeterHistory meter={matchingMeter} serviceName={matchingService.name} cycle={cycle} unitName={unit.name} location={location} billingTo={billingTo} onBack={()=>setHistoryMeterId(null)}/>
  return <section className="ub-detail" aria-label={'Unit '+unit.name+' billing details'}>
    <div className="ub-top">
      <button className="ps-back ub-back" type="button" onClick={onClose}><Icon name="arrow_back"/> Back to units</button>
      {cycles.length>0&&<label className="ub-cycle">Billing month<select aria-label="Billing month" value={selectedCycleId??''} disabled={loadingCycles||error} onChange={e=>switchMonth(e.target.value)}>{cycles.map(c=><option value={c.id} key={c.id}>{cycleLabel(c)}</option>)}</select></label>}
    </div>
    <div className="ub-unit-heading"><p className="ub-context">{location}</p><div className="ub-heading"><h1>Unit {unit.name}</h1><UnitStatus status={unit.status}/></div><div className="ub-rent"><span>Default unit rent</span><strong>{currency(unit.default_rent_amount)}</strong></div><p className="ub-audit-note">Audit view · Lease amount in Tenants</p></div>
    {error?
      <section className="ub-error" role="alert"><h2><Icon name="warning"/> Could not load unit details</h2><p>We could not fetch the latest service charges and meter reading history for Unit {unit.name}. Check your connection and try again.</p><button className="ps-button ps-primary" type="button" onClick={()=>{setData(null);setLoadingCycles(true);setError(false);setRetry(v=>v+1)}}><Icon name="refresh"/> Retry</button></section>:
      loading?<PropertyLoading label="Loading unit details…"/>:
        <>
          {(!cycle||noUnitCycles)&&<StateCard icon="event_available" title="No billing cycles" description={noUnitCycles&&cycle?'This unit has no recorded monthly billing activity yet. Service charges and meter breakdowns will appear after its first billing cycle.':'No billing cycle has been created for this property yet. Service charges and meter breakdowns will appear after the first cycle runs.'}/>}
          {data.invoiceNumber&&<div className="ub-invoice"><Icon name="check_circle"/> Finalised invoice: <strong>{data.invoiceNumber}</strong></div>}
          {data.services.length===0?
            <StateCard icon="tune" title="No configured services" description={propertyName+' does not have any fixed or metered services configured yet. Add services in property configuration.'}><Link className="ps-button ps-secondary" to={configurationTo}>Open property configuration <Icon name="arrow_forward"/></Link></StateCard>:
            data.services.map(service=>{
              const separateCharge=service.chargedAmount!==null&&(service.meters.length!==1||service.meters[0]?.amount!==service.chargedAmount||service.meters[0]?.amountKind!==service.chargeKind)
              return <div className="ub-service" key={service.id}>
              {service.method==='fixed'?<FixedService service={service}/>:
                <>
                  {(!service.isActive||service.applicability==='off'||service.applicability==='optional'||separateCharge)&&<div className="ub-service-summary"><strong>{service.name}</strong>{!service.isActive&&<Badge kind="neutral" icon="pause_circle" label="Inactive"/>}{service.applicability==='off'&&<Badge kind="neutral" icon="pause_circle" label="Service disabled"/>}{service.applicability==='optional'&&<Badge kind="neutral" icon="tune" label="Optional service"/>}{separateCharge&&<><span>Recorded service charge</span><strong>{currency(service.chargedAmount)}</strong><ChargeStatus kind={service.chargeKind}/></>}</div>}
                  {service.meters.length===0?<StateCard icon="tune" title={'No meter configured for '+service.name} description={'Configure a meter for Unit '+unit.name+' in Billing services.'}><Link className="ps-back" to={configurationTo}>Open property configuration <Icon name="arrow_forward"/></Link></StateCard>:
                    service.meters.map(meter=><MeterCard key={meter.id+':'+(selectedCycleId??'none')} meter={meter} service={service} cycle={noUnitCycles?null:cycle} billingTo={billingTo} onHistory={()=>setHistoryMeterId(meter.id)}/>)}
                </>}
            </div>})}
        </>
    }
  </section>
}
