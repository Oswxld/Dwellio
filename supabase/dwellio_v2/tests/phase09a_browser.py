"""Local mocked dashboard smoke test. Never connects to a real Supabase project."""
import base64, json, os, subprocess, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[3]
base = 'http://127.0.0.1:4189'
actor = '00000000-0000-4000-8000-000000000001'
org = '00000000-0000-4000-8000-000000000010'
prop = '00000000-0000-4000-8000-000000000050'
user = {'id':actor,'email':'fixture@example.test','aud':'authenticated','role':'authenticated','app_metadata':{},'user_metadata':{},'created_at':'2025-01-01T00:00:00Z'}
def part(data):
    return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip('=')
token = part({'alg':'HS256','typ':'JWT'})+'.'+part({'sub':actor,'exp':int(time.time())+3600,'role':'authenticated'})+'.fixture'
session = {'access_token':token,'refresh_token':'fixture-refresh','token_type':'bearer','expires_in':3600,'expires_at':int(time.time())+3600,'user':user}
state = {'calls':[], 'fail':False, 'mismatch':False, 'errors':[], 'access':'active', 'portfolio':'populated', 'membership_failure':False, 'created':[]}
def reply(route, data, status=200):
    route.fulfill(status=status,content_type='application/json',headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'},body=json.dumps(data))
def mock(route):
    req = route.request
    if req.method == 'OPTIONS': return reply(route,{})
    if '/rest/v1/organization_members?' in req.url:
        if state['membership_failure']:return reply(route,{'message':'Membership unavailable'},503)
        return reply(route,[{'organization_id':org,'organizations':{'id':org,'name':'Fixture Management','setup_completed':True}}])
    if '/rest/v1/rpc/get_landlord_dashboard_summary' in req.url:
        empty=state['portfolio']=='empty'; missing=state['portfolio']=='missing'; vacant=state['portfolio']=='vacant'
        units=0 if empty or missing else 4
        occupied=0 if vacant else min(units,3)
        return reply(route,{'organization_id':org,'organization_name':'Fixture','property_count':0 if empty else 1,'building_count':0 if empty or missing else 1,'floor_count':0 if empty or missing else 1,'unit_count':units,'occupied_units':occupied,'vacant_units':units-occupied,'reserved_units':0,'maintenance_units':0,'unavailable_units':0,'staff_count':1})
    if '/rest/v1/rpc/dwellio_v2_workspace_access' in req.url:
        if state['access']=='error':return reply(route,{'message':'Access unavailable'},503)
        return reply(route,{'organization_id':org,'state':state['access'],'can_manage':True,'can_create':state['access']!='limited','pause_on':'2026-12-31' if state['access']=='grace' else None})
    if '/rest/v1/organizations?' in req.url:
        return reply(route,{'name':'Fixture Management'})
    if '/rest/v1/move_out_requests?' in req.url:
        assert req.method == 'HEAD' and 'leases.organization_id=eq.'+org in req.url
        return route.fulfill(status=200,headers={'Access-Control-Allow-Origin':base,'Access-Control-Expose-Headers':'content-range','Content-Range':'0-0/1'},body='')
    if '/rest/v1/properties?' in req.url:
        if req.method=='POST':
            assert req.post_data_json=={'organization_id':org,'name':'New Plaza','address':'Test Road'}
            state['created'].append(req.post_data_json)
            return reply(route,{'id':prop},201)
        if state['portfolio']=='empty':return reply(route,[])
        return reply(route,[{'id':prop,'name':'Fixture Plaza','address':'Fixture address','city':'Nairobi','county':'Nairobi','status':'active'}])
    if '/rest/v1/buildings?' in req.url or '/rest/v1/units?' in req.url:
        assert req.method=='HEAD' and prop in req.url
        count=0 if state['portfolio'] in ('empty','missing') else (1 if '/buildings?' in req.url else (0 if state['portfolio']=='vacant' else 3) if 'status=eq.occupied' in req.url else 4)
        return route.fulfill(status=200,headers={'Access-Control-Allow-Origin':base,'Access-Control-Expose-Headers':'content-range','Content-Range':f'0-{count-1}/{count}' if count else '*/0'},body='')
    if '/functions/v1/dwellio-payment-settings' in req.url:
        b=req.post_data_json
        assert set(b)=={'action','organization_id','month'} and b['organization_id']==org and b['action']=='financial_dashboard'
        assert req.headers['authorization']=='Bearer '+token
        state['calls'].append(b)
        if state['fail']: return reply(route,{'error':'Report unavailable'},503)
        mismatch = int(state['mismatch'])
        row={'property_id':prop,'property_name':'Fixture Plaza','archived':False,'invoice_count':1,'expected':1250,'collected':100,'outstanding':1150,'arrears':1500,'total_outstanding':2650,'balance_mismatch_count':mismatch,'collection_rate':None if mismatch else 8}
        data=dict(row,organization_id=org,period_start=b['month'],as_of='2026-12-23',currency='KES',assessed=1550,credits=200,deposits=100,undated_outstanding=0,cash_received=100,cash_reversed=500,cash_net=-400,receipt_count=1,reversal_count=1,properties=[] if state['portfolio']=='empty' else [row])
        return reply(route,{'financials':data})
    state['errors'].append('Unexpected API: '+req.url)
    return reply(route,{},400)
html=root/'phase09a-fixture.html'
entry=root/'phase09a-fixture.tsx'
assert not html.exists() and not entry.exists()
server=None
try:
    html.write_text('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/phase09a-fixture.tsx"></script>')
    entry.write_text("import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route}from'react-router-dom';import DwellioShell from './src/layouts/DwellioShell';import{WorkspaceAccessProvider}from'./src/lib/WorkspaceAccess';import DashboardPage from './src/pages/DashboardPage';import './src/styles/global.css';import './src/styles/meridian.css';createRoot(document.getElementById('root')!).render(<MemoryRouter><WorkspaceAccessProvider organizationId='"+org+"'><Routes><Route element={<DwellioShell user={"+json.dumps(user)+"} organizationId='"+org+"'/>}><Route index element={<DashboardPage user={"+json.dumps(user)+"} organizationId='"+org+"'/>}/><Route path='/tenants' element={<h1>Tenant fixture</h1>}/><Route path='/properties/:id' element={<h1>Property fixture</h1>}/></Route></Routes></WorkspaceAccessProvider></MemoryRouter>);")
    env=dict(os.environ,VITE_SUPABASE_URL='https://fixture.supabase.example',VITE_SUPABASE_ANON_KEY='fixture-public-key')
    server=subprocess.Popen(['npm','run','dev','--','--host','127.0.0.1','--port','4189','--strictPort'],cwd=root,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    for _ in range(60):
        try:
            urllib.request.urlopen(base+'/phase09a-fixture.html',timeout=1).close()
            break
        except OSError: time.sleep(.3)
    else: raise RuntimeError('Local Vite did not start')
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
        page=browser.new_page(viewport={'width':390,'height':844})
        page.add_init_script("localStorage.setItem('sb-fixture-auth-token',"+json.dumps(json.dumps(session))+")")
        page.route('https://fixture.supabase.example/**',mock)
        page.route('https://fonts.googleapis.com/**',lambda route:route.abort())
        page.route('https://fonts.gstatic.com/**',lambda route:route.abort())
        page.on('pageerror',lambda e:state['errors'].append(str(e)))
        page.goto(base+'/phase09a-fixture.html')
        expect(page.locator('.metric-card').filter(has_text='Cash allocated').first.get_by_text('KSh 100.00',exact=True)).to_be_visible()
        expect(page.locator('.metric-card').filter(has_text='Net cash').get_by_text('KSh -400.00',exact=True)).to_be_visible()
        expect(page.locator('.mobile-property-details')).to_contain_text('8%')
        page.get_by_role('button',name='Fixture Plaza',exact=False).first.click()
        expect(page.locator('.mobile-property-details')).to_have_count(0)
        page.get_by_role('button',name='Fixture Plaza',exact=False).first.click()
        expect(page.locator('.mobile-property-details')).to_be_visible()
        page.get_by_role('button',name='Quick add').click()
        expect(page.get_by_role('button',name='Add building + floor + units',exact=False)).to_be_visible()
        page.keyboard.press('Escape')
        expect(page.locator('.quick-add-menu')).to_have_count(0)
        if os.environ.get('DASHBOARD_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-dashboard-mobile.png',full_page=True)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        expect(page.get_by_role('heading',name='1 notice to review')).to_be_visible()
        expect(page.locator('.hero-amount')).to_have_text('KSh -400.00')
        expect(page.locator('.occupancy-value')).to_have_text('75%')
        page.get_by_role('button',name='Open navigation').click()
        expect(page.get_by_role('navigation')).to_be_visible()
        page.keyboard.press('Escape')
        expect(page.get_by_role('navigation')).not_to_be_visible()
        page.set_viewport_size({'width':1280,'height':900})
        expect(page.get_by_role('navigation')).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        expect(page.get_by_role('heading',name='Properties',exact=True)).to_be_visible()
        if os.environ.get('DASHBOARD_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-dashboard-desktop.png',full_page=True)
        page.get_by_label('Select dashboard billing month').fill('2025-12')
        expect(page.get_by_role('heading',name='Invoice collections · December 2025')).to_be_visible()
        expect(page.get_by_role('table')).to_be_visible()
        assert state['calls'][-1]['month']=='2025-12-01'
        state['mismatch']=True
        page.get_by_role('button',name='Refresh financials').click()
        expect(page.get_by_role('alert').filter(has_text='require reconciliation')).to_be_visible()
        expect(page.get_by_role('table')).to_contain_text('Review needed')
        state['fail']=True
        page.get_by_role('button',name='Refresh financials').click()
        expect(page.get_by_role('alert').filter(has_text='Could not load financial figures')).to_be_visible()
        expect(page.get_by_text('Property financials are unavailable.')).to_be_visible()
        expect(page.get_by_role('table')).to_contain_text('Fixture Plaza')
        expect(page.locator('.hero-amount')).to_have_text('—')
        expect(page.locator('.occupancy-value')).to_have_text('75%')
        state['fail']=False;state['mismatch']=False
        page.get_by_role('button',name='Retry financials').click()
        expect(page.locator('.hero-amount')).to_have_text('KSh -400.00')
        page.set_viewport_size({'width':390,'height':844})
        state['access']='grace'
        page.reload()
        expect(page.get_by_text('Subscription grace period')).to_be_visible()
        expect(page.get_by_role('button',name='Quick add')).to_be_enabled()
        state['access']='limited'
        page.reload()
        expect(page.get_by_text('Creation paused')).to_be_visible()
        expect(page.get_by_role('button',name='Quick add')).to_be_disabled()
        expect(page.locator('.hero-amount')).to_have_text('KSh -400.00')
        state['access']='error'
        page.reload()
        expect(page.get_by_role('heading',name='Access temporarily unavailable')).to_be_visible()
        expect(page.locator('.hero-amount')).to_have_count(0)
        state['access']='active'
        page.get_by_role('button',name='Retry',exact=True).click()
        expect(page.locator('.hero-amount')).to_have_text('KSh -400.00')
        state['portfolio']='missing';page.reload()
        expect(page.get_by_role('heading',name='Fixture Plaza has no buildings yet')).to_be_visible()
        page.get_by_role('button',name='Add building + floor + units',exact=True).click()
        expect(page.get_by_role('heading',name='Property fixture')).to_be_visible()
        state['portfolio']='vacant';page.reload()
        expect(page.get_by_role('heading',name='Your 4 units are ready for tenants')).to_be_visible()
        state['portfolio']='empty';page.reload()
        expect(page.get_by_role('heading',name='Add your first property to start tracking rent')).to_be_visible()
        page.get_by_role('button',name='Add first property').click()
        page.get_by_label('Property name').fill('New Plaza')
        page.get_by_label('Location (optional)').fill('Test Road')
        page.get_by_role('button',name='Create property',exact=True).click()
        expect(page.get_by_role('heading',name='Property fixture')).to_be_visible()
        assert len(state['created'])==1
        state['membership_failure']=True
        page.goto(base+'/')
        expect(page.get_by_role('heading',name='Access temporarily unavailable')).to_be_visible(timeout=20000)
        expect(page.get_by_role('heading',name='Let’s set up your organisation.')).to_have_count(0)
        state['membership_failure']=False;state['portfolio']='populated'
        page.get_by_role('button',name='Retry',exact=True).click()
        expect(page.locator('.hero-amount')).to_have_text('KSh -400.00')
        assert not state['errors'],state['errors']
        browser.close()
    print('PASS dashboard browser: mobile and desktop, month selection, reconciliation, partial failure/retry, grace, restriction, access recovery, empty portfolio, first property, missing buildings and vacant units')
finally:
    if server:
        server.terminate()
        try: server.wait(timeout=5)
        except subprocess.TimeoutExpired: server.kill()
    html.unlink(missing_ok=True)
    entry.unlink(missing_ok=True)
