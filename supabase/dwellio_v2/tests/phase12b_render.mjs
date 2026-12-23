import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {MemoryRouter} from 'react-router-dom'
import {createServer} from 'vite'

const server=await createServer({
 server:{middlewareMode:true,hmr:false,watch:null},appType:'custom',optimizeDeps:{noDiscovery:true},
 plugins:[{name:'no-network',enforce:'pre',
  resolveId(name){if(name==='./supabase')return 'virtual:test-database'},
  load(name){if(name==='virtual:test-database')return 'export const supabase={rpc(){throw Error("unexpected lookup")}}'}
 }]
})
try{
 const {AccessMessage}=await server.ssrLoadModule('/src/lib/WorkspaceAccess.tsx')
 function render(state,can_manage=true,path='/'){
  const decision=state?{state,can_manage,can_create:state!=='limited',pause_on:'2027-01-04'}:null
  return renderToStaticMarkup(createElement(MemoryRouter,{initialEntries:[path]},
   createElement(AccessMessage,{decision,failed:!state,refresh:()=>assert.fail('Unexpected lookup')})))
 }
 for(const state of ['off','active'])assert.equal(render(state),'')
 assert.match(render('grace'),/00:00 Nairobi time on 4 Jan 2027/)
 assert.match(render('limited'),/href="\/settings\/subscription"/)
 assert.match(render('limited'),/rent payments remain available/)
 assert.doesNotMatch(render('limited',true,'/settings/subscription'),/href=/)
 for(const state of ['grace','limited']){
  assert.match(render(state,false),/Ask an owner or admin/)
  assert.doesNotMatch(render(state,false),/href=/)
 }
 assert.match(render(null),/Try again/)
 console.log('PASS workspace messages for owners, staff, grace, limited, active, off and unavailable states')
}finally{await server.close()}
