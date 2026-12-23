"""Mock tenant authentication, password-update and profile recovery regression."""
import json, os, subprocess, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[3]
BASE='http://127.0.0.1:4191'
TOKENS=['dwellio_t1_'+c*64 for c in 'abcd']
TENANT='00000000-0000-4000-8000-000000000020'
ORG='00000000-0000-4000-8000-000000000010'
state={'token':TOKENS[0],'must_change':True,'restore_failure':True,'expire_update':False,'password':'temporary-fixture','calls':[],'errors':[]}
def session(): return {'tenant_id':TENANT,'organization_id':ORG,'username':'james','must_change_password':state['must_change'],'expires_at':'2099-01-01T00:00:00Z'}
def snapshot():
    return {'tenant':{'id':TENANT,'full_name':'Fixture Tenant','email':None,'phone':'0700000000','identification_type':'national_id','masked_identification_number':'••••23','date_of_birth':None,'status':'active'},'organization':{'id':ORG,'name':'Fixture Homes','slug':'fixture-org'},'lease':{'id':'00000000-0000-4000-8000-000000000030','status':'active','start_date':'2026-01-01','end_date':'2098-01-01','notice_date':None,'move_out_date':None,'rent_amount':15000,'deposit_amount':15000,'due_day':5,'billing_frequency':'monthly','grace_period_days':3,'property_name':'Fixture Plaza','building_name':'Block A','floor_name':'1','floor_number':1,'unit_name':'A1'},'emergency_contact':{'full_name':'Fixture Contact','relationship':'Sibling','phone':'0700000001'},'outstanding_balance':15000}
def respond(route,status,data):
    route.fulfill(status=status,content_type='application/json',headers={'Access-Control-Allow-Origin':BASE,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'},body=json.dumps(data))
def mock(route):
    req=route.request
    if req.method=='OPTIONS':return respond(route,200,{})
    if '/functions/v1/dwellio-tenant-auth' not in req.url:
        state['errors'].append('Unexpected API: '+req.url);return respond(route,400,{})
    body=req.post_data_json;action=body['action'];state['calls'].append(action)
    if action=='login':
        assert 'authorization' not in req.headers
        assert body['organization_code']=='fixture-org' and body['username']=='james' and body['password']==state['password']
        state['token']=TOKENS[1]
        return respond(route,200,{'session':session(),'token':state['token']})
    if req.headers.get('authorization')!='Bearer '+str(state['token']):return respond(route,401,{'error':'Invalid credentials or expired session'})
    if action=='session':
        if state['restore_failure']:return respond(route,503,{'error':'Authentication temporarily unavailable'})
        return respond(route,200,{'session':session()})
    if action=='change_password':
        if state['expire_update']:
            state['token']=None;state['expire_update']=False
            return respond(route,401,{'error':'Invalid credentials or expired session'})
        if body['current_password']!=state['password']:return respond(route,401,{'error':'Invalid current password'})
        assert body['new_password'] in ('7529','9275')
        state['password']=body['new_password'];state['must_change']=False
        state['token']=TOKENS[2] if state['password']=='7529' else TOKENS[3]
        return respond(route,200,{'session':session(),'token':state['token']})
    if action=='portal':
        assert not state['must_change']
        return respond(route,200,{'portal':snapshot()})
    if action=='logout':state['token']=None;return respond(route,200,{'ok':True})
    state['errors'].append('Unexpected action: '+action);return respond(route,400,{})
server=subprocess.Popen(['npm','run','dev','--','--host','127.0.0.1','--port','4191','--strictPort'],cwd=ROOT,env=dict(os.environ,VITE_SUPABASE_URL='https://fixture.supabase.example',VITE_SUPABASE_ANON_KEY='fixture-public-key'),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(60):
        try:urllib.request.urlopen(BASE,timeout=1).close();break
        except OSError:time.sleep(.3)
    else:raise RuntimeError('Local Vite failed to start')
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
        page=browser.new_page(viewport={'width':390,'height':844})
        page.add_init_script("sessionStorage.setItem('dwellio.tenant.session.v2',"+json.dumps(TOKENS[0])+")")
        page.route('https://fixture.supabase.example/**',mock)
        page.route('https://fonts.googleapis.com/**',lambda route:route.abort())
        page.route('https://fonts.gstatic.com/**',lambda route:route.abort())
        page.on('pageerror',lambda e:state['errors'].append(str(e)))
        page.goto(BASE+'/tenant/profile')
        expect(page.get_by_role('heading',name='Could not restore login')).to_be_visible()
        assert page.evaluate("sessionStorage.getItem('dwellio.tenant.session.v2')")==TOKENS[0]
        state['restore_failure']=False
        page.get_by_role('button',name='Retry').click()
        expect(page.get_by_role('heading',name='Choose your password or PIN.')).to_be_visible()
        assert 'portal' not in state['calls']
        if os.getenv('AUTH_SCREENSHOTS'):page.screenshot(path='/tmp/tenant-first-signin.png')
        page.get_by_label('Temporary password',exact=True).fill('temporary-fixture')
        page.get_by_label('New password or PIN',exact=True).fill('7529')
        page.get_by_label('Confirm new password or PIN',exact=True).fill('9275')
        page.get_by_role('button',name='Save',exact=True).click()
        expect(page.get_by_role('alert')).to_contain_text('do not match')
        expect(page.get_by_label('Confirm new password or PIN',exact=True)).to_have_attribute('aria-invalid','true')
        assert 'change_password' not in state['calls']
        page.get_by_label('Confirm new password or PIN',exact=True).fill('7529')
        page.get_by_label('Temporary password',exact=True).fill('wrong-fixture')
        page.get_by_role('button',name='Save',exact=True).click()
        expect(page.get_by_role('alert')).to_contain_text('Invalid current password')
        assert page.evaluate("sessionStorage.getItem('dwellio.tenant.session.v2')")==TOKENS[0]
        page.get_by_label('Temporary password',exact=True).fill('temporary-fixture')
        state['expire_update']=True
        page.get_by_role('button',name='Save',exact=True).click()
        expect(page.get_by_role('alert')).to_contain_text('Your session expired')
        assert page.evaluate("sessionStorage.getItem('dwellio.tenant.session.v2')") is None
        assert 'portal' not in state['calls']
        page.get_by_label('Organization code').fill('FIXTURE-ORG')
        page.get_by_label('Username').fill('James')
        page.get_by_label('Password or PIN',exact=True).fill('temporary-fixture')
        page.get_by_role('button',name='Sign in',exact=True).click()
        expect(page.get_by_role('heading',name='Choose your password or PIN.')).to_be_visible()
        page.set_viewport_size({'width':1280,'height':900})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        if os.getenv('AUTH_SCREENSHOTS'):page.screenshot(path='/tmp/tenant-first-desktop.png')
        page.get_by_label('Temporary password',exact=True).fill('temporary-fixture')
        page.get_by_label('New password or PIN',exact=True).fill('7529')
        page.get_by_label('Confirm new password or PIN',exact=True).fill('7529')
        page.get_by_role('button',name='Save',exact=True).click()
        expect(page.get_by_role('heading',name='Profile',exact=True)).to_be_visible()
        assert page.evaluate("sessionStorage.getItem('dwellio.tenant.session.v2')")==TOKENS[2]
        page.get_by_text('Registered information',exact=True).click()
        expect(page.get_by_text('Not provided',exact=True)).to_be_visible()
        page.get_by_role('button',name='Change password or PIN').click()
        expect(page.get_by_role('heading',name='Change password or PIN')).to_be_visible()
        page.get_by_role('button',name='Cancel').click()
        expect(page.get_by_role('heading',name='Profile',exact=True)).to_be_visible()
        page.get_by_role('button',name='Change password or PIN').click()
        page.get_by_label('Current password or PIN',exact=True).fill('7529')
        page.get_by_label('New password or PIN',exact=True).fill('9275')
        page.get_by_label('Confirm new password or PIN',exact=True).fill('9275')
        page.get_by_role('button',name='Save changes').click()
        expect(page.get_by_role('status')).to_contain_text('Password or PIN updated')
        assert page.evaluate("sessionStorage.getItem('dwellio.tenant.session.v2')")==TOKENS[3]
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        if os.getenv('AUTH_SCREENSHOTS'):page.screenshot(path='/tmp/tenant-profile-updated.png')
        page.get_by_role('button',name='Sign out').click()
        expect(page.get_by_role('heading',name='Enter organisation code')).to_be_visible()
        assert page.evaluate("sessionStorage.getItem('dwellio.tenant.session.v2')") is None
        assert not state['errors'],state['errors']
        print('PASS tenant security: recovery, mandatory gate, mismatch, incorrect current password, expired session, 4-digit PIN, profile, cancel, password rotation success, logout')
        browser.close()
finally:
    server.terminate()
    try:server.wait(timeout=5)
    except subprocess.TimeoutExpired:server.kill()
