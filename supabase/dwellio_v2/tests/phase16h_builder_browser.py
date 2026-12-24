"""Builder browser test: fake atomic RPCs only, never production."""
import json, os, subprocess, time, urllib.request, base64
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[3]
base='http://127.0.0.1:4197'; org='org-fixture'; prop='property-1'
state={'fail':False,'limited':False,'empty':False,'errors':[],'mutation':'reject','calls':[]}
properties=[dict(id=prop,organization_id=org,name='SKL Plaza',address='Gataka Road',city='Nairobi',county=None,status='active'),dict(id='property-2',organization_id=org,name='River Court',address='Rongai',city=None,county=None,status='inactive')]
buildings=[dict(id='b1',property_id=prop,name='Block A',sort_order=1),dict(id='b2',property_id=prop,name='Block C',sort_order=2)]
floors=[dict(id='f1',building_id='b1',name='Ground floor',floor_number=0,sort_order=0),dict(id='f2',building_id='b1',name='Third floor',floor_number=3,sort_order=3)]
units=[dict(id='u1',floor_id='f1',name='A01',position=1,status='occupied',default_rent_amount=9000),dict(id='u2',floor_id='f1',name='A02',position=2,status='vacant',default_rent_amount=8500)]
def mock(route):
    req=route.request; parsed=urlparse(req.url); table=parsed.path.split('/')[-1]; q=parse_qs(parsed.query)
    headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,HEAD,POST,OPTIONS','Access-Control-Expose-Headers':'content-range'}
    def reply(data,code=200):route.fulfill(status=code,headers=headers,content_type='application/json',body=json.dumps(data))
    if req.method=='OPTIONS':return reply({})
    if table=='dwellio_v2_workspace_access':return reply(dict(organization_id=org,state='limited' if state['limited'] else 'active',can_manage=True,can_create=not state['limited'],pause_on=None))
    if table.startswith('dashboard_add_'):
        payload=req.post_data_json
        state['calls'].append((table,payload))
        assert payload['p_property_id']==prop
        if state['mutation']=='reject':return reply({'code':'P0001','message':'Fixture confirmed rejection'},400)
        if state['mutation']=='uncertain':return reply({'message':'gateway timeout'},504)
        if table=='dashboard_add_building_with_floor_units':
            bid='b-new'; fid='f-new'
            buildings.append(dict(id=bid,property_id=prop,name=payload['p_building_name'],sort_order=3))
            floors.append(dict(id=fid,building_id=bid,name=payload['p_floor_name'],floor_number=payload['p_floor_number'],sort_order=0))
        elif table=='dashboard_add_floor_with_units':
            bid=payload['p_building_id'];fid='f-more'
            floors.append(dict(id=fid,building_id=bid,name=payload['p_floor_name'],floor_number=payload['p_floor_number'],sort_order=1))
        else:bid=payload['p_building_id'];fid=payload['p_floor_id']
        for i,u in enumerate(payload['p_units']):units.append(dict(id='created-'+str(len(units)),floor_id=fid,name=u['name'],position=10+i,status='vacant',default_rent_amount=u['default_rent_amount']))
        return reply(dict(property_id=prop,building_id=bid,floor_id=fid,units_created=len(payload['p_units'])))
    if table=='organizations':return reply({'name':'SKL Homes'})
    if table=='organization_members':return reply([])
    if table=='properties':
        assert q.get('organization_id')==['eq.'+org],q
        if 'id' in q:return reply(next((p for p in properties if q['id']==['eq.'+p['id']]),None))
        return reply([] if state['empty'] else properties)
    if req.method=='HEAD':
        count=2 if table=='buildings' or 'status' not in q else 1 if 'eq.occupied' in q.get('status',[]) else 2
        if 'property-2' in req.url:count=0
        return route.fulfill(status=200,headers={**headers,'Content-Range':f'0-{count-1}/{count}' if count else '*/0'},body='')
    if table=='buildings':
        if state['fail']:return reply({'message':'Fixture failure'},400)
        return reply(buildings if q.get('property_id')==['eq.'+prop] else [])
    if table=='floors':return reply(floors)
    if table=='units':return reply(units)
    if table=='leases':
        assert q.get('organization_id')==['eq.'+org] and 'u1' in q['unit_id'][0]
        return reply([dict(id='l1',tenant_id='t1',unit_id='u1',rent_amount=12000,billing_frequency='monthly',status='active',start_date='2025-01-01')])
    if table=='tenants':
        assert q.get('organization_id')==['eq.'+org]
        return reply([dict(id='t1',full_name='Amina Njoroge')])
    if table=='invoices':
        assert q.get('lease_id')==['eq.l1'] and q.get('unit_id')==['eq.u1'] and q.get('tenant_id')==['eq.t1']
        return reply([dict(id='i1',status='partially_paid')])
    return reply({'message':'Not available in fixture'},503)
html=root/'phase16h-fixture.html'; entry=root/'phase16h-fixture.tsx'
server=None
try:
    html.write_text('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/phase16h-fixture.tsx"></script>')
    entry.write_text("""import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route}from'react-router-dom';import{WorkspaceAccessProvider}from'./src/lib/WorkspaceAccess';import PropertiesPage from './src/pages/PropertiesPage';import Builder from './src/features/properties/components/DashboardQuickAddFlow';import PropertyDetailsPage from './src/pages/PropertyDetailsPage';import './src/styles/global.css';import './src/styles/meridian.css';createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/builder']}><WorkspaceAccessProvider organizationId="org-fixture"><Routes><Route path="/builder" element={<Builder kind="building" organizationId="org-fixture" onClose={()=>{}} onCreated={()=>{}}/>}/><Route path="/properties" element={<PropertiesPage organizationId="org-fixture"/>}/><Route path="/properties/:propertyId" element={<PropertyDetailsPage organizationId="org-fixture"/>}/><Route path="/tenants/:id" element={<h1>Tenant ledger fixture</h1>}/></Routes></WorkspaceAccessProvider></MemoryRouter>);""")
    env=dict(os.environ,VITE_SUPABASE_URL='https://fixture.supabase.example',VITE_SUPABASE_ANON_KEY='fixture-public-key')
    server=subprocess.Popen(['npm','run','dev','--','--host','127.0.0.1','--port','4197','--strictPort'],cwd=root,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    for _ in range(60):
        try:urllib.request.urlopen(base+'/'+html.name,timeout=1).close();break
        except OSError:time.sleep(.3)
    else:raise RuntimeError('Vite failed to start')
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
        page=browser.new_page(viewport={'width':390,'height':844})
        page.route('https://fixture.supabase.example/**',mock)
        page.route('https://fonts.googleapis.com/**',lambda r:r.abort())
        page.on('pageerror',lambda e:state['errors'].append(str(e)))
        page.goto(base+'/'+html.name)

        dialog=page.get_by_role('dialog')
        expect(dialog.get_by_role('heading',name='Add to property structure')).to_be_visible()
        expect(dialog.get_by_role('button',name='River Court',exact=False)).to_have_count(0)
        dialog.get_by_role('button',name='SKL Plaza',exact=False).click()
        dialog.get_by_role('button',name='Continue',exact=True).click()
        expect(dialog.get_by_role('heading',name='Building & first floor details')).to_be_visible()
        dialog.get_by_label('New building name').fill('Block D')
        dialog.get_by_label('First floor name').fill('Ground')
        dialog.get_by_label('Floor number').fill('0')
        dialog.get_by_role('button',name='Continue to units').click()
        dialog.get_by_role('button',name='Review & create').click()
        expect(dialog.get_by_text('Enter a unit name (up to 100 characters).')).to_be_visible()
        dialog.get_by_role('textbox',name='Unit name',exact=False).fill('D01')
        dialog.get_by_role('textbox',name='Unit 1 default rent').fill('-1')
        dialog.get_by_role('button',name='Review & create').click()
        expect(dialog.get_by_text('Enter KSh 0 or more, up to two decimal places.')).to_be_visible()
        dialog.get_by_role('textbox',name='Unit 1 default rent').fill('18,500.00')
        dialog.get_by_role('button',name='Add another unit').click()
        dialog.get_by_role('textbox',name='Unit 2 name').fill('d01')
        dialog.get_by_role('button',name='Review & create').click()
        expect(dialog.get_by_text('This name is listed more than once.')).to_have_count(2)
        dialog.get_by_role('textbox',name='Unit 2 name').fill('D02')
        dialog.get_by_role('button',name='Review & create').click()
        expect(dialog.get_by_role('heading',name='Review & create')).to_be_visible()
        expect(dialog.get_by_text('KSh 18,500.00 / mo')).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        assert dialog.evaluate('el=>el.getBoundingClientRect().bottom<=innerHeight+1')
        dialog.get_by_role('button',name='Create',exact=True).click()
        expect(dialog.get_by_text('Fixture confirmed rejection')).to_be_visible()
        expect(dialog.get_by_text('D01',exact=True)).to_be_visible()
        assert len(state['calls'])==1
        state['mutation']='success'
        dialog.get_by_role('button',name='Retry',exact=True).click()
        expect(dialog.get_by_role('heading',name='2 units created')).to_be_visible()
        expect(dialog.get_by_role('button',name='D01',exact=True)).to_be_visible()
        assert state['calls'][0]==state['calls'][1]
        assert state['calls'][1][1]['p_units']==[{'name':'D01','default_rent_amount':18500},{'name':'D02','default_rent_amount':None}]
        dialog.get_by_role('button',name='Add more units').click()
        expect(dialog.get_by_role('heading',name='Add units',exact=True)).to_be_visible()
        dialog.get_by_role('textbox',name='Unit name',exact=False).fill('D01')
        dialog.get_by_role('button',name='Review & create').click()
        expect(dialog.get_by_text('D01 already exists on Ground.')).to_be_visible()
        dialog.get_by_role('textbox',name='Unit name',exact=False).fill('D03')
        dialog.get_by_role('button',name='Review & create').click()
        state['mutation']='uncertain'
        page.set_viewport_size({'width':1280,'height':900})
        dialog.get_by_role('button',name='Create',exact=True).click()
        expect(dialog.get_by_text('Save result unknown')).to_be_visible()
        expect(dialog.get_by_role('button',name='Retry',exact=True)).to_have_count(0)
        expect(dialog.get_by_role('button',name='Check property inventory')).to_be_visible()
        assert len(state['calls'])==3
        assert state['calls'][-1][0]=='dashboard_add_units'
        assert state['calls'][-1][1]['p_floor_id']=='f-new'
        assert not state['errors'],state['errors']
        browser.close()
    print('PASS builder: path selection, row validation, KSh parsing, review, confirmed rejection/retry, atomic success, adding more, duplicate checks, ambiguous failure without replay, mobile/desktop')
finally:
    if server:server.terminate()
    html.unlink(missing_ok=True);entry.unlink(missing_ok=True)
