import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

type Options={receipts:boolean;reminders:boolean;accepted:number;uncertain:number;failed:number}
async function preferences(org:string,changes?:Pick<Options,'receipts'|'reminders'>):Promise<Options>{
  const {data,error}=await supabase.rpc('dwellio_v2_sms_options',{
    p_org:org,...(changes?{p_receipts:changes.receipts,p_reminders:changes.reminders}:{})
  }).abortSignal(AbortSignal.timeout(10000))
  if(error||typeof data?.receipts!=='boolean'||typeof data.reminders!=='boolean')throw Error('SMS settings unavailable')
  return data
}

export default function TenantSmsSettings({organizationId}:{organizationId:string}){
  const [options,setOptions]=useState<Options|null>(null)
  const [receipts,setReceipts]=useState(false),[reminders,setReminders]=useState(false)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false)
  const [reload,setReload]=useState(0)
  useEffect(()=>{
    let live=true
    setSaved(false);setError('');setOptions(null)
    preferences(organizationId).then(value=>{
      if(live){setOptions(value);setReceipts(value.receipts);setReminders(value.reminders)}
    }).catch(()=>{if(live)setError('Could not load tenant SMS settings.')})
    return()=>{live=false}
  },[organizationId,reload])
  async function save(){
    if(!options||busy)return
    setBusy(true);setError('');setSaved(false)
    try{
      const value=await preferences(organizationId,{receipts,reminders})
      setOptions(value);setSaved(true)
    }catch{setOptions(null);setError('Could not confirm this change. Reload settings to check.')}
    finally{setBusy(false)}
  }
  return <article className="payment-setting-card">
    <h2>Tenant SMS</h2>
    <p>Included in your subscription. Invoice summaries, receipts and reminders share a monthly limit per tenant. No top-ups or extra charges.</p>
    {error?<p role="alert">{error}</p>:!options?<p role="status">Loading SMS settings…</p>:<>
      <label className="payment-check"><input type="checkbox" checked={receipts} disabled={busy} onChange={e=>{setReceipts(e.target.checked);setSaved(false)}}/>Confirm new rent payments by SMS</label>
      <label className="payment-check"><input type="checkbox" checked={reminders} disabled={busy} onChange={e=>{setReminders(e.target.checked);setSaved(false)}}/>Remind tenants on the due date if they still owe money</label>
      <small>Invoice summaries still require your approval in Billing. Once the monthly allowance is used, further texts are skipped. Tenants can still check the portal.</small>
      <dl><dt>This month</dt><dd>{options.accepted} accepted by provider · {options.uncertain} awaiting verification · {options.failed} failed</dd></dl>
      <button type="button" className="primary" disabled={busy||(receipts===options.receipts&&reminders===options.reminders)} onClick={()=>void save()}>{busy?'Saving…':'Save SMS preferences'}</button>
      {saved&&<p role="status">SMS preferences saved.</p>}
    </>}
    <button type="button" className="payment-refresh" disabled={busy} onClick={()=>setReload(n=>n+1)}>Reload SMS settings</button>
  </article>
}
