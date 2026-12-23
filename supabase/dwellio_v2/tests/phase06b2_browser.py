import json
from playwright.sync_api import sync_playwright, expect
BASE='http://127.0.0.1:4175'
token_a='dwellio_t1_'+'a'*64
token_b='dwellio_t1_'+'b'*64
tenant='00000000-0000-4000-8000-000000000020'
org='00000000-0000-4000-8000-000000000010'
lease_id='00000000-0000-4000-8000-000000000030'
inv_id='00000000-0000-4000-8000-000000000100'
property_id='00000000-0000-4000-8000-000000000050'
attempt_id='00000000-0000-4000-8000-000000000080'
state={'payment_status':None,'payment_enabled':False,'token':None,'must_change':True,'lease':'pending_confirmation','calls':[],'requests':[],'errors':[]}
def session(): return {'tenant_id':tenant,'organization_id':org,'username':'james','must_change_password':state['must_change'],'expires_at':'2099-01-01T00:00:00Z'}
def snapshot():
 return {'tenant':{'id':tenant,'full_name':'Fixture Tenant','email':None,'phone':'0700000000','identification_type':'national_id','masked_identification_number':'••••23','date_of_birth':None,'status':'active'},'organization':{'id':org,'name':'Fixture Property','slug':'fixture-org'},'lease':{'id':lease_id,'status':state['lease'],'start_date':'2026-01-01','end_date':'2098-01-01','notice_date':None,'move_out_date':None,'rent_amount':15000,'deposit_amount':15000,'due_day':5,'billing_frequency':'monthly','grace_period_days':3,'property_name':'Fixture Plaza','property_address':None,'property_city':None,'building_name':'Block A','floor_name':'1','floor_number':1,'unit_name':'A1'},'emergency_contact':{'full_name':'Fixture Contact','relationship':'Sibling','phone':'0700000001'},'outstanding_balance':15000}
invoice={'id':inv_id,'invoice_number':'FIX-001','status':'issued','issued_at':'2026-12-01','created_at':'2026-12-01','due_date':'2026-12-05','period_start':'2026-12-01','period_end':'2026-12-31','invoice_type':'regular','property_name':'Fixture Plaza','unit_name':'A1','tenant_name':'Fixture Tenant','current_charges':15000,'previous_balance':0,'total_payable':15000,'total_receivable':15000,'total_paid':0,'total_deposit_applied':0,'total_credits':0,'total_debits':0,'outstanding_amount':15000}
def respond(route,status,data):
 route.fulfill(status=status,content_type='application/json',headers={'Access-Control-Allow-Origin':BASE,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'},body=json.dumps(data))
def mock(route):
 req=route.request
 if req.method=='OPTIONS': return respond(route,200,{})
 if '/functions/v1/dwellio-tenant-auth' not in req.url:
  state['errors'].append('Unexpected Supabase request: '+req.url);return respond(route,400,{'error':'Unexpected API'})
 body=req.post_data_json; action=body['action'];state['calls'].append(action)
 if action=='login':
  assert body['organization_code']=='fixture-org' and body['username']=='james'
  assert 'authorization' not in req.headers
  assert body['password']==('temporary-fixture' if state['must_change'] else '7529')
  state['token']=token_a if state['must_change'] else token_b
  return respond(route,200,{'session':session(),'token':state['token']})
 if req.headers.get('authorization')!='Bearer '+str(state['token']):return respond(route,401,{'error':'Authentication required'})
 if action=='session':return respond(route,200,{'session':session()})
 if action=='change_password':
  assert body['current_password']=='temporary-fixture' and body['new_password']=='7529'
  state['must_change']=False;state['token']=token_b
  return respond(route,200,{'session':session(),'token':token_b})
 if action=='logout':state['token']=None;return respond(route,200,{'ok':True})
 if state['must_change']:return respond(route,403,{'error':'Change password first'})
 if action=='portal':return respond(route,200,{'portal':snapshot()})
 if action=='respond_lease':
  assert body['lease_id']==lease_id and body['decision']=='accept';state['lease']='active';return respond(route,200,{'lease':{'lease_id':lease_id,'status':'active'}})
 if action=='move_out_requests':return respond(route,200,{'requests':state['requests']})
 if action=='submit_move_out':
  state['requests'].append({'id':'mock-request','lease_id':lease_id,'proposed_move_out_date':body['proposed_date'],'status':'pending','reason':body['reason'],'decision_reason':None,'submitted_at':'2026-12-22','reviewed_at':None})
  return respond(route,200,{'request':{'request_id':'mock-request'}})
 if action=='payment_summary':
  if not state['payment_enabled']:return respond(route,200,{'enabled':False,'mode':None,'properties':[]})
  status=state['payment_status']
  attempt=None if status is None else {'attempt_id':attempt_id,'property_id':property_id,'mode':'live','status':status,'amount':2000,'created_at':'2026-12-22','settled_at':'2026-12-22' if status=='confirmed' else None,'receipt':'FIXTURE123' if status=='confirmed' else None,'allocations':[{'invoice_id':inv_id,'invoice_number':'FIX-001','amount':1000},{'invoice_id':'00000000-0000-4000-8000-000000000101','invoice_number':'FIX-002','amount':1000}] if status=='confirmed' else []}
  return respond(route,200,{'enabled':True,'mode':'live','properties':[{'property_id':property_id,'property_name':'Fixture Property','outstanding_amount':13000 if status=='confirmed' else 15000,'route_ready':True,'latest_attempt':attempt}]})
 if action=='payment_start':
  assert body['property_id']==property_id and body['phone']=='0700000000' and body['password']=='7529' and body['amount']==2000
  assert 'invoice_id' not in body and 'mode' not in body and 'channel_id' not in body
  assert state['payment_status'] is None
  state['payment_status']='pending'
  return respond(route,200,{'attempt':{'attempt_id':attempt_id,'property_id':property_id,'mode':'live','status':'pending','amount':2000,'created_at':'2026-12-22','settled_at':None,'receipt':None,'allocations':[]}})
 if action=='invoices':return respond(route,200,{'invoices':[invoice]})
 if action=='invoice_detail':return respond(route,200,{'detail':{'invoice':invoice,'charges':[{'id':'charge','charge_type':'rent','description':'Issued rent','amount':15000,'quantity':1,'unit_rate':15000,'details':[]}],'balance_sources':[],'payments':[]}})
 return respond(route,400,{'error':'Unsupported mock action'})
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/tmp/chromium',headless=True,args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':390,'height':844})
 page.route('https://fixture.supabase.example/**',mock)
 page.on('pageerror',lambda e: state['errors'].append(str(e)))
 page.on('dialog',lambda d:d.accept())
 page.goto(BASE+'/tenant/login')
 expect(page.get_by_role('heading',name='Enter organisation code')).to_be_visible()
 page.get_by_label('Organization code').fill('fixture-org')
 page.get_by_role('button',name='Continue to tenant portal').click()
 expect(page.get_by_role('heading',name='Welcome home')).to_be_visible()
 page.get_by_label('Username').fill('james')
 page.get_by_label('Password or PIN',exact=True).fill('temporary-fixture')
 page.get_by_role('button',name='Sign in',exact=True).click()
 expect(page.get_by_role('heading',name='Choose your password or PIN.')).to_be_visible()
 assert 'portal' not in state['calls']
 page.get_by_label('Temporary password',exact=True).fill('temporary-fixture')
 page.get_by_label('New password or PIN',exact=True).fill('7529')
 page.get_by_label('Confirm new password or PIN',exact=True).fill('7529')
 page.get_by_role('button',name='Save',exact=True).click()
 expect(page.get_by_role('heading',name='Current lease')).to_be_visible()
 assert page.url.endswith('/tenant')
 page.get_by_role('link',name='View lease details').click()
 expect(page.get_by_role('button',name='Accept lease')).to_be_visible()
 page.get_by_role('button',name='Accept lease').click()
 expect(page.get_by_role('button',name='Request Move-Out')).to_be_visible()
 page.get_by_role('button',name='Request Move-Out').click()
 page.get_by_label('Proposed move-out date').fill('2097-01-01')
 page.get_by_label('Reason (optional)').fill('Fixture move-out')
 page.get_by_role('button',name='Submit request for review').click()
 expect(page.get_by_text('Awaiting review',exact=True)).to_be_visible()
 page.get_by_role('navigation',name='Tenant navigation').get_by_role('link',name='Invoices').click()
 expect(page.get_by_text('FIX-001')).to_be_visible()
 page.get_by_role('link',name='Pay with M-Pesa').click()
 expect(page.get_by_text('M-Pesa payments are not available')).to_be_visible()
 expect(page.get_by_role('button',name='Send M-Pesa prompt')).to_have_count(0)
 state['payment_enabled']=True
 page.get_by_role('button',name='Refresh payment status').click()
 expect(page.get_by_text('KSh 15,000.00',exact=True)).to_be_visible()
 page.get_by_label('Amount (KSh)').fill('2000')
 page.get_by_label('Dwellio password or PIN').fill('7529')
 page.get_by_role('button',name='Send M-Pesa prompt').click()
 expect(page.get_by_text('Awaiting confirmation',exact=True)).to_be_visible()
 expect(page.get_by_role('button',name='Send M-Pesa prompt')).to_have_count(0)
 page.reload()
 expect(page.get_by_text('Awaiting confirmation',exact=True)).to_be_visible()
 state['payment_status']='confirmed'
 page.get_by_role('button',name='Refresh payment status').click()
 expect(page.get_by_text('Payment confirmed',exact=True)).to_be_visible()
 expect(page.get_by_text('KSh 13,000.00',exact=True)).to_be_visible()
 expect(page.get_by_text('FIXTURE123',exact=True)).to_be_visible()
 expect(page.get_by_text('FIX-001',exact=True)).to_be_visible()
 expect(page.get_by_text('FIX-002',exact=True)).to_be_visible()
 assert state['calls'].count('payment_start')==1
 # Optional: capture screenshot for local visual review.
 page.get_by_role('link',name='Invoices & payments',exact=False).click()
 expect(page.get_by_text('FIX-001')).to_be_visible()
 page.get_by_text('FIX-001').click()
 expect(page.get_by_role('heading',name='Invoice Details')).to_be_visible()
 expect(page.get_by_text('Issued rent')).to_be_visible()
 page.reload()
 expect(page.get_by_role('heading',name='Invoice Details')).to_be_visible()
 page.get_by_role('navigation',name='Tenant navigation').get_by_role('link',name='Profile').click()
 expect(page.get_by_text('fixture-org',exact=True)).to_be_visible()
 page.get_by_text('Registered information',exact=True).click()
 expect(page.get_by_text('Not provided',exact=True)).to_be_visible()
 expect(page.get_by_role('button',name='Change password or PIN')).to_be_visible()
 page.get_by_role('button',name='Sign out',exact=True).click()
 expect(page.get_by_role('heading',name='Enter organisation code')).to_be_visible()
 assert page.evaluate("sessionStorage.getItem('dwellio.tenant.session.v2')") is None
 assert not state['errors'],state['errors']
 print('PASS mobile browser: disabled checkout, property balance, step-up, one prompt, pending reload, verified split receipt, invoice detail and logout')
 print('Managed API actions:',','.join(state['calls']))
 browser.close()

