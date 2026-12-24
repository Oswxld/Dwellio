import { useEffect, useRef, useState } from 'react'
import {
  getTenantOrganizationCode, managedUsernamePattern, manageTenantAccount, ManagedTenantRequestError,
  type CredentialReceipt, type ManagedTenantAccount, type ManagedTenantAction,
} from '../../../lib/managedTenantAccounts'
import ResidentSheet from './ResidentSheet'
import { Icon } from './tenantUi'

type Action=Exclude<ManagedTenantAction,'status'>
type PortalState='unprovisioned'|'active'|'pending'|'suspended'|'locked'
const states={unprovisioned:['Not provisioned','person_off','neutral'],active:['Active','check_circle','success'],pending:['Must change password','password','warning'],suspended:['Suspended','block','error'],locked:['Login locked','lock','warning']} as const
export function portalState(account:ManagedTenantAccount):PortalState {
  if(!account.username)return 'unprovisioned'
  if(!account.is_active)return 'suspended'
  if(account.login_locked)return 'locked'
  return account.must_change_password?'pending':'active'
}
export function portalActions(state:PortalState):Action[] {
  switch(state){
    case 'active':return ['reset','revoke_sessions','suspend']
    case 'pending':case 'locked':return ['reset','suspend']
    case 'suspended':return ['activate']
    case 'unprovisioned':return ['provision']
  }
}
const actions:Record<Action,{label:string;title:string;icon:string;description:string;impact:string[]}> = {
  provision:{label:'Create login',title:'Create tenant login?',icon:'person_add',description:'Issue a username and one-time temporary password.',impact:['Any previous email-based tenant link will be detached; the Auth user and profile remain unchanged.','The tenant must choose a new password or PIN at first sign-in.']},
  reset:{label:'Reset password',title:'Reset password?',icon:'lock_reset',description:'Issues a one-time password and requires a change on next sign-in.',impact:['The current password stops working immediately and existing portal sessions are revoked.','A new temporary password is shown once on the next screen.','The tenant must set a new password or PIN on next sign-in.']},
  revoke_sessions:{label:'Sign out all sessions',title:'Sign out all sessions?',icon:'logout',description:'Revokes active sessions across all phones and browsers.',impact:['All current portal sessions are revoked.','The tenant can sign in again with their existing credentials.']},
  suspend:{label:'Suspend login',title:'Suspend login?',icon:'block',description:'Blocks portal sign-in while keeping the tenancy record intact.',impact:['Portal sign-in is blocked and existing sessions are revoked.','Tenancy, billing and unit assignment records remain unchanged.']},
  activate:{label:'Reactivate login',title:'Reactivate login?',icon:'check_circle',description:'Allows the tenant to sign in again with existing credentials.',impact:['Portal sign-in is enabled again.','Previously revoked sessions remain revoked.']}
}
function Badge({state}:{state:PortalState}){const [label,icon,tone]=states[state];return <span className={'ra-badge ra-'+tone}><Icon name={icon}/>{label}</span>}
function Row({label,value}:{label:string;value:React.ReactNode}){return <div className="ra-row"><dt>{label}</dt><dd>{value}</dd></div>}
export function PortalIdentity({account,code}:{account:ManagedTenantAccount;code:string}){
  const state=portalState(account)
  return <section className="ra-panel"><dl><Row label="Access status" value={<Badge state={state}/>}/><Row label="Organisation code" value={code}/><Row label="Username" value={account.username??'Not provisioned'}/>{state==='active'&&<Row label="Last sign-in" value="Not available"/>}</dl>
    {state==='active'&&<p className="ra-muted">Existing passwords cannot be revealed. Reset password to issue a one-time password.</p>}
    {state==='pending'&&<div className="ra-note ra-warning"><Icon name="info"/>The tenant has a temporary password and must choose their own password or PIN on next sign-in.</div>}
  </section>
}
export function PortalControls({state,username,onUsername,onAction,error,busy}:{state:PortalState;username:string;onUsername:(v:string)=>void;onAction:(a:Action)=>void;error:string;busy:boolean}){
  return <>
    {state==='suspended'&&<div className="ra-note ra-error"><Icon name="info"/><div><strong>Portal sign-in is blocked</strong><p>Tenancy and billing records remain intact. Reactivate login to restore portal access.</p></div></div>}
    {state==='locked'&&<div className="ra-note ra-warning"><Icon name="lock"/><div><strong>Login locked</strong><p>Reset the password to unlock the account and issue a temporary password.</p></div></div>}
    <section className="ra-controls"><h2>Access controls</h2>
      {state==='unprovisioned'&&<div className="ra-field"><label htmlFor="portal-username">Portal username</label><input id="portal-username" autoComplete="off" maxLength={64} value={username} disabled={busy} onChange={e=>onUsername(e.target.value.toLowerCase())} placeholder="john.kamau" aria-invalid={!!error} aria-describedby="portal-username-note"/><p id="portal-username-note" className={error?'ra-invalid':'ra-muted'}>{error||'3–64 letters, numbers, dots, underscores or hyphens. No email is required.'}</p></div>}
      {portalActions(state).map(action=><div className={'ra-action'+(action==='suspend'?' ra-danger-action':'')} key={action}><strong>{state==='pending'&&action==='reset'?'Issue new temporary password':actions[action].label}</strong><p>{state==='pending'&&action==='reset'?'Replaces the unused temporary password if it was lost.':actions[action].description}</p><button className={'ra-button '+(action==='suspend'?'ra-danger':action==='activate'||action==='provision'?'ra-primary':'')} disabled={busy} onClick={()=>onAction(action)}>{actions[action].label}</button></div>)}
      {state==='suspended'&&<div className="ra-action ra-disabled-action"><strong>Reset password</strong><p>Reactivate the login first before issuing a temporary password.</p><button type="button" className="ra-button" disabled>Reset password</button></div>}
    </section>
  </>
}
export function SensitiveActionConfirmation({action,resident,username,unit}:{action:Action;resident:string;username:string;unit:string}){
  return <><section className="ra-panel"><dl><Row label="Tenant" value={resident+' ('+username+')'}/><Row label="Unit" value={unit}/><Row label="Selected action" value={actions[action].label}/></dl></section><div className="ra-note ra-warning"><Icon name={actions[action].icon}/><div><strong>Impact of {actions[action].label.toLowerCase()}</strong><ul>{actions[action].impact.map(line=><li key={line}>{line}</li>)}</ul></div></div></>
}
export function PortalReceipt({receipt,revealed,copied,copyError,onReveal,onCopy}:{receipt:CredentialReceipt;revealed:boolean;copied:boolean;copyError:boolean;onReveal:()=>void;onCopy:()=>void}){
  return <><section className="ra-panel ra-receipt"><div className="ra-between"><h2>One-time login details</h2><span className="ra-badge ra-neutral"><Icon name="visibility_off"/>Shown once</span></div>
    <dl><Row label="Organisation code" value={receipt.organization_code}/><Row label="Username" value={receipt.username}/><Row label="Temporary password" value={<span className="ra-secret">{revealed?receipt.temporary_password:'••••••••••••'}</span>}/></dl>
    <button type="button" className="ra-button" onClick={onReveal}><Icon name={revealed?'visibility_off':'visibility'}/>{revealed?'Hide password':'Reveal password'}</button>
    <button type="button" className={'ra-button'+(copied?' ra-success':'')} onClick={onCopy}><Icon name={copied?'check':'content_copy'}/>{copied?'Copied login details':'Copy login details'}</button>
    <p role="status" className="ra-muted">{copyError?'Could not copy. Reveal the password to copy it manually.':copied?'Ready to paste into a private message. No email or SMS is sent automatically.':'Share privately with the tenant. No email or SMS is sent automatically.'}</p></section>
    <div className="ra-note ra-warning"><Icon name="warning"/><div><strong>Temporary password disappears when you leave</strong><p>The tenant must set a new password or PIN on next sign-in.</p></div></div></>
}
export function PortalFailure({denied,resident,uncertain,onRetry,onClose}:{denied:boolean;resident:string;uncertain:boolean;onRetry:()=>void;onClose:()=>void}){
  return <div className="ra-failure" role="alert"><span className="ra-failure-icon"><Icon name={denied?'lock':'cloud_off'}/></span><h2>{denied?'Access denied':'Could not load portal access'}</h2><p>{denied?'You do not have permission to manage this resident’s portal account. Contact an authorized organisation administrator.':uncertain?'We could not confirm the account change. Reload its status before repeating the action.':'We couldn’t reach the portal access status for '+resident+'. Check your connection and try again.'}</p>{!denied&&<button className="ra-button ra-primary" onClick={onRetry}><Icon name="refresh"/>Retry</button>}<button className="ra-button" onClick={onClose}>Back to resident record</button></div>
}
function verifyAccount(account:ManagedTenantAccount,organizationId:string,tenantId:string){
  if(!account||account.organization_id!==organizationId||account.tenant_id!==tenantId||typeof account.managed_auth_enabled!=='boolean'||(account.username!==null&&(typeof account.username!=='string'||typeof account.is_active!=='boolean'||typeof account.must_change_password!=='boolean')))throw new Error('Account details could not be verified.')
}

export default function TenantAccountPanel({organizationId,tenantId,residentName,unitContext,onUsernameChange}:{organizationId:string;tenantId:string;residentName:string;unitContext:string;onUsernameChange?:(value:string)=>void}){
  const [account,setAccount]=useState<ManagedTenantAccount|null>(null),[code,setCode]=useState(''),[open,setOpen]=useState(false)
  const [loading,setLoading]=useState(true),[failure,setFailure]=useState(false),[denied,setDenied]=useState(false),[uncertain,setUncertain]=useState(false),[reload,setReload]=useState(0)
  const [username,setUsername]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState('')
  const [confirmation,setConfirmation]=useState<Action|null>(null),[busy,setBusy]=useState(false),guard=useRef(false)
  const [receiptTitle,setReceiptTitle]=useState('Login details ready')
  const [receipt,setReceipt]=useState<CredentialReceipt|null>(null),[revealed,setRevealed]=useState(false),[copied,setCopied]=useState(false),[copyError,setCopyError]=useState(false)
  const live=useRef(true), receiptGeneration=useRef(0)
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  const context=residentName+' · '+unitContext
  useEffect(()=>{
    let active=true
    setLoading(true);setFailure(false);setDenied(false);setAccount(null);setCode('')
    manageTenantAccount(tenantId,'status').then(async result=>{
      verifyAccount(result.account,organizationId,tenantId);const slug=await getTenantOrganizationCode(organizationId)
      if(!active)return
      setAccount(result.account);setCode(slug);setUncertain(false)
    }).catch(err=>{if(active){setFailure(true);setDenied(err instanceof ManagedTenantRequestError&&err.status===403)}}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
  },[organizationId,tenantId,reload])
  useEffect(()=>{onUsernameChange?.(account?account.username??'Not provisioned':loading?'Loading…':'Unavailable')},[account,loading,onUsernameChange])
  function close(){if(guard.current)return;receiptGeneration.current++;setReceipt(null);setRevealed(false);setCopied(false);setCopyError(false);setConfirmation(null);setError('');setMessage('');setOpen(false)}
  function request(action:Action){
    if(!account||guard.current||!portalActions(portalState(account)).includes(action))return
    if(action==='provision'&&!managedUsernamePattern.test(username.trim().toLowerCase())){setError('Use 3–64 letters, numbers, dots, underscores or hyphens, starting with a letter or number.');return}
    setError('');setMessage('');setConfirmation(action)
  }
  async function perform(){
    if(!confirmation||!account||guard.current||!portalActions(portalState(account)).includes(confirmation))return
    const action=confirmation
    guard.current=true;setBusy(true)
    try{
      const result=await manageTenantAccount(tenantId,action,action==='provision'?username.trim().toLowerCase():undefined)
      if(!live.current)return
      verifyAccount(result.account,organizationId,tenantId)
      if((action==='reset'||action==='provision')&&(!result.account.username||typeof result.temporary_password!=='string'||!result.temporary_password))throw new Error('No temporary password received.')
      setAccount(result.account);setConfirmation(null)
      if((action==='reset'||action==='provision')&&result.temporary_password&&result.account.username){setReceiptTitle(action==='reset'?'Password reset complete':'Tenant login created');receiptGeneration.current++;setReceipt({organization_code:code,username:result.account.username,temporary_password:result.temporary_password});setRevealed(false);setCopied(false);setCopyError(false)}
      else setMessage('Tenant portal access updated.')
    }catch(err){
      if(live.current&&action==='provision'&&err instanceof ManagedTenantRequestError&&err.status===400){setConfirmation(null);setError('Check the username and try again.')}
      else if(live.current){const forbidden=err instanceof ManagedTenantRequestError&&err.status===403;setConfirmation(null);setAccount(null);setCode('');setFailure(true);setDenied(forbidden);setUncertain(!forbidden)}
    }finally{guard.current=false;if(live.current)setBusy(false)}
  }
  async function copy(){
    if(!receipt)return
    const current=receipt,generation=receiptGeneration.current
    try{await navigator.clipboard.writeText('Organisation code: '+current.organization_code+'\nUsername: '+current.username+'\nTemporary password: '+current.temporary_password);if(live.current&&generation===receiptGeneration.current){setCopied(true);setCopyError(false)}}
    catch{if(live.current&&generation===receiptGeneration.current){setCopyError(true);setCopied(false)}}
  }
  const title=receipt?receiptTitle:confirmation?actions[confirmation].title:'Tenant portal access'
  return <section className="rp-card ra-summary"><header><h3>Tenant portal access</h3><button className="rp-button" onClick={()=>setOpen(true)}><Icon name="settings"/>Manage access</button></header>
    {account?<dl className="rp-rows"><Row label="Access status" value={<Badge state={portalState(account)}/>}/><Row label="Organisation code" value={code}/><Row label="Username" value={account.username??'Not provisioned'}/></dl>:<p className="ra-muted">{loading?'Loading login details…':denied?'Access denied':'Portal access unavailable'}</p>}
    {open&&<ResidentSheet title={title} context={context} busy={busy} onClose={close} footer={receipt?<button className="ra-button ra-primary" onClick={close}>Done <Icon name="check"/></button>:confirmation?<><button className={'ra-button '+(confirmation==='suspend'?'ra-danger-solid':confirmation==='reset'?'ra-warning-solid':'ra-primary')} disabled={busy} onClick={()=>void perform()}>{busy?<><Icon name="progress_activity" className="ra-spin"/>Working…</>:actions[confirmation].label}</button><button className="ra-button" disabled={busy} onClick={()=>setConfirmation(null)}>Cancel</button></>:undefined}>
      {receipt?<PortalReceipt receipt={receipt} revealed={revealed} copied={copied} copyError={copyError} onReveal={()=>setRevealed(v=>!v)} onCopy={()=>void copy()}/>:confirmation&&account?<SensitiveActionConfirmation action={confirmation} resident={residentName} username={account.username??username} unit={unitContext}/>:loading?<div role="status" className="ra-note"><Icon name="progress_activity" className="ra-spin"/>Loading portal access…</div>:failure||!account?<PortalFailure denied={denied} resident={residentName} uncertain={uncertain} onRetry={()=>setReload(v=>v+1)} onClose={close}/>:<>
        {message&&<div role="status" className="ra-note ra-success"><Icon name="check_circle"/>{message}</div>}
        <PortalIdentity account={account} code={code}/><PortalControls state={portalState(account)} username={username} onUsername={v=>{setUsername(v);setError('')}} onAction={request} error={error} busy={busy}/>
      </>}
    </ResidentSheet>}
  </section>
}
