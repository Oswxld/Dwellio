import type { ReactNode } from 'react'
import { DwellioBrand } from './MeridianAuth'

export type SecurityIconName = 'arrow_back' | 'lock' | 'clock' | 'wifi_off' | 'check' | 'key' | 'logout' | 'chevron' | 'help'

export function SecurityIcon({name}: {name: SecurityIconName}) {
  const paths: Record<SecurityIconName, ReactNode> = {
    arrow_back: <><path d="m12 19-7-7 7-7M5 12h14"/></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    wifi_off: <><path d="M3 3l18 18M2 9a15 15 0 0 1 5-3m4-1a15 15 0 0 1 11 4M5 13a11 11 0 0 1 5-2m5 0a11 11 0 0 1 4 2M8 17a6 6 0 0 1 5-2"/><circle cx="12" cy="20" r=".6" fill="currentColor"/></>,
    check: <><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></>,
    key: <><circle cx="8" cy="9" r="5"/><path d="m12 13 8 8m-3-3 3-3m-6 0 3-3"/></>,
    logout: <><path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5m4-12 4 4-4 4m-6-4h12"/></>,
    chevron: <path d="m9 18 6-6-6-6"/>,
    help: <><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 5 2c-1 1-2 1-2 3m0 3v.2"/></>,
  }
  return <svg className="meridian-auth-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

export function TenantSecurityFrame({children, back, locked = false, profile = false, recovery = false}: {
  children: ReactNode; back?: ReactNode; locked?: boolean; profile?: boolean; recovery?: boolean
}) {
  return <main className={`meridian-auth tenant-security-frame ${profile ? 'tenant-security-profile' : ''} ${recovery ? 'tenant-security-recovery' : ''}`}>
    <div className="tenant-security-layout">
      <header className="tenant-security-header">
        {back && <div>{back}</div>}
        <DwellioBrand/>
        {locked && <div className="tenant-security-lock"><SecurityIcon name="lock"/><span className="tenant-lock-short">First sign-in</span><span className="tenant-lock-long">Password update required before home access</span></div>}
      </header>
      <section className="tenant-security-body">{children}</section>
      <footer className="tenant-security-credit">By Meridian Software and Innovations</footer>
    </div>
  </main>
}

export function TenantAuthNotice({tone, title, children}: {tone:'warning'|'success'; title:string; children:ReactNode}) {
  return <div className={`tenant-auth-notice tenant-auth-notice-${tone}`} role={tone==='success'?'status':'alert'}>
    <SecurityIcon name={tone==='success'?'check':'clock'}/>
    <div><strong>{title}</strong><p>{children}</p></div>
  </div>
}
