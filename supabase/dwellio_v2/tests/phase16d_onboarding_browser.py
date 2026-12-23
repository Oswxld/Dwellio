"""Exercise the redesigned setup wizard using a mocked landlord session and onboarding RPC."""
import base64, json, os, subprocess, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[3]
BASE='http://127.0.0.1:4192'
USER={'id':'00000000-0000-4000-8000-000000000001','email':'owner@example.test','aud':'authenticated','role':'authenticated','app_metadata':{},'user_metadata':{},'created_at':'2025-01-01T00:00:00Z'}
def part(data):return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip('=')
TOKEN=part({'alg':'HS256','typ':'JWT'})+'.'+part({'sub':USER['id'],'exp':int(time.time())+3600,'role':'authenticated'})+'.fixture'
SESSION={'access_token':TOKEN,'refresh_token':'fixture-refresh','token_type':'bearer','expires_in':3600,'expires_at':int(time.time())+3600,'user':USER}
state={'rpc':[],'membership':0,'errors':[]}
def reply(route,data,status=200):
    route.fulfill(status=status,content_type='application/json',headers={'Access-Control-Allow-Origin':BASE,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'},body=json.dumps(data))
def mock(route):
    req=route.request
    if req.method=='OPTIONS':return reply(route,{})
    if '/auth/v1/token?grant_type=password' in req.url:return reply(route,SESSION)
    if '/rest/v1/organization_members?' in req.url:
        state['membership']+=1
        return reply(route,[])
    if '/rest/v1/rpc/complete_onboarding' in req.url:
        state['rpc'].append(req.post_data_json)
        assert req.headers.get('authorization')=='Bearer '+TOKEN
        if len(state['rpc'])==1:return reply(route,{'message':'Fixture setup conflict','code':'23505'},400)
        return reply(route,'00000000-0000-4000-8000-000000000010')
    state['errors'].append('Unexpected request: '+req.url)
    return reply(route,{},400)

server=subprocess.Popen(['npm','run','dev','--','--host','127.0.0.1','--port','4192','--strictPort'],cwd=ROOT,env=dict(os.environ,VITE_SUPABASE_URL='https://fixture.supabase.example',VITE_SUPABASE_ANON_KEY='fixture-public-key'),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(60):
        try:urllib.request.urlopen(BASE,timeout=1).close();break
        except OSError:time.sleep(.3)
    else:raise RuntimeError('Local Vite failed to start')
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
        page=browser.new_page(viewport={'width':1440,'height':900})
        page.route('https://fixture.supabase.example/**',mock)
        page.route('https://fonts.googleapis.com/**',lambda route:route.abort())
        page.route('https://fonts.gstatic.com/**',lambda route:route.abort())
        page.on('pageerror',lambda e:state['errors'].append(str(e)))
        page.goto(BASE+'/login')
        page.get_by_label('Email',exact=True).fill(USER['email'])
        page.get_by_label('Password',exact=True).fill('fixture-password')
        page.get_by_role('button',name='Sign in',exact=True).click()
        expect(page.get_by_role('heading',name='Let’s set up your organisation.')).to_be_visible()
        preview=page.get_by_role('complementary',name='Organisation hierarchy preview')
        expect(preview).to_be_visible()
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_role('alert')).to_contain_text('Organisation name is required.')
        expect(page.get_by_label('Organisation name',exact=True)).to_have_attribute('aria-invalid','true')
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-setup-required-desktop.png')
        page.get_by_label('Organisation name',exact=True).fill('Fixture Homes')
        expect(preview).to_contain_text('Fixture Homes')
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-setup-org-desktop.png')
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_role('heading',name='Add your first property.')).to_be_visible()
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_role('alert')).to_contain_text('Property name is required.')
        page.get_by_label('Property name',exact=True).fill('Fixture Plaza')
        page.get_by_label('Address Optional').fill('Gataka Road')
        expect(preview).to_contain_text('Fixture Plaza · Gataka Road')
        page.get_by_role('button',name='Back',exact=True).click()
        expect(page.get_by_label('Organisation name',exact=True)).to_have_value('Fixture Homes')
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_label('Property name',exact=True)).to_have_value('Fixture Plaza')
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_role('heading',name='How many buildings?')).to_be_visible()
        count=page.get_by_label('Number of buildings')
        for invalid in ('0','101','1.5',''):
            count.fill(invalid)
            expect(count).to_have_attribute('aria-invalid','true')
            expect(page.get_by_role('button',name='Generate building fields',exact=True)).to_be_disabled()
            expect(page.get_by_role('button',name='Continue',exact=True)).to_be_disabled()
        count.fill('1')
        page.get_by_role('button',name='Increase building count').click()
        expect(count).to_have_value('2')
        page.get_by_role('button',name='Generate building fields',exact=True).click()
        expect(page.get_by_label('Building 1',exact=True)).to_be_visible()
        page.get_by_label('Building 1',exact=True).fill('Block A')
        page.get_by_label('Building 2',exact=True).fill('Block B')
        expect(preview).to_contain_text('Block A, Block B')
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-setup-buildings-desktop.png')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        page.set_viewport_size({'width':390,'height':844})
        expect(preview).not_to_be_visible()
        expect(page.get_by_role('region',name='Structure preview')).to_contain_text('Block A, Block B')
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-setup-buildings-mobile.png')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        page.get_by_role('button',name='Increase building count').click()
        expect(page.get_by_role('button',name='Continue',exact=True)).to_be_disabled()
        page.get_by_role('button',name='Generate building fields',exact=True).click()
        expect(page.get_by_label('Building 3',exact=True)).to_be_visible()
        expect(page.get_by_label('Building 1',exact=True)).to_have_value('Block A')
        page.get_by_role('button',name='Decrease building count').click()
        page.get_by_role('button',name='Generate building fields',exact=True).click()
        expect(page.get_by_label('Building 3',exact=True)).to_have_count(0)
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_role('heading',name='Configure each building.')).to_be_visible()
        expect(page.get_by_label('Number of floors').first).to_have_value('1')
        page.get_by_label('Units on Ground').first.fill('2')
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_role('heading',name='Name your units.')).to_be_visible()
        page.get_by_role('button',name='Finish setup').click()
        expect(page.get_by_role('alert')).to_contain_text('Please give every building, floor, and unit a name')
        assert not state['rpc']
        page.get_by_label('Ground unit 1',exact=True).fill('A1')
        page.get_by_label('Ground unit 1',exact=True).press('Enter')
        expect(page.get_by_label('Ground unit 2',exact=True)).to_be_focused()
        page.get_by_label('Ground unit 2',exact=True).fill('A2')
        page.get_by_label('Building',exact=True).select_option('1')
        page.get_by_label('Ground unit 1',exact=True).fill('B1')
        page.get_by_role('button',name='Finish setup').click()
        expect(page.get_by_role('alert')).to_contain_text('Fixture setup conflict')
        expected={'p_org_name':'Fixture Homes','p_org_slug':'fixture-homes','p_property_name':'Fixture Plaza','p_address':'Gataka Road','p_buildings':[{'name':'Block A','floors':[{'name':'Ground','floorNumber':0,'units':[{'name':'A1'},{'name':'A2'}]}]},{'name':'Block B','floors':[{'name':'Ground','floorNumber':0,'units':[{'name':'B1'}]}]}]}
        assert state['rpc']==[expected],state['rpc']
        page.get_by_role('button',name='Finish setup').click()
        expect(page.get_by_role('heading',name='Let’s set up your organisation.')).to_be_visible()
        assert state['rpc']==[expected,expected] and state['membership']>=2
        assert not state['errors'],state['errors']
        print('PASS onboarding: desktop/mobile preview, required fields, count bounds, generation, preserved edits, floors, Enter navigation, complete_onboarding payload, retry, context reload')
        browser.close()
finally:
    server.terminate()
    try:server.wait(timeout=5)
    except subprocess.TimeoutExpired:server.kill()
