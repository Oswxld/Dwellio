import UsageBillingPanel from './UsageBillingPanel'
import './payment-settings.css'

export default function UsageBillingPage({organizationId}:{organizationId:string}){
 return <section className="payment-setting-page">
  <header><h1>Dwellio usage billing</h1><p>Fees owed to Meridian for payment processing. Rent still goes directly to your verified receiving account.</p></header>
  <UsageBillingPanel key={organizationId} organizationId={organizationId}/>
 </section>
}
