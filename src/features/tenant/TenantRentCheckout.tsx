import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { tenantRequest } from '../../lib/tenantSession'
import './tenant-invoices.css'
import './tenant-rent-checkout.css'

type Mode = 'test' | 'live'
type Attempt = {
  attempt_id: string; property_id: string; mode: Mode; status: string; amount: number
  created_at: string; settled_at: string | null; receipt: string | null
  allocations: { invoice_id: string; invoice_number: string; amount: number }[]
}
type PropertyBalance = {
  property_id: string; property_name: string; outstanding_amount: number
  route_ready: boolean; latest_attempt: Attempt | null
}
type Summary = { enabled: boolean; mode: Mode | null; properties: PropertyBalance[] }
const active = (a: Attempt | null | undefined) => !!a && ['reserved', 'submitting', 'pending', 'needs_review'].includes(a.status)
const polling = (a: Attempt | null | undefined) => !!a && ['reserved', 'submitting', 'pending'].includes(a.status)
const money = (n: number) => 'KSh ' + Number(n).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
function paymentMessage(a: Attempt) {
  switch (a.status) {
    case 'confirmed': return ['Payment confirmed', 'Your payment was allocated to your oldest unpaid invoices first.', 'success']
    case 'test_succeeded': return ['Test completed', 'No actual M-Pesa payment or balance change occurred.', 'neutral']
    case 'needs_review': return ['Payment under review', 'Do not pay again for this property until management confirms the outcome.', 'warning']
    case 'rent_reversed': return ['Payment reversal recorded', 'Management verified an external reversal. The original receipt remains in your history; the affected invoice balances have been updated.', 'warning']
    case 'reversal_review': return ['Reversal under review', 'Contact management about this receipt. An accounting correction is pending.', 'warning']
    case 'failed': return ['Payment unsuccessful', 'No verified payment was recorded.', 'warning']
    case 'cancelled': return ['Payment cancelled', 'No verified payment was recorded.', 'neutral']
    case 'expired': return ['Payment expired', 'No verified payment was recorded.', 'neutral']
    default: return ['Awaiting confirmation', a.mode === 'test' ? 'Waiting for the simulated provider result.' : 'Check your phone for the M-Pesa prompt. Do not send another request while this payment is pending.', 'neutral']
  }
}
function AttemptCard({ attempt }: { attempt: Attempt }) {
  const [title, body, tone] = paymentMessage(attempt)
  return <section className={'rent-status rent-status-' + tone} aria-live="polite">
    <div className="rent-status-title"><strong>{title}</strong><strong>{money(attempt.amount)}</strong></div>
    <p>{body}</p>
    {attempt.receipt && <div className="rent-split"><span>{attempt.mode === 'test' ? 'Test reference' : 'M-Pesa receipt'}</span><b>{attempt.receipt}</b></div>}
    {attempt.allocations?.length > 0 && <div className="rent-allocations">
      <h3>{attempt.status==='rent_reversed'?'Original allocations (reversed)':'Invoice allocations'}</h3>
      {attempt.allocations.map(a => <Link className="rent-split" to={'/tenant/invoices/' + a.invoice_id} key={a.invoice_id}>
        <span>{a.invoice_number}</span><b>{money(a.amount)}</b>
      </Link>)}
    </div>}
  </section>
}
export default function TenantRentCheckout({ initialPhone, onPaymentRecorded }: { initialPhone?: string | null; onPaymentRecorded: () => Promise<void> }) {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [propertyId, setPropertyId] = useState('')
  const [amount, setAmount] = useState('')
  const [phone, setPhone] = useState(initialPhone || '')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  const seq = useRef(0)
  const request = useRef<{ signature: string; key: string } | null>(null)
  const seen = useRef(new Set<string>())
  const submitted = useRef(false)
  const load = useCallback(async (quiet=false) => {
    const run=++seq.current
    if (!quiet) { setLoading(true); setError('') }
    try {
      const value = await tenantRequest<Summary>('payment_summary')
      if (!Array.isArray(value.properties)) throw new Error('Invalid payment information.')
      if (!mounted.current || seq.current !== run) return
      setSummary(value)
      setPropertyId(current => value.properties.some(p => p.property_id === current) ? current :
        (value.properties.find(p => active(p.latest_attempt)) || value.properties.find(p => p.route_ready && Number(p.outstanding_amount)>0) || value.properties[0])?.property_id || '')
      for (const p of value.properties) {
        const a=p.latest_attempt
        if (a && ['confirmed','rent_reversed'].includes(a.status) && a.mode === 'live' && !seen.current.has(a.attempt_id+':'+a.status)) {
          seen.current.add(a.attempt_id+':'+a.status)
          void onPaymentRecorded()
        }
      }
    } catch (e) {
      if (mounted.current && seq.current === run) setError(e instanceof Error ? e.message : 'Unable to refresh your payment account.')
    } finally {
      if (mounted.current && seq.current === run) setLoading(false)
    }
  }, [onPaymentRecorded])
  useEffect(() => { mounted.current=true; void load(); return () => { mounted.current=false; seq.current++ } }, [load])
  const property=summary?.properties.find(p=>p.property_id===propertyId)
  const last=property?.latest_attempt
  const due=Number(property?.outstanding_amount ?? 0)
  const max=Math.max(0,Math.min(150000, Math.floor(due)))
  const valid=Number.isInteger(Number(amount)) && Number(amount)>=1 && Number(amount)<=max &&
    /^(?:\+?254|0)[17]\d{8}$/.test(phone.trim()) && password.length>=1
  const canPay=summary?.enabled && property?.route_ready && max>0 && !active(last)
  const isPolling=polling(last)
  useEffect(() => {
    if (!isPolling || busy) return
    const start=Date.now()
    const timer=window.setInterval(() => {
      if(Date.now()-start>=5*60*1000) {window.clearInterval(timer); return}
      void load(true)
    },10000)
    return ()=>window.clearInterval(timer)
  }, [isPolling, last?.attempt_id, busy, load])
  async function submit(e:FormEvent) {
    e.preventDefault()
    if(submitted.current || !canPay || !valid || !property) return
    submitted.current=true;setBusy(true);setError('')
    const signature=[property.property_id,Number(amount),phone.trim()].join('|')
    if(request.current?.signature!==signature) request.current={signature,key:crypto.randomUUID()}
    ++seq.current
    try {
      const result=await tenantRequest<{attempt:Attempt}>('payment_start',{
        property_id:property.property_id,amount:Number(amount),phone:phone.trim(),password,request_key:request.current.key
      })
      if(!mounted.current) return
      setSummary(current=>current?{...current,properties:current.properties.map(p=>p.property_id===property.property_id?{...p,latest_attempt:result.attempt}:p)}:current)
      setAmount('')
      request.current=null
      await load(true)
    } catch(e) {
      if(mounted.current) {
        setError((e instanceof Error?e.message:'Payment request could not be verified.')+' Refresh the status before trying again.')
        await load(true)
      }
    } finally {
      if(mounted.current) {setPassword('');setBusy(false)}
      submitted.current=false
    }
  }
  return <div className="ti-page rent-checkout">
    <Link to="/tenant/invoices" className="rent-back">← Invoices & payments</Link>
    <header className="ti-intro"><h1>Pay rent</h1><p>Pay your outstanding balance using M-Pesa. Your oldest unpaid invoices at this property are settled first.</p></header>
    {loading && !summary ? <section className="ti-card" role="status">Loading your payment account…</section> : null}
    {error && <p className="rent-alert" role="alert">{error}</p>}
    {summary?.mode === 'test' && <p className="rent-alert">Test mode — no real money or M-Pesa prompt.</p>}
    {summary && !summary.enabled && <section className="ti-card"><strong>M-Pesa payments are not available</strong><p className="ti-muted">Contact your property manager for payment instructions.</p></section>}
    {summary?.properties.length ? <>
      <section className="ti-balance-card">
        <label className="rent-field">Property
          <select value={propertyId} disabled={busy} onChange={e=>{setPropertyId(e.target.value);setAmount('');setPassword('');setError('')}}>
            {summary.properties.map(p=><option key={p.property_id} value={p.property_id}>{p.property_name}</option>)}
          </select>
        </label>
        <span className="ti-balance-label">Outstanding balance</span><div className="ti-hero-money">{money(due)}</div>
        {last && <AttemptCard attempt={last}/>}
        {summary.enabled && !property?.route_ready && <p className="rent-alert">This property's M-Pesa destination has not been verified. Contact management.</p>}
        {summary.enabled && property?.route_ready && max===0 && !active(last) && <p className="ti-muted">{due>0?'The remaining balance is below the minimum KSh 1 M-Pesa payment.':'No outstanding rent to pay for this property.'}</p>}
        {canPay && <form className="rent-form" onSubmit={submit}>
          <label className="rent-field">Amount (KSh)
            <input type="number" inputMode="numeric" min="1" max={max} step="1" value={amount} required disabled={busy} onChange={e=>setAmount(e.target.value)} placeholder="Enter amount"/>
          </label>
          <button type="button" className="rent-pay-full" disabled={busy} onClick={()=>setAmount(String(max))}>{max < due ? 'Use maximum payable amount' : 'Pay full outstanding balance'}</button>
          <label className="rent-field">M-Pesa phone number
            <input type="tel" autoComplete="tel" value={phone} required disabled={busy} onChange={e=>setPhone(e.target.value)} placeholder="07XXXXXXXX"/>
          </label>
          <label className="rent-field">Dwellio password or PIN
            <input type="password" autoComplete="current-password" value={password} required disabled={busy} onChange={e=>setPassword(e.target.value)} placeholder="Confirm your Dwellio password"/>
          </label>
          <p className="ti-muted">Use your Dwellio password here, never your M-Pesa PIN. Approve the payment on your phone.</p>
          <button className="ti-button ti-button-dark" type="submit" disabled={busy || !valid}>{busy?'Sending request…':summary.mode==='test'?'Run test payment':'Send M-Pesa prompt'}</button>
        </form>}
      </section>
    </> : summary?.enabled ? <section className="ti-card"><strong>No rental accounts with issued invoices</strong></section> : null}
    <button type="button" className="ti-button rent-refresh" disabled={busy || loading} onClick={()=>void load()}>Refresh payment status</button>
  </div>
}

