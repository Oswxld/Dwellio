import {useEffect,useRef,useState} from 'react'
import {downloadCsv} from './csv'
import {fetchAccountStatement,type AccountStatement,type StatementScope,type StatementEntry} from './statementRepository'

export default function StatementExport({scope,statement,month}:{
 scope:StatementScope;statement:AccountStatement;month:string
}){
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const generation=useRef(0)
 useEffect(()=>()=>{generation.current++},[])
 async function save(){
  if(busy)return
  setBusy(true);setError('')
  const token=++generation.current
  try{
   const entries:StatementEntry[]=[]
   const seen=new Set<string>()
   const changed='The account changed or a page is incomplete. Refresh before exporting.'
   if(statement.activity_count>100000+statement.limit)throw Error('Choose an activity month to export this account.')
   // Re-read from page one when multiple pages are needed. A partial file
   // would make the on-screen balance hard to reconcile.
   while(entries.length<statement.activity_count){
    const page=statement.activity_count<=statement.limit&&statement.offset===0
     ?statement:await fetchAccountStatement(scope,month||null,entries.length,statement.limit)
    if(token!==generation.current)return
    if(page.activity_count!==statement.activity_count||page.as_of!==statement.as_of||
     JSON.stringify(page.summary)!==JSON.stringify(statement.summary)||
     page.entries.length!==Math.min(page.limit,statement.activity_count-entries.length))throw Error(changed)
    for(const row of page.entries){
     const key=row.kind+row.id
     if(seen.has(key))throw Error(changed)
     seen.add(key)
     entries.push(row)
    }
   }
   downloadCsv('dwellio-activity-'+(month||'all')+'-'+scope.tenantId,[
    ['Tenant','Transaction timestamp','Type','Reference','Property','Unit','Amount KES','Original receipt','Entry ID'],
    ...entries.map(e=>[statement.tenant_name,e.occurred_at,e.kind,e.reference,e.property_name,e.unit_name,
     e.amount,e.details.original_receipt,e.id])
   ])
  }catch(e){
   if(token===generation.current)setError(e instanceof Error?e.message:'Could not export activity. Please retry.')
  }finally{if(token===generation.current)setBusy(false)}
 }
 return <div>
  <button type="button" className="as-button" disabled={busy||!statement.activity_count} onClick={()=>void save()}>
   {busy?'Preparing CSV…':month?'Activity CSV ('+new Date(month+'-01T12:00:00Z').toLocaleDateString('en-KE',{month:'short',year:'numeric',timeZone:'Africa/Nairobi'})+')':'Activity CSV'}
  </button>
  {error&&<p role="alert" className="as-warning">{error}</p>}
 </div>
}
