"""Mock the RPC boundary locally. No live database or user session."""
import json, os, subprocess, time, urllib.request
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
        else:
            assert req.url.endswith('/dwellio_v2_expense_report')
            payload = dict(month=args['p_month'], today='2026-06-15', unassigned=0,
                properties=[dict(id=prop,name='Fixture Plaza',active=True,gross=25000,reversed=1000,spent=5000,net=19000)],
                due=[dict(id='water',property_id=prop,label='Water',category='Water',monthly=True,amount=600,
                          first_due='2026-01-05',due_on='2026-06-05',payment_id=None)],
                payments=[dict(id='repair',expense_id='roof',property_id=prop,label='Roof',category='Repairs',
                               amount=5000,paid_on='2026-06-02',due_month='2026-06-01',reference='REF')])
    route.fulfill(status=200,content_type='application/json',body=json.dumps(payload),
        headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'})

html,entry=root/'phase15a-fixture.html',root/'phase15a-fixture.tsx'
assert not html.exists() and not entry.exists()
server=None
try:
    html.write_text('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/phase15a-fixture.tsx"></script>')
    entry.write_text("""import {createRoot} from 'react-dom/client'
import {MemoryRouter} from 'react-router-dom'
import ExpensesPage from './src/pages/ExpensesPage'
import './src/styles/global.css'
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/expenses?month=2026-06']}><ExpensesPage organizationId="test-owner-org"/></MemoryRouter>)""")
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
        assert not errors,errors
        browser.close()
    print('PASS mobile and desktop expense flows')
finally:
    if server:
        server.terminate()
        server.wait(timeout=10)
    html.unlink(missing_ok=True)
    entry.unlink(missing_ok=True)
