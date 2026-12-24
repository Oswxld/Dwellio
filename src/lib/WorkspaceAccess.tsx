import {createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode} from 'react'
import {Link, Navigate, useLocation} from 'react-router-dom'
import {supabase} from './supabase'
import WorkspaceRecovery from '../components/WorkspaceRecovery'

type Decision = {
  organization_id: string
  state: 'active' | 'off' | 'grace' | 'limited'
  pause_on: string | null
  can_manage: boolean
  can_create: boolean
}
type Access = {decision: Decision | null; failed: boolean; refresh: () => void}
const Context = createContext<Access | null>(null)

export function useWorkspaceAccess(){
  const access=useContext(Context)
  if(!access) throw new Error('Missing workspace access provider')
  return {...access, canCreate:access.decision?.can_create===true}
}

export function WorkspaceAccessProvider({organizationId,children}:{organizationId:string; children:ReactNode}){
  const [decision,setDecision]=useState<Decision|null>(null)
  const [failed,setFailed]=useState(false)
  const sequence=useRef(0)
  const {pathname}=useLocation()
  const refresh=useCallback(()=>{
    const current=++sequence.current
    void (async()=>{
      try{
        const {data,error}=await supabase.rpc('dwellio_v2_workspace_access',{p_org:organizationId}).abortSignal(AbortSignal.timeout(10000))
        if(error||data?.organization_id!==organizationId||!['active','off','grace','limited'].includes(data.state)
          ||data.can_create!==(data.state!=='limited')||typeof data.can_manage!=='boolean'
          ||(data.state==='grace'&&!/^\d{4}-\d\d-\d\d$/.test(data.pause_on)))throw Error('Invalid access response')
        if(current===sequence.current){setDecision(data);setFailed(false)}
      }catch{
        if(current===sequence.current){setDecision(null);setFailed(true)}
      }
    })()
  },[organizationId])
  useEffect(()=>{
    refresh()
    window.addEventListener('focus',refresh)
    const timer=window.setInterval(()=>{if(!document.hidden)refresh()},300000)
    return ()=>{sequence.current++;window.removeEventListener('focus',refresh);window.clearInterval(timer)}
  },[refresh,pathname])
  return <Context.Provider value={{decision,failed,refresh}}>{children}</Context.Provider>
}

export function CreationGate({children}:{children:ReactNode}){
  const {canCreate,decision,failed,refresh}=useWorkspaceAccess()
  if(!decision)return <WorkspaceRecovery standalone loading={!failed} retry={refresh} signOut={()=>void supabase.auth.signOut({scope:'local'})}/>
  return canCreate?<>{children}</>:<Navigate replace to="/tenants"/>
}

export function WorkspaceNotice(){
  return <AccessMessage {...useWorkspaceAccess()}/>
}

export function AccessMessage({decision,failed,refresh}:Access){
  const {pathname}=useLocation()
  if(!failed&&decision?.state!=='grace'&&decision?.state!=='limited')return null
  const grace=decision?.state==='grace'
  const date=grace?new Intl.DateTimeFormat('en-KE',{dateStyle:'medium',timeZone:'UTC'}).format(new Date(decision.pause_on+'T00:00:00Z')):''
  return <aside className="workspace-access-notice" role="status">
    {failed?<>Workspace access could not be checked. <button type="button" className="font-bold underline" onClick={refresh}>Try again</button></>:<>
      <strong>{grace?'Subscription grace period':'Creation paused'}</strong>
      <p>{grace?'New records will pause at 00:00 Nairobi time on '+date+' unless payment is confirmed.':'Adding properties, units, tenants, leases and billing cycles requires a paid subscription. Existing records and rent payments remain available.'}</p>
      {decision?.can_manage
        ?pathname!=='/settings/subscription'&&<Link className="font-bold underline" to="/settings/subscription">Manage subscription</Link>
        :<span>Ask an owner or admin to review the subscription.</span>}
    </>}
  </aside>
}
