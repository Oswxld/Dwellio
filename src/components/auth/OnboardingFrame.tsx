import type { ReactNode } from 'react'
import { DwellioBrand } from './MeridianAuth'
import organisationArt from '../../assets/dwellio-setup-organisation.svg'
import propertyArt from '../../assets/dwellio-setup-property.svg'
import buildingsArt from '../../assets/dwellio-setup-buildings.svg'
import propertyMobile from '../../assets/dwellio-setup-property-mobile.svg'
import buildingsMobile from '../../assets/dwellio-setup-buildings-mobile.svg'
import type { BuildingSetup } from '../../types/domain'

const steps = ['Organisation', 'Property', 'Buildings', 'Floors & counts', 'Name units']
export type SetupStep = 1 | 2 | 3 | 4 | 5

export function SetupIcon({name}: {name:'back'|'forward'|'building'|'folder'|'generate'|'refresh'|'plus'|'minus'|'error'|'chevron'|'down'|'up'|'check'|'grid'}) {
  const paths: Record<typeof name, ReactNode> = {
    back: <path d="m12 19-7-7 7-7m-7 7h14"/>,
    forward: <path d="m12 5 7 7-7 7m7-7H5"/>,
    building: <><path d="M3 21h18M5 21V8h6V3h8v18M8 12h1m-1 4h1m5-9h2m-2 4h2m-2 4h2m-2 6v-3h2v3"/></>,
    folder: <path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v10H3z"/>,
    generate: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14m6-14v14"/></>,
    refresh: <path d="M20 7v5h-5M19.5 12a8 8 0 1 0-2.5 6M20 7l-3-3"/>,
    plus: <path d="M12 5v14M5 12h14"/>,
    minus: <path d="M5 12h14"/>,
    error: <><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.01"/></>,
    chevron: <path d="m9 18 6-6-6-6"/>,
    down: <path d="m6 9 6 6 6-6"/>,
    up: <path d="m6 15 6-6 6 6"/>,
    check: <path d="m5 12 5 5L19 8"/>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  }
  return <svg className="setup-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function Progress({step, compact=false}: {step:SetupStep;compact?:boolean}) {
  return <nav aria-label={compact?'Mobile setup progress':'Setup progress'} className={compact?'setup-progress-compact':'setup-progress-desktop'}>
    <div className="setup-progress-caption"><strong>Step {step} of 5</strong>{!compact && <span>{step===2?'First property':step===4?'Configure buildings':steps[step-1]}</span>}</div>
    <div className="setup-progress-track" role="progressbar" aria-label="Setup progress" aria-valuenow={step} aria-valuemin={1} aria-valuemax={5}>
      {steps.map((label,i)=><i key={label} className={i<step?'complete':''}/>)}
    </div>
    {!compact && <ol className="setup-progress-labels">{steps.map((label,i)=><li key={label} className={i+1<step?'complete':''} aria-current={i+1===step?'step':undefined}>{i+1}. {label}</li>)}</ol>}
  </nav>
}

export function OnboardingFrame({step, orgName, propertyName, address, count, buildings, generating, preview, children}:{
  step:SetupStep;orgName:string;propertyName:string;address:string;count:number|null;buildings:BuildingSetup[];generating:boolean;preview?:ReactNode;children:ReactNode
}) {
  const org=orgName.trim()||'Untitled organisation'
  const property=propertyName.trim()||'Untitled property'
  const ready=count!==null&&buildings.length===count&&!generating
  const names=ready?buildings.map((b,i)=>b.name.trim()||`Building ${i+1}`):[]
  const countText=count===null?'Choose a building count':`${count} building${count===1?'':'s'}`
  const unitCount=buildings.reduce((total,b)=>total+b.floors.reduce((subtotal,f)=>subtotal+f.unitCount,0),0)
  const mobileTitle=step===1?org:step===2?property:generating?'Generating buildings…':step>3?`${unitCount} units · ${countText}`:names.length?names.join(', '):count===null?'Buildings':countText
  const art=step===1?organisationArt:step===2||count===1?propertyArt:buildingsArt
  if(step===5)return <main className="meridian-setup setup-naming-shell">
    <div className="setup-naming-main"><header className="setup-brand-header"><div className="setup-brand-lockup"><DwellioBrand/><span className="setup-badge">Setup</span></div><Progress step={step} compact/><span className="setup-naming-step">Step 5 of 5 · Name units</span></header>{children}</div>
    <footer className="setup-credit">By Meridian Software and Innovations</footer>
  </main>
  return <main className={`meridian-setup ${step===4?'setup-config-shell':''}`}>
    <div className="setup-grid">
      <section className="setup-left" aria-label={`${steps[step-1]} setup`}>
        <header className="setup-brand-header"><DwellioBrand/><span className="setup-badge">Setup</span><Progress step={step} compact/></header>
        <Progress step={step}/>
        <section className="setup-mobile-preview" aria-label="Structure preview">
          <div><small>{step===1?'Setup · Organisation':step===2?org:`${org} · ${property}`}</small><strong>{mobileTitle}</strong></div>
          {step===1?<svg width="64" height="56" viewBox="0 0 64 56" fill="none" aria-hidden="true"><rect x="6" y="10" width="52" height="40" rx="6" fill="#FCFDF9"/><path d="M20 50V28C20 21.3726 25.3726 16 32 16C38.6274 16 44 21.3726 44 28V50H20Z" fill="#E4EAE3" stroke="#C8D3CC" strokeWidth="1.5" strokeDasharray="3 3"/><circle cx="48" cy="18" r="4" fill="#F1B661"/></svg>:<img src={step===2||count===1?propertyMobile:buildingsMobile} alt=""/>}
        </section>
        {children}
      </section>
      <aside className="setup-preview" aria-label="Organisation hierarchy preview">
        <div className="setup-preview-header"><span>Structure preview</span><span>{step===1?'0 properties yet':step===2?'1 property':step===4?`${unitCount} units`:generating?`Splitting into ${count} blocks…`:ready?countText:count===null?'No buildings queued':countText+' queued'}</span></div>
        {step===4?preview:<div className="setup-art"><img src={art} alt=""/>
          {step===1?<><strong className="setup-preview-label">{org}</strong><p>Your first property will sit inside this organisation folder.</p></>:step===2?<div className="setup-chips"><span>{org}</span><SetupIcon name="chevron"/><span>{property}</span></div>:names.length?<div className="setup-chips">{names.slice(0,8).map((name,i)=><span key={i}>{name}</span>)}{names.length>8&&<span>+{names.length-8} more</span>}</div>:!generating&&<p>Generate building fields to name each block inside {property}.</p>}
        </div>}
        <dl className="setup-structure"><div><dt>Organisation</dt><dd>{org}</dd></div>{step>=2&&<div><dt>Property</dt><dd>{property}{step===2&&address.trim()?` · ${address.trim()}`:''}</dd></div>}{step===3&&ready&&<div><dt>Buildings</dt><dd>{names.join(', ')}</dd></div>}{step>=4&&<div><dt>Total units</dt><dd>{unitCount} units</dd></div>}</dl>
      </aside>
    </div>
    <footer className="setup-credit">By Meridian Software and Innovations</footer>
  </main>
}
