import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase'

type Schedule={day:number;drafts:number}
async function schedule(org:string,day?:number):Promise<Schedule>{
 const {data,error}=await supabase.rpc('dwellio_v2_billing_schedule',{p_org:org,p_day:day??null}).abortSignal(AbortSignal.timeout(10000))
 if(error||!Number.isInteger(data?.day)||!Number.isInteger(data?.drafts))throw Error('Schedule unavailable')
 return data
}
export default function BillingAutomation({org}:{org:string}){
 const [state,setState]=useState<Schedule|null>(null)
 const [day,setDay]=useState(0),[busy,setBusy]=useState(false),[notice,setNotice]=useState('')
 useEffect(()=>{
  let live=true
  schedule(org).then(s=>{if(live){setState(s);setDay(s.day)}}).catch(()=>{if(live)setNotice('Schedule unavailable. Refresh subscription to retry.')})
  return ()=>{live=false}
 },[org])
 async function save(){
  setBusy(true);setNotice('')
  try{setState(await schedule(org,day));setNotice('Schedule saved.')}
  catch{setState(null);setNotice('Could not confirm changes. Refresh subscription to check.')}
  finally{setBusy(false)}
 }
 return <article className="payment-setting-card">
  <h2>Monthly rent drafts</h2>
  <p>Open a draft for each active property on the selected day, or the last day of a shorter month. You review readings and approve bills before sending.</p>
  {state&&<>
   {state.drafts>0&&<p role="status">{state.drafts} drafts this month. <Link to="/billing">Review in Billing</Link></p>}
   <label>Monthly schedule <select disabled={busy} value={day} onChange={e=>{setDay(Number(e.target.value));setNotice('')}}>
    <option value={0}>Off</option>
    {Array.from({length:31},(_,i)=><option key={i} value={i+1}>Day {i+1}</option>)}
   </select></label>
   <small>If the day has passed, the next run opens this month’s missing drafts. Existing cycles stay unchanged.</small>
   <button type="button" className="primary" disabled={busy||day===state.day} onClick={()=>void save()}>{busy?'Saving…':'Save schedule'}</button>
  </>}
  {notice&&<p role="status">{notice}</p>}
 </article>
}
