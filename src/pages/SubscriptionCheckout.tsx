import {useState, type FormEvent} from 'react'

export type Checkout = {
  invoice_id: string
  state: 'ready'|'retry'|'pending'|'review'|'amount_review'|'period_review'|'disabled'|'paid'
  outstanding: number
  attempt: {attempt_id:string; status:string; created_at:string} | null
}
type Props = {
  checkout: Checkout
  busy: boolean
  onSubmit: (phone:string)=>Promise<void>
}
const format = new Intl.NumberFormat('en-KE',{style:'currency',currency:'KES'})
const phonePattern = /^(?:0|\+?254)[17][0-9]{8}$/

export default function SubscriptionCheckout({checkout,busy,onSubmit}:Props){
  const [phone,setPhone]=useState('')
  const [review,setReview]=useState(false)
  const [invalid,setInvalid]=useState(false)
  const {state,outstanding,attempt}=checkout
  const amount=format.format(outstanding)
  const number=phone.replace(/[\s-]/g,'')
  const valid=phonePattern.test(number)
  const canPay=(state==='ready'||state==='retry') && Number.isInteger(outstanding) && outstanding>=1 && outstanding<=150000
  function submit(event:FormEvent){
    event.preventDefault()
    if(!canPay||busy)return
    if(!valid){setInvalid(true);return}
    if(!review){setReview(true);return}
    void onSubmit(number)
  }
  if(state==='paid')return <div className="payment-destination-status" role="status">Invoice paid in full.</div>
  if(!canPay){
    const text=state==='pending'
      ? 'Waiting for M-Pesa confirmation. If a prompt appears, check the amount and recipient before entering your PIN on your phone.'
      :state==='review'?'Meridian needs to verify this payment. Please avoid sending another payment while it is under review.'
      :state==='period_review'?'This invoice requires a billing date review. Contact Meridian before paying.'
      :state==='amount_review'?'Contact Meridian to settle this balance. It falls outside the supported M-Pesa amounts.'
      :'M-Pesa checkout is currently unavailable.'
    return <div className="payment-destination-status pending" role="status">
      <strong>{state==='pending'?'Payment pending':state==='review'?'Payment under review':'Checkout unavailable'}</strong>
      <span>{text}</span>
      {attempt&&<small>Payment reference · {attempt.attempt_id}</small>}
    </div>
  }
  return <form onSubmit={submit} className="subscription-checkout">
    <h2>Pay with M-Pesa</h2>
    {state==='retry'&&<p role="status">The previous request was rejected. You can send a new prompt.</p>}
    {review?<div className="payment-destination-status">
      <strong>{amount} to Meridian Software and Innovations</strong>
      <span>Send the Dwellio subscription prompt to {number}?</span>
    </div>:<label>M-Pesa number
      <input type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" maxLength={20}
        required value={phone} aria-invalid={invalid} onChange={e=>{setPhone(e.target.value);setInvalid(false)}}/>
    </label>}
    {invalid&&<p role="alert">Enter a Kenyan mobile number beginning with 07, 01 or +254.</p>}
    <div className="usage-actions">
      <button className="primary" type="submit" disabled={busy}>
        {busy?'Sending request…':review?'Send M-Pesa prompt':'Review payment · '+amount}
      </button>
      {review&&<button type="button" className="payment-refresh" disabled={busy} onClick={()=>setReview(false)}>Edit number</button>}
    </div>
  </form>
}
