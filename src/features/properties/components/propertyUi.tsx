import type { ReactNode } from 'react'
import Icon from '../../../components/WorkspaceIcon'
import type { OrganizationProperty } from '../data/propertiesRepository'
import type { PropertyUnit } from '../data/propertyStructureRepository'
import apartments from '../../../assets/dwellio-apartments.svg'

export const unitStates = [
  {key:'occupied',label:'Occupied',icon:'person'},
  {key:'vacant',label:'Vacant',icon:'door_open'},
  {key:'reserved',label:'Reserved',icon:'event_available'},
  {key:'under_maintenance',label:'Maintenance',icon:'build'},
  {key:'unavailable',label:'Unavailable',icon:'lock'},
] as const
export type UnitState=typeof unitStates[number]['key']
export function PropertyStatus({status}:{status:OrganizationProperty['status']}){
  const a=status==='active', m=status==='under_maintenance'
  return <span className={'ps-badge '+(a?'ps-good':m?'ps-warn':'ps-neutral')}><Icon name={a?'check_circle':m?'build':'pause_circle'}/>{a?'Active':m?'Under maintenance':status==='deleted'?'Deleted':'Inactive'}</span>
}
export function UnitStatus({status}:{status:PropertyUnit['status']}){
  const state=unitStates.find(s=>s.key===status)
  return <span className={'ps-badge ps-status-'+status}><Icon name={state?.icon??'lock'}/>{state?.label??'Unavailable'}</span>
}
export function PropertyMiniature(){return <span className="ps-miniature" aria-hidden="true"><img src={apartments} alt=""/></span>}
export function propertyLocation(p:OrganizationProperty){
  return [...new Set([p.address,p.city,p.county].filter((x):x is string=>!!x?.trim()).map(x=>x.trim()))].join(' · ')||'Location not added'
}
export function StateCard({icon,title,description,children,error=false}:{icon:string;title:string;description:string;children?:ReactNode;error?:boolean}){
  return <section className={'ps-surface ps-state'+(error?' ps-state-error':'')} role={error?'alert':undefined}>
    <span className="ps-state-icon"><Icon name={icon}/></span><h2>{title}</h2><p>{description}</p>{children&&<div className="ps-state-actions">{children}</div>}
  </section>
}
export function PropertyLoading({label='Loading property inventory…'}:{label?:string}){
  return <div className="ps-loading" aria-busy="true" aria-label={label}><p role="status"><Icon name="progress_activity"/>{label}</p>
    <div className="ps-surface ps-skeleton"><i/><i/><i className="ps-skeleton-bar"/></div>
    <div className="ps-surface ps-skeleton ps-skeleton-rows">{[0,1,2,3].map(n=><div key={n}><i/><i/></div>)}</div>
  </div>
}
export function SearchField({label,value,onChange,placeholder}:{label:string;value:string;onChange:(value:string)=>void;placeholder:string}){
  return <label className="ps-search"><Icon name="search"/><input type="search" aria-label={label} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder}/>{value&&<button className="ps-icon-button" type="button" aria-label={'Clear '+label.toLowerCase()} onClick={()=>onChange('')}><Icon name="close"/></button>}</label>
}
