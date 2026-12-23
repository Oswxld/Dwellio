import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
const server=await createServer({
 server:{middlewareMode:true,hmr:false,watch:null},appType:'custom',optimizeDeps:{noDiscovery:true},
 plugins:[{name:'no-transport',enforce:'pre',
  resolveId(name){if(name==='../lib/supabase')return 'virtual:revenue-db'},
  load(name){if(name==='virtual:revenue-db')return 'export const supabase={rpc(){throw Error("unexpected lookup")}}'}
 }]
})
try{
 const {RevenueSummary,ComparisonRows,parseStatement}=await server.ssrLoadModule('/src/pages/MeridianRevenue.tsx')
 assert.deepEqual(parseStatement('Reference,Amount\r\n abc123 , 235.20\nREV123,-500'),[
  {reference:'ABC123',amount:'235.20'},{reference:'REV123',amount:'-500'}])
 for(const bad of ['','ABCD,','ABCD,1,000','ABCD,1.001','ABCD,0.00','ABCD,1,extra','ABC,90','ABCD,2e3','abcd,1\n'.repeat(2001)])assert.throws(()=>parseStatement(bad))
 const report={trend:[{month:'2023-01-01',net:500},{month:'2023-02-01',net:-500,reversals:500,usage:0,subscriptions:0,entries:1}],
 metrics:{as_of:'2023-02-28',active:0,unpaid:0,due:0,monthly_value:0},plans:[]}
 const summary=renderToStaticMarkup(createElement(RevenueSummary,{report}))
 assert.match(summary,/KSh -500.00/);assert.match(summary,/No invoiced subscriptions/)
 assert.match(summary,/mr-track signed/);assert.doesNotMatch(summary,/NaN|undefined/)
 const row={reference:'ABC123',organization:'Fixture',amount:500,source:'subscription',status:'duplicate',copies:2,stated:null}
 const compare=rows=>renderToStaticMarkup(createElement(ComparisonRows,{result:{matched:0,exceptions:1,statement_net:1000,ledger_net:500,rows}}))
 assert.match(compare([row]),/Duplicate reference/);assert.match(compare([row]),/2 lines/)
 assert.match(compare([]),/No references in this view/)
 console.log('PASS negative collections, duplicate references, empty results and statement parsing')
}finally{await server.close()}
