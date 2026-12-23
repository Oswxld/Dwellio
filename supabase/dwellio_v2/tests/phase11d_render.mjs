import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'

const server=await createServer({server:{middlewareMode:true,hmr:false,watch:null},appType:'custom',optimizeDeps:{noDiscovery:true}})
try{
 const {default:Checkout}=await server.ssrLoadModule('/src/pages/SubscriptionCheckout.tsx')
 function render(state,outstanding=500,busy=false){
  const checkout={invoice_id:'fixture',state,outstanding,attempt:null}
  return renderToStaticMarkup(createElement(Checkout,{checkout,busy,onSubmit:()=>assert.fail('Unexpected submission')}))
 }
 for(const state of ['ready','retry']){
  const html=render(state)
  assert.match(html,/Review payment/)
  assert.match(html,/type="tel"/)
  assert.doesNotMatch(html,/Send M-Pesa prompt/)
  assert.match(render(state,500,true),/disabled=""/)
 }
 for(const [state,text] of Object.entries({pending:'Payment pending',review:'Payment under review',
  period_review:'billing date review',amount_review:'supported M-Pesa amounts',disabled:'currently unavailable',paid:'Invoice paid in full'})){
  const html=render(state,state==='paid'?0:500)
  assert.ok(html.includes(text),state)
  assert.doesNotMatch(html,/<form|<button|<input/)
 }
 for(const amount of [0,0.5,500.25,150001])assert.doesNotMatch(render('ready',amount),/<form/)
 console.log('PASS all eight checkout states and invalid balances')
}finally{await server.close()}
