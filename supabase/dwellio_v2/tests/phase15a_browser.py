"""Mock the RPC boundary locally. No live database or user session."""
import csv, json, os, subprocess, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[3]
base = 'http://127.0.0.1:4195'
org, prop = 'test-owner-org', 'test-plaza'
calls, errors = [], []
def mock(route):
    req = route.request
    payload = None
    if req.method == 'POST':
        args = req.post_data_json
        assert args['p_org'] == org
        if req.url.endswith('/dwellio_v2_expense_action'):
            calls.append(args)
        elif req.url.endswith('/dwellio_v2_annual_cash'):
            totals=dict(gross=25000,reversed=1000,spent=5000,unassigned=0,net=19000)
            payload=dict(year=args['p_year'],through='2026-06-15',organization_id=org,property_id=args['p_property'],
                properties=[dict(id=prop,name='Fixture Plaza')],totals=totals,
                months=[dict(period='2026-06-01',**totals)],categories=[dict(category='Repairs',spent=5000)])
        else:
            assert req.url.endswith('/dwellio_v2_expense_report')
            payload = dict(month=args['p_month'], today='2026-06-15', unassigned=0,
                properties=[dict(id=prop,name='Fixture Plaza',active=True,gross=25000,reversed=1000,spent=5000,net=19000)],
                due=[dict(id='water',property_id=prop,label='Water',category='Water',monthly=True,amount=600,
                          first_due='2026-01-05',due_on='2026-06-05',payment_id=None)],
                payments=[dict(id='repair',expense_id='roof',property_id=prop,label='Roof',category='Repairs',
                               amount=5000,paid_on='2026-06-02',due_month='2026-06-01',reference='=1+1'),
                          dict(id='old',expense_id='roof',property_id=prop,label='Roof',category='Repairs',
                               amount=200,paid_on='2026-06-01',due_month='2026-06-01',reference='OLD',reason='Mistake')])
    route.fulfill(status=200,content_type='application/json',body=json.dumps(payload),
        headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'})

html,entry=root/'phase15a-fixture.html',root/'phase15a-fixture.tsx'
assert not html.exists() and not entry.exists()
server=None
try:
    html.write_text('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/phase15a-fixture.tsx"></script>')
    entry.write_text("""import {createRoot} from 'react-dom/client'
import {MemoryRouter,Route,Routes} from 'react-router-dom'
import AnnualCashPage from './src/pages/AnnualCashPage'
import AccountStatementPanel from './src/features/finance/AccountStatementPanel'
import ExpensesPage from './src/pages/ExpensesPage'
import './src/styles/global.css'
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/expenses?month=2026-06']}><Routes>
<Route path="/expenses" element={<><ExpensesPage organizationId="test-owner-org"/>
<AccountStatementPanel scope={{mode:'landlord',organizationId:'test-owner-org',tenantId:'test-tenant'}}/></>}/>
<Route path="/expenses/annual" element={<AnnualCashPage organizationId="test-owner-org"/>}/>
</Routes></MemoryRouter>)""")
    env=dict(os.environ,VITE_SUPABASE_URL='https://fixture.supabase.example',VITE_SUPABASE_ANON_KEY='fixture-public-key')
    server=subprocess.Popen(['node','node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4195','--strictPort'],cwd=root,env=env,stdout=subprocess.DEVNULL)
    for _ in range(60):
        try:
            urllib.request.urlopen(base+'/'+html.name,timeout=1).close()
            break
        except OSError: time.sleep(.3)
    else: raise RuntimeError('Vite unavailable')
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox','--disable-gpu'])
        page=browser.new_page(viewport={'width':375,'height':812})
        page.set_default_timeout(6500)
        page.route('https://fixture.supabase.example/**',mock)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/lib/paymentSettings.ts*',lambda route:route.fulfill(content_type='application/javascript',body='''
export async function paymentSettings(action,params){
 const {offset,limit}=params
 const entries=Array.from({length:Math.min(limit,27-offset)},(_,i)=>({id:String(offset+i),kind:'credit',
  occurred_at:'2026-06-01',amount:25,reference:'test',property_name:null,unit_name:null,invoice_id:null,details:{}}))
 return {statement:{organization_id:params.organization_id,tenant_id:params.tenant_id,tenant_name:'Example',
  as_of:'2026-06-15',currency:'KES',limit,offset,period_start:params.month,activity_count:27,entries,
  summary:{invoice_count:0,assessed:0,credits:675,deposits:0,expected:0,allocated_net:0,outstanding:0,
  arrears:0,undated_outstanding:0,balance_mismatch_count:0,cash_received:0,cash_reversed:0,cash_net:0,unapplied_cash:0}}}
}'''))
        page.goto(base+'/'+html.name)
        def click(label):
            page.get_by_role('button',name=label,exact=True).click()
        def save(label):
            page.get_by_role('dialog').get_by_role('button',name=label,exact=True).click()
            expect(page.get_by_role('dialog')).to_have_count(0)
            expect(page.get_by_text('Overdue')).to_be_visible()
            return calls[-1]
        expect(page.locator('.ex-summary')).to_contain_text('19,000.00')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        click('+ Add expense')
        page.get_by_label('Expense name').fill('Tap replacement')
        page.get_by_label('Amount (KSh)').fill('420.50')
        page.get_by_label('Already paid').check()
        args=save('Save expense')
        assert not args['p_monthly'] and args['p_paid']=='2026-06-15' and args['p_payment']
        click('+ Add expense')
        page.get_by_label('Frequency').select_option('monthly')
        page.get_by_label('Expense name').fill('Caretaker')
        page.get_by_label('Monthly estimate').fill('5000')
        args=save('Save expense')
        assert args['p_monthly'] and 'p_payment' not in args
        page.set_viewport_size({'width':1280,'height':900})
        click('Mark paid')
        page.get_by_label('Amount paid').fill('720')
        assert save('Record payment')['p_amount']=='720'
        click('Stop monthly')
        assert save('End schedule')['p_month']=='2026-07-01'
        click('Void payment')
        page.get_by_label('Reason').fill('Wrong amount')
        assert save('Void payment')['p_payment']=='repair'
        def export(label):
            with page.expect_download() as result:
                click(label)
            with result.value.path().open(encoding='utf-8-sig',newline='') as f:
                return list(csv.reader(f))
        assert export('Statement CSV')[-1][-1]=='19000.00'
        costs=export('Payments CSV')
        assert costs[1][5]=="'=1+1" and costs[2][7]=='0.00'
        activity=export('Activity CSV')
        assert len(activity)==28 and activity[-1][-1]=='26'
        page.set_viewport_size({'width':375,'height':812})
        page.get_by_text('Annual report →').click()
        expect(page.locator('.ex-summary')).to_contain_text('19,000.00')
        page.get_by_role('combobox',name='Property').select_option(prop)
        annual=export('Download CSV')
        assert annual[-1][-1]=='19000.00' and annual[-1][0]=='Fixture Plaza'
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        page.get_by_role('link',name='June').click()
        expect(page.get_by_role('combobox',name='Property')).to_have_value(prop)
        assert not errors,errors
        browser.close()
    print('PASS mobile and desktop expenses, annual drill-down, four CSV exports and multi-page tenant activity')
finally:
    if server:
        server.terminate()
        server.wait(timeout=10)
    html.unlink(missing_ok=True)
    entry.unlink(missing_ok=True)
