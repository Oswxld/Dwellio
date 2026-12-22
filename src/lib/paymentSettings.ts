import { supabase } from './supabase'
const url=import.meta.env.VITE_SUPABASE_URL as string
const key=import.meta.env.VITE_SUPABASE_ANON_KEY as string
export type Route = {
 route_id:string;type:'PAYBILL'|'TILL_NUMBER';shortcode:string;account_number:string|null;merchant_name:string|null
 status:string; registration_state:string;requested_at:string;provider_channel_id?:string|null;provider_approval_id?:string|null
}
export type PropertyRoutes={property_id:string;property_name:string;routes:Route[]}
export type OpsRoute=Route & {property_name:string;organization_name:string}
export const destination=(r:Route)=>r.type==='PAYBILL'?'Paybill '+r.shortcode+' · '+r.account_number:'Till '+r.shortcode
export async function paymentSettings<T>(action:string, body:Record<string,unknown>={}):Promise<T>{
 const {data,error}=await supabase.auth.getSession()
 if(error||!data.session)throw new Error('Sign in to continue.')
 const res=await fetch(url.replace(/\/$/,'')+'/functions/v1/dwellio-payment-settings',{
  method:'POST',headers:{apikey:key,Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},
  body:JSON.stringify({...body,action}),cache:'no-store'
 })
 const result=await res.json().catch(()=>null)
 if(!res.ok)throw new Error(typeof result?.error==='string'?result.error:'Unable to load payment settings.')
 return result as T
}
