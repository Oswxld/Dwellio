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
state={'rpc':[],'membership':0,'errors':[],'pending':None,'existing_on_retry':False}
def reply(route,data,status=200):
    route.fulfill(status=status,content_type='application/json',headers={'Access-Control-Allow-Origin':BASE,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'},body=json.dumps(data))
def mock(route):
    req=route.request
    if req.method=='OPTIONS':return reply(route,{})
    if '/auth/v1/token?grant_type=password' in req.url:return reply(route,SESSION)
    if '/rest/v1/organization_members?' in req.url:
        state['membership']+=1
        if state['existing_on_retry'] and 'organizations.setup_completed=eq.true' in req.url:
            return reply(route,[{'organization_id':'00000000-0000-4000-8000-000000000010','organizations':{'id':'00000000-0000-4000-8000-000000000010','setup_completed':True}}])
        return reply(route,[])
    if '/rest/v1/rpc/complete_onboarding' in req.url:
        state['rpc'].append(req.post_data_json)
        assert req.headers.get('authorization')=='Bearer '+TOKEN
        if len(state['rpc'])==1:state['pending']=route;return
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
        expect(page.get_by_role('heading',name='Configure buildings')).to_be_visible()
        expect(page.get_by_label('Number of floors')).to_have_value('1')
        expect(page.get_by_role('button',name='Block B',exact=True)).to_have_attribute('aria-expanded','false')
        page.get_by_label('Number of floors').fill('2')
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_role('alert')).to_contain_text('Regenerate floors')
        page.get_by_role('button',name='Regenerate floors').click()
        expect(page.get_by_label('Floor 2 name')).to_have_value('Floor 1')
        page.get_by_label('Floor 2 name').fill('First')
        page.get_by_label('Units on First').fill('3')
        page.get_by_label('Units on Ground').fill('2')
        expect(page.get_by_text('Total: 6 units',exact=True)).to_be_visible()
        page.set_viewport_size({'width':1440,'height':900})
        expect(preview).to_contain_text('First')
        expect(preview).to_contain_text('6 units')
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-config-desktop.png')
        page.get_by_role('button',name='Block B',exact=True).click()
        expect(page.get_by_label('Number of floors')).to_have_value('1')
        page.set_viewport_size({'width':390,'height':844})
        page.get_by_role('button',name='Block A',exact=True).click()
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-config-mobile.png')
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_role('button',name='Block A (5)',exact=True)).to_be_visible()
        page.get_by_label('Ground floor unit 1',exact=True).fill('A1')
        page.get_by_label('Ground floor unit 1',exact=True).press('Enter')
        expect(page.get_by_label('Ground floor unit 2',exact=True)).to_be_focused()
        page.get_by_label('Ground floor unit 2',exact=True).fill('A1')
        page.get_by_label('Ground floor unit 2',exact=True).press('Enter')
        expect(page.get_by_label('First floor unit 1',exact=True)).to_be_focused()
        page.get_by_label('First floor unit 1',exact=True).fill('A1')
        page.get_by_label('First floor unit 2',exact=True).fill('A3')
        page.get_by_role('button',name='Block B (1)',exact=True).click()
        page.get_by_label('Ground floor unit 1',exact=True).fill('B1')
        page.get_by_role('button',name='Finish setup').click()
        expect(page.get_by_role('alert')).to_contain_text('Fix 2 unit names')
        assert not state['rpc']
        page.get_by_role('button',name='Jump to duplicate',exact=False).click()
        expect(page.get_by_label('Ground floor unit 2',exact=True)).to_be_focused()
        expect(page.get_by_label('Ground floor unit 2',exact=True)).to_have_attribute('aria-invalid','true')
        page.set_viewport_size({'width':1440,'height':900})
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-units-errors-desktop.png')
        page.get_by_label('Ground floor unit 2',exact=True).fill('A2')
        page.get_by_role('button',name='Jump to missing',exact=False).click()
        expect(page.get_by_label('First floor unit 3',exact=True)).to_be_focused()
        page.get_by_label('First floor unit 3',exact=True).fill('A4')
        expect(page.get_by_text('6 of 6 named',exact=True).first).to_be_visible()
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-units-desktop.png')
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-units-mobile.png')
        page.get_by_role('button',name='Finish setup').click()
        expect(page.get_by_role('heading',name='Saving Fixture Plaza…')).to_be_visible()
        expect(page.get_by_role('button',name='Saving setup…')).to_be_disabled()
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-setup-saving.png')
        assert state['pending']
        reply(state['pending'],{'message':'Fixture setup conflict','code':'23505'},400)
        expect(page.get_by_role('alert')).to_contain_text('Fixture setup conflict')
        expected={'p_org_name':'Fixture Homes','p_org_slug':'fixture-homes','p_property_name':'Fixture Plaza','p_address':'Gataka Road','p_buildings':[{'name':'Block A','floors':[{'name':'Ground','floorNumber':0,'units':[{'name':'A1'},{'name':'A2'}]},{'name':'First','floorNumber':1,'units':[{'name':'A1'},{'name':'A3'},{'name':'A4'}]}]},{'name':'Block B','floors':[{'name':'Ground','floorNumber':0,'units':[{'name':'B1'}]}]}]}
        assert state['rpc']==[expected],state['rpc']
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-setup-failed.png')
        failed_draft=page.evaluate("sessionStorage.getItem('dwellio.setup.draft.v2.'+"+json.dumps(USER['id'])+")")
        page.reload()
        expect(page.get_by_role('alert')).to_contain_text('Could not save setup')
        page.get_by_role('button',name='Review unit names').click()
        expect(page.get_by_label('Ground floor unit 2',exact=True)).to_have_value('A2')
        page.get_by_role('button',name='Finish setup').click()
        expect(page.get_by_role('heading',name='Fixture Plaza is ready.')).to_be_visible()
        expect(page.get_by_text('0 of 6 units occupied',exact=False)).to_be_visible()
        page.set_viewport_size({'width':1440,'height':900})
        if os.environ.get('SETUP_SCREENSHOTS'):page.screenshot(path='/tmp/dwellio-setup-complete.png')
        assert state['rpc']==[expected,expected]
        assert page.evaluate("sessionStorage.getItem('dwellio.setup.draft.v2.'+"+json.dumps(USER['id'])+")") is None
        before=state['membership']
        page.get_by_role('button',name='Open landlord workspace').click()
        expect(page.get_by_role('heading',name='Let’s set up your organisation.')).to_be_visible()
        assert state['membership']>before
        # A lost response followed by a verified completed membership must
        # open the workspace without sending complete_onboarding again.
        state['existing_on_retry']=True
        page.evaluate("([k,v])=>sessionStorage.setItem(k,v)",['dwellio.setup.draft.v2.'+USER['id'],failed_draft])
        page.reload()
        expect(page.get_by_role('alert')).to_contain_text('Could not save setup')
        page.get_by_role('button',name='Retry save').click()
        expect(page.get_by_role('heading',name='Let’s set up your organisation.')).to_be_visible()
        assert state['rpc']==[expected,expected]
        assert not state['errors'],state['errors']
        print('PASS onboarding: requirements, generation, uneven floors, desktop/mobile naming, cross-floor Enter, duplicate/missing jumps, exact RPC, saving, failure recovery after reload, completion and workspace context reload')
        browser.close()
finally:
    server.terminate()
    try:server.wait(timeout=5)
    except subprocess.TimeoutExpired:server.kill()
