import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import mark from '../../assets/dwellio-mark.svg'
import courtyard from '../../assets/dwellio-courtyard.svg'
import tenantDoorway from '../../assets/dwellio-tenant-doorway.svg'
import tenantKey from '../../assets/dwellio-tenant-key.svg'

export function DwellioBrand() {
  return <div className="meridian-auth-brand"><img src={mark} alt=""/><span>dwellio<i aria-hidden="true"/></span></div>
}

type Portal = 'landlord' | 'tenant'

/** The same entry shell for all authentication states, without changing session scope. */
export function MeridianAuth({ children, portal, busy = false, hideMobileSwitch = false, tenantCredentials = false, expired = false }: {
  children: ReactNode; portal?: Portal; busy?: boolean; hideMobileSwitch?: boolean; tenantCredentials?: boolean; expired?: boolean
}) {
  return <main className="meridian-auth">
    <div className={`meridian-auth-layout ${tenantCredentials ? "meridian-tenant-credentials" : ""} ${expired ? "meridian-tenant-expired" : ""}`}>
      <section className="meridian-auth-art" aria-label={tenantCredentials ? "Dwellio resident doorway" : "Dwellio courtyard"}>
        <p>{tenantCredentials ? "Your home, in order." : "Your property, in order."}</p>
        <img className="meridian-courtyard-desktop" src={tenantCredentials ? tenantDoorway : courtyard} alt=""/>
        <svg className="meridian-courtyard-mobile" width="88" height="68" viewBox="0 0 88 68" fill="none" aria-hidden="true">
          <rect x="8" y="14" width="72" height="54" rx="6" fill="#FCFDF9"/>
          <rect x="18" y="24" width="14" height="18" rx="3" fill="#F1B661"/>
          <path d="M42 68V42C42 35.3726 47.3726 30 54 30C60.6274 30 66 35.3726 66 42V68H42Z" fill="#0B4337"/>
        </svg>
        <span className="meridian-auth-credit">By Meridian Software and Innovations</span>
      </section>
      <section className="meridian-auth-entry" aria-label={portal === 'tenant' ? 'Tenant account' : 'Dwellio account'}>
        <div className="meridian-auth-content">
          <div className="meridian-auth-brand-row"><DwellioBrand/>{tenantCredentials && !expired && <img className="meridian-tenant-mobile-key" src={tenantKey} alt=""/>}</div>
          {portal && <nav aria-label="Account portal" className={`meridian-auth-switch ${hideMobileSwitch ? 'meridian-auth-switch-desktop' : ''}`}>
            {([['landlord','Landlord / Manager','/login'],['tenant','Tenant','/tenant/login']] as const).map(([value,label,to]) => busy
              ? <span key={value} className={portal === value ? 'selected' : ''} aria-disabled="true">{label}</span>
              : <Link key={value} to={to} className={portal === value ? 'selected' : ''} aria-current={portal === value ? 'page' : undefined}>{label}</Link>)}
          </nav>}
          {children}
        </div>
      </section>
      <footer className="meridian-auth-mobile-credit">By Meridian Software and Innovations</footer>
    </div>
  </main>
}

export function AuthHeading({ title, children, compact = false }: {title: string; children?: ReactNode; compact?: boolean}) {
  return <div className={`meridian-auth-heading ${compact ? 'meridian-auth-heading-compact' : ''}`}><h1>{title}</h1>{children && <p>{children}</p>}</div>
}

export function AuthAlert({children, id}: {children: ReactNode; id?: string}) {
  return <div className="meridian-auth-alert" role="alert" id={id}>
    <svg className="meridian-auth-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 7v6m0 3v.2" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round"/></svg><div>{children}</div>
  </div>
}

export function AuthPassword({label, hint, fieldError, visibilityLabel = "password", ...props}: InputHTMLAttributes<HTMLInputElement> & {label: string; hint?: string; fieldError?: string; visibilityLabel?: string}) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  return <div className="meridian-auth-field">
    <label htmlFor={id}>{label}</label>
    <div className="meridian-auth-password">
      <input {...props} id={id} aria-describedby={[props['aria-describedby'], hint ? id+'-hint' : '', fieldError ? id+'-error' : ''].filter(Boolean).join(' ') || undefined} type={visible && !props.disabled ? 'text' : 'password'}/>
      <button type="button" disabled={props.disabled} aria-label={(visible ? 'Hide ' : 'Show ')+visibilityLabel} aria-pressed={visible} onClick={()=>setVisible(v=>!v)}>
        <svg className="meridian-auth-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{visible && <path d="m3 3 18 18" strokeWidth="2.2"/>}</svg>
      </button>
    </div>
    {hint && <small id={id+'-hint'}>{hint}</small>}
    {fieldError && <small className="meridian-auth-field-error" id={id+'-error'}>{fieldError}</small>}
  </div>
}

export function AuthSubmit({ children, busy = false, disabled = false }: {children: ReactNode; busy?: boolean; disabled?: boolean}) {
  return <button className="meridian-auth-primary" type="submit" disabled={busy || disabled} aria-busy={busy}>
    {busy && <span className="meridian-auth-progress" aria-hidden="true"/>}{children}
  </button>
}

export function AuthRestoring({ description, onSwitch, onContinue, switching = false, error }: {
  description?: string; onSwitch?: () => void; onContinue?: () => void; switching?: boolean; error?: string
}) {
  return <MeridianAuth>
    <section className="meridian-auth-panel" aria-label="Restoring session">
      <div className="meridian-auth-status-row" role="status">
        <span className="meridian-auth-status-icon"><span className="meridian-auth-progress" aria-hidden="true"/></span>
        <div><h1 className="meridian-auth-loading-title">Restoring session…</h1><p>{description || 'Checking for an existing session.'}</p></div>
      </div>
      <div className="meridian-auth-skeleton" aria-hidden="true"><i/><i/></div>
      {error && <AuthAlert>{error}</AuthAlert>}
      {onSwitch && <button className="meridian-auth-secondary" type="button" disabled={switching} onClick={onSwitch}>{switching ? 'Signing out…' : 'Use another account'}</button>}
      {onContinue && <button className="meridian-auth-text" type="button" onClick={onContinue}>Continue with this account</button>}
    </section>
  </MeridianAuth>
}
