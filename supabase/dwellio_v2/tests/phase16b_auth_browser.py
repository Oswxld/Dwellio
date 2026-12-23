"""Meridian authentication UI regression with mock Supabase, no real accounts or emails."""
import base64, json, os, subprocess, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
BASE = 'http://127.0.0.1:4190'
EMAIL = 'fixture@example.test'
USER = {'id':'00000000-0000-4000-8000-000000000001','email':EMAIL,'aud':'authenticated','role':'authenticated','app_metadata':{},'user_metadata':{'full_name':'Fixture Person'},'created_at':'2025-01-01T00:00:00Z'}
def part(data): return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip('=')
TOKEN = part({'alg':'HS256','typ':'JWT'})+'.'+part({'sub':USER['id'],'exp':int(time.time())+3600,'role':'authenticated'})+'.fixture'
SESSION = {'access_token':TOKEN,'refresh_token':'fixture-refresh','token_type':'bearer','expires_in':3600,'expires_at':int(time.time())+3600,'user':USER}
state = {'pending':None,'membership':[],'calls':[],'errors':[],'mode':'hold'}

def reply(route,data,status=200):
    route.fulfill(status=status,content_type='application/json',headers={'Access-Control-Allow-Origin':BASE,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'},body=json.dumps(data))

def mock(route):
    req=route.request
    if req.method=='OPTIONS': return reply(route,{})
    if '/auth/v1/token?grant_type=password' in req.url:
        body=req.post_data_json
        assert body['email']==EMAIL and body['password']=='fixture-password'
        state['calls'].append('landlord-login')
        if state['mode']=='hold': state['pending']=route; return
        return reply(route,SESSION)
    if '/auth/v1/signup' in req.url:
        body=req.post_data_json
        assert body['email']==EMAIL and body['password']=='fixture-password' and body['data']['full_name']=='Fixture Person'
        state['calls'].append('landlord-signup')
        if state['mode']=='duplicate': return reply(route,{'error_code':'user_already_exists','msg':'User already registered'},422)
        return reply(route,USER)
    if '/rest/v1/organization_members?' in req.url:
        state['membership'].append(route)
        return
    if '/auth/v1/logout' in req.url:
        state['calls'].append('landlord-logout')
        assert 'scope=local' in req.url
        return reply(route,{})
    if '/functions/v1/dwellio-tenant-auth' in req.url:
        body=req.post_data_json
        assert body['action']=='login' and body['organization_code']=='fixture-org' and body['username']=='james' and body['password']=='7529'
        assert 'authorization' not in req.headers
        state['calls'].append('tenant-login')
        return reply(route,{'error':'Invalid login credentials'},401)
    state['errors'].append('Unexpected request: '+req.url)
    return reply(route,{},400)

server=subprocess.Popen(['npm','run','dev','--','--host','127.0.0.1','--port','4190','--strictPort'],cwd=ROOT,env=dict(os.environ,VITE_SUPABASE_URL='https://fixture.supabase.example',VITE_SUPABASE_ANON_KEY='fixture-public-key'),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(60):
        try: urllib.request.urlopen(BASE,timeout=1).close(); break
        except OSError: time.sleep(.3)
    else: raise RuntimeError('Local Vite failed to start')
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
        page=browser.new_page(viewport={'width':1440,'height':900})
        page.route('https://fixture.supabase.example/**',mock)
        page.route('https://fonts.googleapis.com/**',lambda route:route.abort())
        page.route('https://fonts.gstatic.com/**',lambda route:route.abort())
        page.on('pageerror',lambda e:state['errors'].append(str(e)))
        page.goto(BASE+'/login')
        expect(page.get_by_role('heading',name='Welcome back')).to_be_visible()
        expect(page.locator('.meridian-courtyard-desktop')).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        if os.environ.get('AUTH_SCREENSHOTS'): page.screenshot(path='/tmp/dwellio-auth-desktop.png')
        page.get_by_label('Email',exact=True).fill(EMAIL)
        page.get_by_label('Password',exact=True).fill('fixture-password')
        page.get_by_role('button',name='Show password').click()
        expect(page.get_by_label('Password',exact=True)).to_have_attribute('type','text')
        page.get_by_role('button',name='Hide password').click()
        expect(page.get_by_label('Password',exact=True)).to_have_attribute('type','password')
        page.get_by_role('button',name='Sign in',exact=True).click()
        expect(page.get_by_role('button',name='Signing in…')).to_be_disabled()
        expect(page.get_by_label('Email',exact=True)).to_be_disabled()
        expect(page.get_by_label('Password',exact=True)).to_be_disabled()
        assert state['pending']
        reply(state['pending'],{'error_code':'invalid_credentials','msg':'Invalid login credentials'},400)
        expect(page.get_by_role('alert')).to_contain_text('Email or password did not match')
        expect(page.get_by_label('Email',exact=True)).to_have_attribute('aria-invalid','true')
        expect(page.get_by_label('Password',exact=True)).to_have_attribute('aria-invalid','true')
        page.get_by_role('button',name='Create account').click()
        expect(page.get_by_role('heading',name='Create landlord account')).to_be_visible()
        page.get_by_label('Full name').fill('Fixture Person')
        page.get_by_label('Password',exact=True).fill('fixture-password')
        state['mode']='duplicate'
        page.get_by_role('button',name='Create account').click()
        expect(page.get_by_role('alert')).to_contain_text('already exists')
        expect(page.get_by_label('Email',exact=True)).to_have_attribute('aria-invalid','true')
        state['mode']='confirm'
        page.get_by_role('button',name='Create account').click()
        expect(page.get_by_role('heading',name='Check your email')).to_be_visible()
        expect(page.get_by_text(EMAIL,exact=True)).to_be_visible()
        page.get_by_role('button',name='Back to sign in').click()
        expect(page.get_by_label('Password',exact=True)).to_have_value('')
        page.set_viewport_size({'width':390,'height':844})
        expect(page.locator('.meridian-courtyard-mobile')).to_be_visible()
        expect(page.locator('.meridian-courtyard-desktop')).not_to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        if os.environ.get('AUTH_SCREENSHOTS'): page.screenshot(path='/tmp/dwellio-auth-mobile.png')
        page.get_by_role('link',name='Tenant',exact=True).click()
        expect(page.get_by_role('heading',name='Enter organisation code')).to_be_visible()
        before=list(state['calls'])
        page.get_by_label('Organization code').fill('FIXTURE-ORG')
        page.get_by_role('button',name='Continue to tenant portal').click()
        expect(page.get_by_role('heading',name='Welcome home.')).to_be_visible()
        assert state['calls']==before
        page.get_by_role('button',name='Change',exact=True).click()
        expect(page.get_by_label('Organization code')).to_have_value('FIXTURE-ORG')
        page.get_by_role('button',name='Continue to tenant portal').click()
        page.get_by_label('Username').fill('James')
        page.get_by_label('Password or PIN',exact=True).fill('7529')
        page.get_by_role('button',name='Sign in',exact=True).click()
        expect(page.get_by_role('alert')).to_contain_text('Invalid login credentials')
        assert state['calls'][-1]=='tenant-login'
        assert page.evaluate("sessionStorage.getItem('dwellio.tenant.session.v2')") is None
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        page.get_by_role('link',name='Landlord / Manager').click()
        expect(page.get_by_role('heading',name='Welcome back')).to_be_visible()
        page.get_by_label('Email',exact=True).fill(EMAIL)
        page.get_by_label('Password',exact=True).fill('fixture-password')
        state['mode']='login'
        page.get_by_role('button',name='Sign in',exact=True).click()
        expect(page.get_by_role('heading',name='Restoring session…')).to_be_visible()
        expect(page.get_by_text('Signing in as '+EMAIL)).to_be_visible()
        page.get_by_role('button',name='Use another account').click()
        expect(page.get_by_role('heading',name='Welcome back')).to_be_visible()
        assert state['calls'][-1]=='landlord-logout'
        for route in state['membership']: reply(route,None)
        expect(page.get_by_role('heading',name='Welcome back')).to_be_visible()
        assert not state['errors'],state['errors']
        print('PASS auth: desktop/mobile, password reveal, pending/invalid sign-in, signup error/confirmation, tenant two-step isolation and PIN, session restoration and account switch')
        browser.close()
finally:
    server.terminate()
    try: server.wait(timeout=5)
    except subprocess.TimeoutExpired: server.kill()
