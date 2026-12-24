import WorkspaceIcon from './WorkspaceIcon'
import mark from '../assets/dwellio-mark.svg'

export default function WorkspaceRecovery({retry, signOut, standalone=false, loading=false}:{
  retry:()=>void; signOut:()=>void; standalone?:boolean; loading?:boolean
}) {
  return <div className={standalone?'workspace-recovery standalone':'workspace-recovery'}>
    {standalone&&<header className="recovery-brand"><img src={mark} alt=""/><strong>dwellio<span>.</span></strong></header>}
    <section className="workspace-recovery-panel" role={loading?'status':'alert'}>
      <span className="workspace-recovery-symbol" aria-hidden="true"><WorkspaceIcon name={loading?'progress_activity':'cloud_off'}/></span>
      <h1>{loading?'Checking workspace access…':'Access temporarily unavailable'}</h1>
      <p>{loading?'Verifying your workspace.':'We couldn’t load your workspace right now. Please check your connection and try again.'}</p>
      {!loading&&<button className="workspace-primary" type="button" onClick={retry}><WorkspaceIcon name="refresh"/> Retry</button>}
      <button className="workspace-secondary" type="button" onClick={signOut}>Sign out</button>
    </section>
  </div>
}
