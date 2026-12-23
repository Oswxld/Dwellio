import { ChannelClient, identifier, object, type Target, type Channel } from "../_shared/palpluss_channels.ts";
import { UsageHistoryClient,walletCursor } from "../_shared/palpluss_usage.ts";
import {dispatchClaimedSubscription} from "../_shared/palpluss_subscription_dispatch.ts";
import {normalizeKenyanPhone, type PalPlussClient, type StkTransaction } from "../_shared/palpluss.ts";
type Json=Record<string,unknown>;
export class HttpError extends Error {constructor(public status:number,message:string){super(message)}}
type Dependencies={
 rpc:(name:string,body:Json)=>Promise<unknown>;
 authenticate:(jwt:string)=>Promise<string>;
 origins:ReadonlySet<string>;
 provider?:Pick<ChannelClient,"create"|"get">;
 usage?:Pick<UsageHistoryClient,"page">;
 billingEnabled?:boolean;
 subscriptionInvoiceEnabled?:boolean;
 subscriptionLookup?:(id:string)=>Promise<StkTransaction>;
 subscriptionTransport?:Pick<PalPlussClient,"mode"|"initiateSubscription">;
 rentReversalsEnabled?:boolean;
 exceptionEnabled?:boolean;
 recovery?:{getTransaction:(id:string)=>Promise<StkTransaction>};
};
const requiredId=(value:unknown)=>{try{return identifier(value)}catch{throw new HttpError(400,"Invalid identifier")}};
const field=(x:unknown,max:number)=>{if(typeof x!=="string"||x.trim().length<1||x.trim().length>max)throw new HttpError(400,"Invalid details");return x.trim()};
async function body(req:Request):Promise<Json>{
 if(!req.headers.get("content-type")?.startsWith("application/json"))throw new HttpError(415,"Expected JSON");
 const reader=req.body?.getReader();if(!reader)throw new HttpError(400,"Missing request");
 const decoder=new TextDecoder();let size=0,text="";
 try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>8192){await reader.cancel();throw new HttpError(413,"Request too large")}text+=decoder.decode(next.value,{stream:true})}
  text+=decoder.decode();return object(JSON.parse(text));
 }catch(e){if(e instanceof HttpError)throw e;throw new HttpError(400,"Invalid JSON")}finally{reader.releaseLock()}
}
export function createPaymentSettingsHandler(deps:Dependencies){
 return async(req:Request):Promise<Response>=>{
  const origin=req.headers.get("origin");const headers=new Headers({"Content-Type":"application/json","Cache-Control":"no-store",Vary:"Origin"});
  const reply=(status:number,value:unknown)=>new Response(JSON.stringify(value),{status,headers});
  if(origin&&!deps.origins.has(origin))return reply(403,{error:"Origin not allowed"});
  if(origin){headers.set("Access-Control-Allow-Origin",origin);headers.set("Access-Control-Allow-Headers","authorization,apikey,content-type,x-client-info");headers.set("Access-Control-Allow-Methods","POST,OPTIONS")}
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
  try{
   const auth=req.headers.get("authorization");
   if(!auth||auth.length>4096||!/^Bearer [^\s,]+$/i.test(auth))throw new HttpError(401,"Landlord or operator login required");
   const actor=requiredId(await deps.authenticate(auth.slice(7)));
   const b=await body(req);
   const call=(name:string,args:Json={})=>deps.rpc(name,{p_actor_id:actor,...args});
   if(b.action==="access")return reply(200,{operator:await call("payment_ops_access")===true,registration_enabled:!!deps.provider,usage_import_enabled:!!deps.usage,usage_billing_enabled:!!deps.billingEnabled,rent_reversals_enabled:!!deps.rentReversalsEnabled,recovery_enabled:!!deps.recovery,exception_enabled:!!deps.recovery&&!!deps.exceptionEnabled});
   if(b.action==="list")return reply(200,{properties:await call("landlord_payment_routes",{p_org:requiredId(b.organization_id)})});
   if(b.action==="submit"){
    const type=b.type;if(type!=="PAYBILL"&&type!=="TILL_NUMBER")throw new HttpError(400,"Select Paybill or Till");
    const shortcode=field(b.shortcode,10);if(!/^[0-9]{5,10}$/.test(shortcode))throw new HttpError(400,"Enter a valid shortcode");
    return reply(200,{route:await call("submit_payment_destination",{p_property_id:requiredId(b.property_id),p_type:type,p_shortcode:shortcode,
      p_account:type==="PAYBILL"?field(b.account_number,64):null,p_merchant_name:field(b.merchant_name,120)})});
   }
   if(b.action==="assign")return reply(200,{route:await call("assign_payment_destination",{p_property_id:requiredId(b.property_id),p_source_id:requiredId(b.source_id)})});
   if(b.action==="landlord_tenant_statement"){
    const month=b.month??null,limit=b.limit??25,offset=b.offset??0;
    if(Object.keys(b).some(k=>!["action","organization_id","tenant_id","month","limit","offset"].includes(k))
     ||(month!==null&&(typeof month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month)))
     ||typeof limit!=="number"||!Number.isInteger(limit)||limit<1||limit>50
     ||typeof offset!=="number"||!Number.isInteger(offset)||offset<0||offset>100000)throw new HttpError(400,"Invalid statement period or page");
    return reply(200,{statement:await call("landlord_tenant_statement",{p_org:requiredId(b.organization_id),p_tenant_id:requiredId(b.tenant_id),p_month:month,p_limit:limit,p_offset:offset})});
   }
   if(b.action==="financial_dashboard"){
    if(Object.keys(b).some(k=>!["action","organization_id","month"].includes(k))||typeof b.month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(b.month))throw new HttpError(400,"Select a valid billing month");
    return reply(200,{financials:await call("financial_dashboard",{p_org:requiredId(b.organization_id),p_month:b.month})});
   }
   if(b.action==="usage_preview"){
    if(typeof b.month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(b.month))throw new HttpError(400,"Select a billing month");
    return reply(200,{preview:await call("usage_preview",{p_org:requiredId(b.organization_id),p_month:b.month})});
   }
   if(b.action==="subscription_checkout_view"||b.action==="subscription_pay"||b.action==="subscription_recheck"){
    const enabled=deps.subscriptionInvoiceEnabled===true&&deps.subscriptionTransport?.mode==="live";
    const org=requiredId(b.organization_id);
    if(b.action==="subscription_recheck"){
     if(!deps.subscriptionLookup)throw new HttpError(503,"Payment verification unavailable.");
     if(Object.keys(b).some(k=>!["action","organization_id","attempt_id"].includes(k)))throw new HttpError(400,"Invalid payment check.");
     const work=await call("subscription_recheck_work",{p_org:org,p_attempt:requiredId(b.attempt_id)});
     if(work!==null){
      const w=object(work),id=identifier(w.transaction_id);
      if(typeof w.event_id!=="string"||!/^[A-Za-z0-9._:-]{1,160}$/.test(w.event_id))throw Error("Invalid inbox reference");
      try{
       const tx=await deps.subscriptionLookup(id);
       if(tx.mode!=="live"||tx.id!==id)throw Error("Invalid transaction");
       await deps.rpc("subscription_settle_event",{p_event_id:w.event_id,p_query:tx});
      }catch{throw new HttpError(503,"Verification is delayed. Refresh to check the status before paying again.")}
     }
    }else if(b.action==="subscription_pay"){
     if(!enabled||!deps.subscriptionTransport)throw new HttpError(503,"M-Pesa checkout is unavailable.");
     if(Object.keys(b).some(k=>!["action","organization_id","invoice_id","phone","request_key","expected_due","confirmed"].includes(k))
      ||b.confirmed!==true||typeof b.phone!=="string"||typeof b.expected_due!=="number"
      ||!Number.isInteger(b.expected_due)||b.expected_due<1||b.expected_due>150000)
      throw new HttpError(400,"Confirm the invoice balance and M-Pesa number.");
     let phone:string;
     try{phone=normalizeKenyanPhone(b.phone)}catch{throw new HttpError(400,"Enter a valid Kenyan M-Pesa number.")}
     const invoice=requiredId(b.invoice_id);
     const reserved=object(await call("subscription_start_checkout",{p_org:org,p_invoice:invoice,p_phone:phone,
      p_request_key:requiredId(b.request_key),p_expected_due:b.expected_due}));
     const attempt=object(reserved.attempt);
     if(attempt.invoice_id!==invoice||attempt.amount!==b.expected_due)throw Error("Invalid checkout reservation");
     if(reserved.claim!==null){
      const claim=object(reserved.claim);
      if(claim.organization_id!==org||claim.invoice_id!==invoice||claim.requested_by!==actor||claim.phone_number!==phone
       ||claim.amount!==b.expected_due||claim.currency!=="KES")throw Error("Checkout claim mismatch");
      try{await dispatchClaimedSubscription(deps.rpc,deps.subscriptionTransport,requiredId(attempt.attempt_id),claim)}
      catch{throw new HttpError(503,"Payment status is uncertain. Refresh before trying again.")}
     }
    }else if(Object.keys(b).some(k=>!["action","organization_id"].includes(k)))throw new HttpError(400,"Invalid subscription request");
    const catalog=object(await call("subscription_checkout_view",{p_org:org}));
    if(catalog.organization_id!==org)throw Error("Subscription account mismatch");
    const checkout=catalog.checkout==null?null:object(catalog.checkout);
    return reply(200,{catalog:{...catalog,invoice_enabled:deps.subscriptionInvoiceEnabled===true&&catalog.invoice_enabled===true,
     can_issue_initial_invoice:deps.subscriptionInvoiceEnabled===true&&catalog.can_issue_initial_invoice===true,
     can_renew:deps.subscriptionInvoiceEnabled===true&&catalog.can_renew===true,
     can_recheck:!!deps.subscriptionLookup&&catalog.can_recheck===true,
     checkout:checkout&&!enabled&&(checkout.state==="ready"||checkout.state==="retry")?{...checkout,state:"disabled"}:checkout}});
   }
   if(b.action==="subscription_catalog"){
    if(Object.keys(b).some(k=>!["action","organization_id"].includes(k)))throw new HttpError(400,"Invalid subscription catalogue request");
    const catalog=object(await call("subscription_catalog",{p_org:requiredId(b.organization_id)}));
    return reply(200,{catalog:{...catalog,invoice_enabled:deps.subscriptionInvoiceEnabled===true&&catalog.invoice_enabled===true,
      can_issue_initial_invoice:deps.subscriptionInvoiceEnabled===true&&catalog.can_issue_initial_invoice===true}});
   }
   if(b.action==="subscription_issue_initial"||b.action==="subscription_renew"){
    const renew=b.action==="subscription_renew";
    if(!deps.subscriptionInvoiceEnabled)throw new HttpError(503,"Subscription invoicing is disabled");
    if(Object.keys(b).some(k=>!["action","organization_id","plan_version_id","expected_start","expected_tenants","confirmed",...(renew?["previous_invoice_id"]:[])].includes(k))
     ||(b.expected_tenants!==undefined&&(typeof b.expected_tenants!=="number"||!Number.isSafeInteger(b.expected_tenants)||b.expected_tenants<1||b.expected_tenants>7500))
     ||b.confirmed!==true||typeof b.expected_start!=="string"||!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(b.expected_start)
     ||!Number.isFinite(Date.parse(b.expected_start))||new Date(b.expected_start).toISOString().slice(0,10)!==b.expected_start)
      throw new HttpError(400,"Confirm the selected subscription plan and billing dates");
    return reply(200,{invoice:await call(b.action,{...(renew?{p_previous:requiredId(b.previous_invoice_id)}:{}),p_org:requiredId(b.organization_id),p_plan:requiredId(b.plan_version_id),p_expected_start:b.expected_start,...(b.expected_tenants!==undefined?{p_expected_tenants:b.expected_tenants}:{})})});
   }
   if(b.action==="subscription_account"){
    if(Object.keys(b).some(k=>!["action","organization_id"].includes(k)))throw new HttpError(400,"Invalid subscription request");
    return reply(200,{account:await call("subscription_account",{p_org:requiredId(b.organization_id)})});
   }
   if(b.action==="usage_account_page"){
    const statements=b.statement_offset??0,receipts=b.receipt_offset??0;
    if(Object.keys(b).some(k=>!["action","organization_id","statement_offset","receipt_offset"].includes(k))
     ||typeof statements!=="number"||!Number.isInteger(statements)||statements<0||statements>1000000
     ||typeof receipts!=="number"||!Number.isInteger(receipts)||receipts<0||receipts>1000000)throw new HttpError(400,"Invalid usage page");
    return reply(200,{account:await call("usage_account_page",{p_org:requiredId(b.organization_id),p_statement_offset:statements,p_receipt_offset:receipts})});
   }
   if(b.action==="usage_account")return reply(200,{account:await call("usage_account",{p_org:requiredId(b.organization_id)})});
   if(b.action==="usage_statement_detail"){
    const offset=b.offset??0;
    if(typeof offset!=="number"||!Number.isInteger(offset)||offset<0||offset>1000000)throw new HttpError(400,"Invalid line offset");
    return reply(200,{statement:await call("usage_statement_detail",{p_org:requiredId(b.organization_id),p_statement_id:requiredId(b.statement_id),p_offset:offset})});
   }
   // A receiving landlord's owner/admin verifies the reversal independently.
   // No operator-role bypass and no provider payout function.
   if(b.action==="rent_reversal_lookup"){
    const reference=field(b.reference,32).toUpperCase();
    if(!/^[A-Z0-9]{6,32}$/.test(reference))throw new HttpError(400,"Enter a valid original M-Pesa receipt");
    return reply(200,{payment:await call("rent_reversal_lookup",{p_org:requiredId(b.organization_id),p_reference:reference})});
   }
   if(b.action==="rent_reversal_record"){
    if(!deps.rentReversalsEnabled)throw new HttpError(503,"Rent reversal recording is disabled");
    if(b.verified_full_reversal!==true)throw new HttpError(400,"Confirm the full reversal in your receiving account");
    if(Object.keys(b).some(k=>!["action","organization_id","payment_id","reversal_reference","reversed_at","verification_reference","verified_full_reversal"].includes(k)))throw new HttpError(400,"Invalid reversal details");
    const ref=field(b.reversal_reference,80).toUpperCase();
    if(!/^[A-Z0-9][A-Z0-9._/-]{3,79}$/.test(ref))throw new HttpError(400,"Invalid reversal reference");
    if(typeof b.reversed_at!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(b.reversed_at)||!Number.isFinite(Date.parse(b.reversed_at)))throw new HttpError(400,"Invalid reversal date");
    return reply(200,{reversal:await call("record_rent_reversal",{p_org:requiredId(b.organization_id),p_payment_id:requiredId(b.payment_id),
     p_reversal_reference:ref,p_reversed_at:b.reversed_at,p_verification_reference:field(b.verification_reference,200)})});
   }
   if(b.action==="exception_owner_queue")return reply(200,{attempts:await call("exception_owner_queue",{p_org:requiredId(b.organization_id)})});
   if(b.action==="exception_confirm"){
    if(!deps.exceptionEnabled||!deps.recovery)throw new HttpError(503,"Exceptional recovery is disabled");
    if(b.verified_receiving_account!==true||Object.keys(b).some(k=>!["action","organization_id","check_id","receipt","verification_reference","verified_receiving_account"].includes(k)))throw new HttpError(400,"Confirm actual receipt in your receiving account");
    const org=requiredId(b.organization_id),check=requiredId(b.check_id),receipt=field(b.receipt,32).toUpperCase(),evidence=field(b.verification_reference,200);
    if(!/^[A-Z0-9]{6,32}$/.test(receipt)||receipt.startsWith("TEST")||evidence.length<4)throw new HttpError(400,"Invalid receiving account evidence");
    const work=object(await call("exception_owner_work",{p_org:org,p_check_id:check}));
    if(work.check_id!==check)throw Error("Mismatched exception work");
    if(work.already_recorded===true){
     if(work.receipt!==receipt)throw new HttpError(409,"Existing confirmation conflicts");
     return reply(200,{payment:{payment_id:requiredId(work.payment_id),already_recorded:true}});
    }
    const id=requiredId(work.transaction_id),query=await deps.recovery.getTransaction(id);
    if(query.id!==id||query.mode!=="live")throw Error("Mismatched provider result");
    return reply(200,{payment:await call("exception_confirm",{p_org:org,p_check_id:check,p_receipt:receipt,p_verification:evidence,p_query:query})});
   }
   if(await call("payment_ops_access")!==true)throw new HttpError(403,"Operations access required");
   if(b.action==="exception_begin"){
    if(!deps.exceptionEnabled||!deps.recovery)throw new HttpError(503,"Exceptional recovery is disabled");
    if(Object.keys(b).some(k=>!["action","attempt_id","candidate_id"].includes(k)))throw new HttpError(400,"Only attempt and candidate identifiers are accepted");
    const work=object(await call("exception_begin",{p_attempt_id:requiredId(b.attempt_id),p_candidate_id:b.candidate_id==null||b.candidate_id===""?null:requiredId(b.candidate_id)}));
    const check=requiredId(work.check_id),id=requiredId(work.transaction_id);
    let query:StkTransaction|null=null;
    try{const tx=await deps.recovery.getTransaction(id);if(tx.id===id&&tx.mode==="live")query=tx}catch{}
    return reply(200,{result:await call("exception_verify",{p_check_id:check,p_query:query})});
   }
   if(b.action==="recovery_queue")return reply(200,{attempts:await call("recovery_queue")});
   if(b.action==="recovery_check"){
    if(!deps.recovery)throw new HttpError(503,"Live recovery is disabled");
    if(Object.keys(b).some(k=>!["action","attempt_id"].includes(k)))throw new HttpError(400,"Only the attempt identifier is accepted");
    const attempt=requiredId(b.attempt_id),work=object(await call("recovery_claim",{p_attempt_id:attempt}));
    if(work.attempt_id!==attempt)throw Error("Mismatched recovery claim");
    if(work.outcome!=="checking")return reply(200,{result:{outcome:work.outcome}});
    const check=requiredId(work.check_id),txn=requiredId(work.transaction_id);
    let query:StkTransaction|null=null;
    try{const tx=await deps.recovery.getTransaction(txn);if(tx.id===txn&&tx.mode==="live")query=tx}catch{/* provider unavailable; never resend */}
    return reply(200,{result:await call("recovery_finish",{p_check_id:check,p_query:query})});
   }
   if(b.action==="usage_ops_overview")return reply(200,{overview:await call("usage_ops_overview",{p_search:b.search===undefined||b.search===""?"":field(b.search,120)})});
   if(b.action==="usage_scan_begin"){
    if(!deps.usage)throw new HttpError(503,"Live wallet import is disabled");
    return reply(200,{scan:await call("usage_scan_begin")});
   }
   if(b.action==="usage_scan_next"){
    if(!deps.usage)throw new HttpError(503,"Live wallet import is disabled");
    if(Object.keys(b).some(k=>!["action","scan_id"].includes(k)))throw new HttpError(400,"Only the scan identifier is accepted");
    const scan=requiredId(b.scan_id),work=object(await call("usage_scan_work",{p_scan_id:scan}));
    if(typeof work.page_count!=="number"||!Number.isInteger(work.page_count)||work.page_count<0)throw Error("Invalid scan state");
    const cursor=walletCursor(work.cursor),page=await deps.usage.page(cursor);
    return reply(200,{scan:await call("usage_scan_record",{p_scan_id:scan,p_page_count:work.page_count,p_cursor:cursor,p_next_cursor:page.nextCursor,p_entries:page.entries})});
   }
   if(b.action==="usage_issue"){
    if(!deps.billingEnabled)throw new HttpError(503,"Usage statement issuance is disabled");
    if(b.reconciled!==true)throw new HttpError(400,"Confirm independent wallet reconciliation");
    if(typeof b.month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(b.month))throw new HttpError(400,"Select a billing month");
    return reply(200,{statement:await call("issue_usage_statement",{p_org:requiredId(b.organization_id),p_month:b.month,p_scan_id:requiredId(b.scan_id),p_verification:field(b.verification_reference,200)})});
   }
   if(b.action==="usage_receipt"){
    if(!deps.billingEnabled)throw new HttpError(503,"Usage receipt recording is disabled");
    if(b.verified_meridian_receipt!==true)throw new HttpError(400,"Confirm funds actually received by Meridian");
    if(typeof b.amount!=="number"||!Number.isFinite(b.amount)||b.amount<=0||b.amount>=1e12||!/^\d+(\.\d{1,2})?$/.test(String(b.amount)))throw new HttpError(400,"Invalid amount");
    if(typeof b.received_at!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(b.received_at)||!Number.isFinite(Date.parse(b.received_at)))throw new HttpError(400,"Invalid receipt date");
    return reply(200,{receipt:await call("record_usage_receipt",{p_org:requiredId(b.organization_id),p_reference:field(b.reference,80),p_amount:b.amount,p_received_at:b.received_at,p_verification:field(b.verification_reference,200)})});
   }
   if(b.action==="usage_review")return reply(200,{review:await call("usage_review")});
   if(b.action==="usage_import"){
    if(!deps.usage)throw new HttpError(503,"Live wallet import is disabled");
    let cursor:string|null;try{cursor=walletCursor(b.cursor)}catch{throw new HttpError(400,"Invalid page cursor")}
    // The browser supplies pagination only. Amounts, transaction IDs, and
    // wallet entry IDs must come directly from the authenticated provider GET.
    if(Object.keys(b).some(k=>!["action","cursor"].includes(k)))throw new HttpError(400,"Only a page cursor is accepted");
    const page=await deps.usage.page(cursor);
    const result=await call("import_usage_page",{p_entries:page.entries});
    return reply(200,{result,next_cursor:page.nextCursor});
   }
   if(b.action==="queue")return reply(200,{routes:await call("payment_ops_queue")});
   const routeId=requiredId(b.route_id);
   if(b.action==="reject")return reply(200,{route:await call("reject_payment_destination",{p_route_id:routeId})});
   if(!["approve","reconcile"].includes(String(b.action)))throw new HttpError(400,"Unsupported action");
   // Disabled unless explicitly configured for live registration. Does not
   // affect landlord submission or grant permission to send STK prompts.
   if(!deps.provider)throw new HttpError(503,"PalPluss channel registration is disabled");
   const provider=deps.provider;
   const persist=async(channel:Channel)=>call("channel_registration_outcome",{p_route_id:routeId,p_state:"registered",
    p_channel_id:channel.id,p_provider_id:channel.tenantId,p_type:channel.type,p_shortcode:channel.shortcode,p_account:channel.accountNumber});
   let target:Target,channel:Channel;
   if(b.action==="approve"){
    if(b.ownership_verified!==true)throw new HttpError(400,"Confirm independent ownership verification");
    const claimed=object(await call("begin_channel_registration",{p_route_id:routeId,p_evidence:field(b.verification_reference,200)}));
    target=claimed as Target;
    try{
     if(claimed.reuse_channel_id)channel=await provider.get(requiredId(claimed.reuse_channel_id),target,requiredId(claimed.reuse_account_id),false);
     else{
      const created=await provider.create(target);
      if("approvalId" in created){
       await call("channel_registration_outcome",{p_route_id:routeId,p_state:"provider_pending",p_approval_id:created.approvalId});
       return reply(200,{status:"provider_pending"});
      }
      channel=await provider.get(created.channelId,target);
     }
    }catch{
     await call("channel_registration_outcome",{p_route_id:routeId,p_state:"needs_review"});
     return reply(200,{status:"needs_review"});
    }
   }else{
    const snapshot=object(await call("channel_review_snapshot",{p_route_id:routeId}));
    target=snapshot as Target;
    const stored=snapshot.provider_channel_id;
    const id=stored?requiredId(stored):requiredId(b.channel_id);
    // Recovery must match exact deterministic name, unless channel was
    // previously independently verified and persisted (including reuse).
    channel=await provider.get(id,target,stored?requiredId(snapshot.provider_account_id):undefined,!stored);
   }
   // Persist first; if activation is blocked by an unresolved STK, operations
   // can safely re-verify the same registered channel later without a POST.
   await persist(channel);
   try{await call("activate_registered_channel",{p_route_id:routeId});return reply(200,{status:"approved"})}
   catch(e){if(e instanceof HttpError&&e.status===409)return reply(200,{status:"registered"});throw e}
  }catch(e){if(e instanceof HttpError)return reply(e.status,{error:e.message});
   console.error("Dwellio payment settings request requires review");return reply(503,{error:"Unable to verify request. Refresh the current status before retrying."})}
 };
}

