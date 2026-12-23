import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'

const server=await createServer({
 server:{middlewareMode:true,hmr:false,watch:null},appType:'custom',optimizeDeps:{noDiscovery:true},
 plugins:[{name:'admin-fixture',enforce:'pre',
  resolveId(name){if(name==='../lib/supabase')return 'virtual:admin-db'},
  load(name){if(name==='virtual:admin-db')return 'export const supabase={rpc(){throw Error("unexpected lookup")}}'}
 }]
})
try{
 const {ChangeForm}=await server.ssrLoadModule('/src/pages/MeridianAdminPage.tsx')
 const offer={code:'basic',name:'Basic',amount:600,version:1,revision:'fixture',available:true}
 const account={id:'fixture',name:'Fixture House',slug:'fixture',ready:true,enabled:false,grace_days:7}
 const fail=()=>assert.fail('Unexpected write')
 function render(editor){
  const html=renderToStaticMarkup(createElement(ChangeForm,{editor,busy:false,save:fail,close:fail}))
  assert.match(html,/I have reviewed this change/)
  assert.match(html,/Reason for change/)
  assert.match(html,/type="submit" disabled=""/)
  return html
 }
 assert.match(render({action:'publish'}),/New monthly plan/)
 assert.match(render({action:'publish',offer}),/min="20" max="30" value=""/)
 assert.match(render({action:'publish',offer:{...offer,amount:25,per_tenant:true}}),/min="20" max="30" value="25"/)
 assert.match(render({action:'withdraw',offer}),/Existing invoices keep their original price/)
 assert.match(render({action:'access',account}),/Grace days/)
 assert.match(render({action:'access',account:{...account,enabled:true,ready:false}}),/Workspace setup must be complete/)
 console.log('PASS admin forms require review and identify the price, withdrawal and access changes')
}finally{await server.close()}
