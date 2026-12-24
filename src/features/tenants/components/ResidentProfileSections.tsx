import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { TenantLease, TenantProfile, TenantMoveOutRequest } from '../data/tenantManagementRepository'
import { fetchAccountStatement, type StatementEntry } from '../../finance/statementRepository'
import { eventDateLabel, frequencyLabel, identificationLabel, noticeForLease, residentActivity, residentTenancies, tenancyProgress } from '../data/tenantProfilePresentation'
import { Icon, dateLabel, initials, leaseStatus, money } from './tenantUi'
import TenantAccountPanel from './TenantAccountPanel'
import './resident-profile-stitch.css'

export type ResidentTab = 'overview' | 'invoices' | 'lease' | 'requests' | 'moveout' | 'history'
export const residentTabs: {id:ResidentTab;title:string}[] = [
  {id:'overview',title:'Overview'}, {id:'invoices',title:'Billing & Balances'},
  {id:'lease',title:'Lease Details'}, {id:'requests',title:'Move-out Requests'},
  {id:'moveout',title:'Inspection & Settlement'}, {id:'history',title:'Tenancy History'},
]

function ResidentStatus({status,former=false}:{status?:string;former?:boolean}) {
  const pending = status==='pending_confirmation'||status==='pending_acceptance'
  const active = status==='active'
  const waiting = pending||status==='notice_given'||status==='not_moved_in_yet'
  const completed = status==='expired'||status==='terminated'
  return <span className={'rp-status '+(active?'rp-good':waiting?'rp-warning':'rp-neutral')}>
    <Icon name={active?'check_circle':waiting?'schedule':completed?'task_alt':'history'}/>
    {former?'Former tenant':pending?'Pending':completed?'Completed':status?leaseStatus(status):'No current tenancy'}
  </span>
}
function Row({label,value}:{label:string;value:ReactNode}) {return <div className="rp-row"><dt>{label}</dt><dd>{value}</dd></div>}
function Card({title,children,action}:{title:string;children:ReactNode;action?:ReactNode}) {
  return <section className="rp-card"><header><h2>{title}</h2>{action}</header>{children}</section>
}
function UnitName({name}:{name:string}) {return <strong className="rp-unit">{/^unit\b/i.test(name)?name:'Unit '+name}</strong>}

export function ResidentUnavailable({organizationName,onRetry}:{organizationName?:string;onRetry?:()=>void}) {
  return <div className="rp-page rp-unavailable">
    <Link to="/tenants" className="rp-back"><Icon name="arrow_back"/>Back to tenants</Link>
    <section className="rp-card rp-empty rp-unavailable-card" role="alert">
      <span className="rp-empty-icon rp-neutral"><Icon name={onRetry?'cloud_off':'person_off'}/></span>
      <h1>{onRetry?'Could not load resident details':'Tenant record unavailable'}</h1>
      <p>{onRetry?'We could not load the resident record right now. Try again or return to the tenant directory.':`This resident record could not be loaded or is no longer part of ${organizationName||'your organisation'}. Return to the tenant directory to select another resident.`}</p>
      {onRetry&&<button className="rp-button rp-primary" onClick={onRetry}><Icon name="refresh"/>Retry</button>}
      <Link to="/tenants" className="rp-button"><Icon name="arrow_back"/>Back to tenants</Link>
    </section>
  </div>
}

export function ResidentHeader({profile,lease,former,tab,onEdit,onTab,onRefresh}:{profile:TenantProfile;lease:TenantLease|null;former:boolean;tab:ResidentTab;onEdit:()=>void;onTab:(tab:ResidentTab)=>void;onRefresh?:()=>void}) {
  const values=[
    {label:'Agreed rent',value:lease?money(lease.rent_amount):'—'},
    {label:'Outstanding',value:profile.invoices.length===0&&['pending_confirmation','pending_acceptance'].includes(lease?.status??'')&&profile.balance===0?'Not yet billed':money(profile.balance),debt:profile.balance!==null&&profile.balance>0},
    {label:'Lease ends',value:dateLabel(lease?.end_date)},
    {label:'Deposit agreed',value:lease?money(lease.deposit_amount):'—'},
  ]
  return <>
    <Link to="/tenants" className="rp-back"><Icon name="arrow_back"/>Back to tenants</Link>
    <section className="rp-card rp-summary" aria-label="Resident summary">
      <div className="rp-header-top">
        <div className="rp-person"><span className="rp-avatar">{initials(profile.tenant.full_name)}</span>
          <div><div className="rp-name"><h1>{profile.tenant.full_name}</h1><ResidentStatus status={lease?.status} former={former}/></div>
            <p>{lease?<>{lease.propertyName} · {lease.buildingName} · {lease.floorName} · <UnitName name={lease.unitName}/></>:'No active unit assignment'}</p>
          </div>
        </div>
        {tab==='invoices'&&onRefresh&&<button className="rp-button" onClick={onRefresh}><Icon name="refresh"/>Refresh</button>}
        {tab==='overview'&&<button className="rp-button rp-edit-top" onClick={onEdit}><Icon name="edit"/>Edit details</button>}
      </div>
      <dl className="rp-metrics">{values.map(m=><div key={m.label}><dt>{m.label}</dt><dd className={m.debt?'rp-debt':''}>{m.value}</dd></div>)}</dl>
      {profile.balance===null&&<p className="rp-balance-warning">Recorded outstanding balance unavailable. <button onClick={()=>onTab('invoices')} className="rp-text-button">View billing</button></p>}
    </section>
    <nav className="rp-tabs" aria-label="Resident sections">{residentTabs.map(item=><Link key={item.id} to={'?view='+item.id} aria-current={tab===item.id?'page':undefined}>{item.title}</Link>)}</nav>
    <label className="rp-mobile-tabs"><span>Resident section</span><select value={tab} onChange={e=>onTab(e.target.value as ResidentTab)}>{residentTabs.map((item,index)=><option key={item.id} value={item.id}>{index+1}. {item.title}{item.id===tab?' (current)':''}</option>)}</select></label>
  </>
}
export function ResidentNotice({request,onReview}:{request:TenantMoveOutRequest;onReview:()=>void}) {
  return <section className="rp-card rp-notice" aria-label="Move-out notice">
    <Icon name="move_item"/><div><h3>Move-out notice submitted for {dateLabel(request.proposed_move_out_date)}</h3><p>Submitted {eventDateLabel(request.submitted_at)}. Review dates and inspection scheduling.</p></div>
    <button className="rp-button" onClick={onReview}>Review notice</button>
  </section>
}
export function NoCurrentTenancy({profile,onHistory}:{profile:TenantProfile;onHistory:()=>void}) {
  const {lastEnded}=residentTenancies(profile)
  return <section className="rp-card rp-empty rp-former-empty" aria-label="No current tenancy"><span className="rp-empty-icon rp-neutral"><Icon name="contract_delete"/></span>
    <h2>No current tenancy</h2><p>{lastEnded?`${profile.tenant.full_name}’s previous tenancy ${lastEnded.move_out_date?'ended on '+dateLabel(lastEnded.move_out_date):'is no longer active (lease end date '+dateLabel(lastEnded.end_date)+')'}. View past leases in Tenancy History.`:`${profile.tenant.full_name} has no current or accepted tenancy on record.`}</p>
    <button className="rp-button rp-primary" onClick={onHistory}><Icon name="history"/>View tenancy history</button>
  </section>
}

export function ResidentOverview({profile,organizationId,lease,onEdit,onReview}:{profile:TenantProfile;organizationId:string;lease:TenantLease|null;onEdit:()=>void;onReview:()=>void}) {
  const [username,setUsername]=useState('Loading…')
  const [entries,setEntries]=useState<StatementEntry[]>([])
  const [activityState,setActivityState]=useState<'loading'|'ready'|'error'>('loading')
  const [activityRevision,setActivityRevision]=useState(0)
  useEffect(()=>{
    let live=true
    setActivityState('loading');setEntries([])
    fetchAccountStatement({mode:'landlord',organizationId,tenantId:profile.tenant.id},null,0)
      .then(result=>{if(live){setEntries(result.entries);setActivityState('ready')}})
      .catch(()=>{if(live)setActivityState('error')})
    return ()=>{live=false}
  },[organizationId,profile.tenant.id,activityRevision])
  const notice=noticeForLease(profile,lease)
  const recent=residentActivity(profile,entries)
  return <>
    {notice?.status==='pending'&&<ResidentNotice request={notice} onReview={onReview}/>}
    <div className="rp-overview-grid">
      <div className="rp-column">
        <Card title="Tenant details" action={<button className="rp-text-button rp-edit-inline" onClick={onEdit}><Icon name="edit"/>Edit</button>}>
          <dl className="rp-rows">
            <Row label="Full name" value={profile.tenant.full_name}/>
            <Row label="Portal username" value={username}/>
            <Row label="Phone" value={<a href={'tel:'+profile.tenant.phone}>{profile.tenant.phone}</a>}/>
            <Row label="Email" value={profile.tenant.email?<a href={'mailto:'+profile.tenant.email}>{profile.tenant.email}</a>:'Not provided'}/>
            <Row label={identificationLabel(profile.tenant.identification_type)} value={profile.maskedIdentification===undefined?'Unavailable':profile.maskedIdentification??'Not provided'}/>
          </dl>
        </Card>
        <Card title={profile.contacts.length>1?'Emergency contacts':'Emergency contact'}>
          {profile.contacts.length?profile.contacts.map((contact,index)=><dl key={index} className="rp-rows">
            <Row label="Contact name" value={contact.full_name}/><Row label="Relationship" value={contact.relationship}/>
            <Row label="Phone number" value={<a href={'tel:'+contact.phone}>{contact.phone}</a>}/>
          </dl>):<p className="rp-muted">No emergency contact on record.</p>}
        </Card>
      </div>
      <div className="rp-column">
        <Card title="Property assignment">{lease?<dl className="rp-rows"><Row label="Property" value={lease.propertyName}/><Row label="Building & floor" value={lease.buildingName+' · '+lease.floorName}/><Row label="Unit" value={<UnitName name={lease.unitName}/>}/></dl>:<p className="rp-muted">No active unit assignment.</p>}</Card>
        <Card title="Recent activity">
          {recent.length?<ul className="rp-activity">{recent.map(item=><li key={item.id}><Icon className={'rp-activity-'+item.tone} name={item.icon}/><div><strong>{item.title}</strong><p>{item.detail}</p></div></li>)}</ul>:<p className="rp-muted">{activityState==='loading'?'Loading activity…':activityState==='error'?'No invoice or notice activity recorded.':'No recent activity recorded.'}</p>}
          {activityState==='error'&&<p className="rp-muted">Payment activity unavailable. <button type="button" className="rp-text-button" onClick={()=>setActivityRevision(n=>n+1)}>Retry</button></p>}
        </Card>
      </div>
    </div>
    <TenantAccountPanel organizationId={organizationId} tenantId={profile.tenant.id} onUsernameChange={setUsername} residentName={profile.tenant.full_name} unitContext={lease?lease.propertyName+' · Unit '+lease.unitName:'No active unit assignment'}/>
  </>
}

export function ResidentLeaseDetails({lease,profile,onHistory,today}:{lease:TenantLease|null;profile:TenantProfile;onHistory:()=>void;today?:string}) {
  if(!lease)return <NoCurrentTenancy profile={profile} onHistory={onHistory}/>
  const progress=tenancyProgress(lease,today), notice=noticeForLease(profile,lease)
  const hasNotice=!!notice||!!lease.notice_date||!!lease.move_out_date
  return <div className="rp-column">
    <Card title="Tenancy progress">
      {progress?<div className="rp-progress">
        <div className="rp-progress-line"><p>{progress.elapsed} of {progress.total} days elapsed · {progress.remaining} days remaining until {dateLabel(lease.end_date)}</p><strong>{progress.percent}%</strong></div>
        <div className="rp-progress-track" role="progressbar" aria-label="Tenancy term elapsed" aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100}><span style={{width:progress.percent+'%'}}/></div>
        <div className="rp-dates"><span>Start: {dateLabel(lease.start_date)}</span><span>{progress.before?'Not started':progress.ended?'Lease end date passed':progress.remaining+' days left'}</span><span>End: {dateLabel(lease.end_date)}</span></div>
      </div>:<p className="rp-muted">Lease progress unavailable.</p>}
      {['pending_confirmation','pending_acceptance'].includes(lease.status)&&<p className="rp-muted">Proposed lease dates; the resident has not yet accepted this tenancy.</p>}
    </Card>
    <div className="rp-lease-grid">
      <Card title="Current lease terms"><dl className="rp-rows">
        <Row label="Lease start date" value={dateLabel(lease.start_date)}/><Row label="Lease end date" value={dateLabel(lease.end_date)}/>
        <Row label="Agreed rent" value={money(lease.rent_amount)}/><Row label="Agreed security deposit" value={money(lease.deposit_amount)}/>
        <Row label="Billing frequency" value={frequencyLabel(lease.billing_frequency)}/><Row label="Due day & grace period" value={`Day ${lease.due_day} · ${lease.grace_period_days} grace days`}/>
      </dl></Card>
      <Card title="Notice & planned departure">
        {hasNotice?<><div className="rp-lease-notice"><Icon name="move_item"/><p>{notice?.status==='pending'?'A move-out notice is awaiting review.':'A move-out notice is recorded on this tenancy.'}</p></div>
          <dl className="rp-rows"><Row label="Notice submitted" value={notice?eventDateLabel(notice.submitted_at):dateLabel(lease.notice_date)}/>
            <Row label="Planned departure" value={dateLabel(notice?.proposed_move_out_date||lease.move_out_date)}/>
            <Row label="Notice status" value={notice?.status==='pending'?'Pending review':notice?.status==='accepted'?'Accepted':'Recorded'}/>
          </dl></>:<p className="rp-muted">No move-out notice recorded for this tenancy.</p>}
      </Card>
    </div>
  </div>
}

export function ResidentHistory({profile}:{profile:TenantProfile}) {
  const {history}=residentTenancies(profile)
  if(!history.length)return <section className="rp-card rp-empty"><span className="rp-empty-icon rp-neutral"><Icon name="history"/></span><h2>No tenancy history yet</h2><p>Completed and active leases will appear here once {profile.tenant.full_name} accepts their first tenancy proposal.</p></section>
  return <section className="rp-card rp-history"><header><h2>Tenancy history</h2><span>{history.length} {history.length===1?'tenancy':'tenancies'} · Most recent first</span></header>
    <div>{history.map(lease=><article className="rp-history-row" key={lease.id}>
      <span className="rp-history-icon"><Icon name="door_front"/></span>
      <div className="rp-history-info"><div><h3>{lease.propertyName} · <UnitName name={lease.unitName}/></h3><ResidentStatus status={lease.status}/></div>
        <p>{lease.buildingName} · {lease.floorName}</p><p>{dateLabel(lease.start_date)} – {dateLabel(lease.end_date)}</p>
      </div>
      <div className="rp-history-rent"><strong>{money(lease.rent_amount)}</strong><span>{frequencyLabel(lease.billing_frequency)}</span></div>
    </article>)}</div>
  </section>
}
