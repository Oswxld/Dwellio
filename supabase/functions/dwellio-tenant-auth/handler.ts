import { hashPassword, isLoginPassword, isNewPassword, issueToken, makeTemporaryPassword, tokenDigest, verifyPassword } from "./crypto.ts";

import { normalizeKenyanPhone, type Mode } from "../_shared/palpluss.ts";
type Json = Record<string, unknown>;
export class RequestError extends Error {
  constructor(public status: number, message: string, public retryAfter?: number) { super(message); }
}
export interface TenantDependencies {
  rpc(name: string, payload: Json): Promise<unknown>;
  getLandlordId(jwt: string): Promise<string>;
  allowedOrigins: ReadonlySet<string>;
  // Server configuration selects the payment mode, never JSON/body values.
  checkout?: { mode:Mode; enabled:boolean; dispatch:(attemptId:string)=>Promise<unknown> };
  // Injectable only in tests; production uses the fixed Argon2id implementation.
  passwords?: { hash(password: string): Promise<string>; verify(password: string, stored: string | null): Promise<boolean> };
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const adminActions = new Set(["admin_status","admin_provision","admin_reset","admin_suspend","admin_activate","admin_revoke_sessions"]);
function asRecord(value: unknown): Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RequestError(400,"Invalid request");
  return value as Json;
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new RequestError(400,"Invalid identifier");
  return value.toLowerCase();
}
function name(value: unknown, pattern: RegExp, limit: number): string {
  if (typeof value !== "string" || value.length > limit) throw new RequestError(400,"Invalid login details");
  const normalized=value.trim().toLowerCase();
  if (!pattern.test(normalized)) throw new RequestError(400,"Invalid login details");
  return normalized;
}
function onboardingPhone(value: unknown): string {
  if(typeof value!=="string" || value.length>40) throw new RequestError(400,"Enter a valid Kenyan mobile number");
  try { return "+"+normalizeKenyanPhone(value.replace(/[\s()-]/g,"")); }
  catch { throw new RequestError(400,"Enter a valid Kenyan mobile number"); }
}
function bearer(req: Request): string {
  const auth = req.headers.get("authorization");
  if (!auth || auth.length>4096 || !/^Bearer [^\s,]+$/i.test(auth)) throw new RequestError(401,"Authentication required");
  return auth.slice(7);
}
async function readJson(req: Request): Promise<Json> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
    throw new RequestError(415,"Expected application/json");
  const max=8192;
  if (Number(req.headers.get("content-length") ?? 0)>max) throw new RequestError(413,"Request too large");
  if (!req.body) throw new RequestError(400,"Missing request body");
  const reader=req.body.getReader();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0, result="";
  try {
    while(true) {
      const next=await reader.read();
      if(next.done) break;
      size+=next.value.byteLength;
      if(size>max) { await reader.cancel(); throw new RequestError(413,"Request too large"); }
      result+=decoder.decode(next.value,{stream:true});
    }
    result+=decoder.decode();
    return asRecord(JSON.parse(result));
  } catch(e) {
    if(e instanceof RequestError) throw e;
    throw new RequestError(400,"Invalid JSON");
  } finally { reader.releaseLock(); }
}
function safeSession(value: unknown) {
  const s=asRecord(value);
  if(typeof s.tenant_id!=="string" || typeof s.organization_id!=="string" || typeof s.username!=="string" ||
    typeof s.expires_at!=="string" || typeof s.must_change_password!=="boolean")
    throw new RequestError(503,"Authentication temporarily unavailable");
  return {tenant_id:s.tenant_id,organization_id:s.organization_id,username:s.username,
    must_change_password:s.must_change_password,expires_at:s.expires_at};
}
function admitted(value: unknown): Json {
  const result=asRecord(value);
  if(result.allowed!==true) {
    const retry=typeof result.retry_after_seconds==="number" ? Math.min(900,Math.max(1,result.retry_after_seconds)) : 60;
    throw new RequestError(429,"Too many attempts. Try again later.",retry);
  }
  return result;
}
export function createTenantHandler(deps: TenantDependencies) {
  const passwords=deps.passwords??{hash:hashPassword,verify:verifyPassword};
  return async (req: Request): Promise<Response> => {
    const origin=req.headers.get("origin");
    const allowed=origin===null||deps.allowedOrigins.has(origin);
    const headers=new Headers({"Cache-Control":"no-store","Pragma":"no-cache","Vary":"Origin","X-Content-Type-Options":"nosniff"});
    if(origin&&allowed) {
      headers.set("Access-Control-Allow-Origin",origin);
      headers.set("Access-Control-Allow-Headers","authorization, content-type, apikey, x-client-info");
      headers.set("Access-Control-Allow-Methods","POST, OPTIONS");
      headers.set("Access-Control-Max-Age","600");
    }
    function respond(status:number, data:unknown, retry?:number) {
      const out=new Headers(headers);out.set("Content-Type","application/json; charset=utf-8");
      if(retry) out.set("Retry-After",String(retry));
      return new Response(JSON.stringify(data),{status,headers:out});
    }
    if(!allowed) return respond(403,{error:"Origin not allowed"});
    if(req.method==="OPTIONS") return new Response(null,{status:204,headers});
    if(req.method!=="POST") return respond(405,{error:"Method not allowed"});
    try {
      const body=await readJson(req);
      const action=body.action;
      if(typeof action!=="string") throw new RequestError(400,"Action required");
      if(action==="login") {
        const slug=name(body.organization_code,slugPattern,120);
        const username=name(body.username,usernamePattern,64);
        if(!isLoginPassword(body.password)) throw new RequestError(400,"Invalid login details");
        const attempt=admitted(await deps.rpc("begin_login",{p_organization_slug:slug,p_username:username}));
        const credential=attempt.credential===null?null:asRecord(attempt.credential);
        const hash=typeof credential?.password_hash==="string"?credential.password_hash:null;
        // Unknown accounts and bad passwords receive the same expensive verification and error.
        const valid=await passwords.verify(body.password,hash);
        if(!valid || credential===null || hash===null) throw new RequestError(401,"Invalid organization code, username or password. Contact your manager if access is locked.");
        const token=issueToken();
        const session=safeSession(await deps.rpc("issue_session",{
          p_tenant_id:credential.tenant_id,p_organization_id:credential.organization_id,
          p_credential_version:credential.credential_version,p_token_hash:await tokenDigest(token)
        }));
        return respond(200,{token,session});
      }
      if(action==="admin_check_username") {
        const actor=requiredId(await deps.getLandlordId(bearer(req)));
        const organization=requiredId(body.organization_id);
        const username=name(body.username,usernamePattern,64);
        const result=asRecord(await deps.rpc("admin_username_available",{
          p_actor_id:actor,p_organization_id:organization,p_username:username
        }));
        if(typeof result.available!=="boolean") throw new RequestError(503,"Username availability could not be checked");
        return respond(200,{available:result.available});
      }
      if(action==="admin_onboard") {
        const actor=requiredId(await deps.getLandlordId(bearer(req)));
        const organization=requiredId(body.organization_id);
        const username=name(body.username,usernamePattern,64);
        const tenant=asRecord(body.tenant), contact=asRecord(body.emergency_contact), lease=asRecord(body.lease);
        requiredId(lease.unit_id);
        // Authorize before Argon2id, and repeat membership/availability checks inside the atomic RPC.
        await deps.rpc("admin_onboarding_access",{p_actor_id:actor,p_organization_id:organization});
        const tenantPhone=onboardingPhone(tenant.phone),contactPhone=onboardingPhone(contact.phone);
        if(tenantPhone===contactPhone) throw new RequestError(400,"Emergency contact must use a different phone number");
        const temporary=makeTemporaryPassword();
        const result=asRecord(await deps.rpc("admin_onboard_tenant",{
          p_actor_id:actor,p_organization_id:organization,p_username:username,p_password_hash:await passwords.hash(temporary),
          p_tenant:{full_name:tenant.full_name,email:tenant.email,phone:tenantPhone,identification_type:tenant.identification_type,
            identification_number:tenant.identification_number,date_of_birth:tenant.date_of_birth},
          p_emergency_contact:{full_name:contact.full_name,relationship:contact.relationship,phone:contactPhone},
          p_lease:{unit_id:lease.unit_id,start_date:lease.start_date,end_date:lease.end_date,rent_amount:lease.rent_amount,
            deposit_amount:lease.deposit_amount,due_day:lease.due_day,grace_period_days:lease.grace_period_days,
            billing_frequency:lease.billing_frequency,notes:lease.notes}
        }));
        return respond(200,{tenant_id:result.tenant_id,lease_id:result.lease_id,organization_id:result.organization_id,
          organization_code:result.organization_code,username:result.username,lease_status:result.lease_status,
          unit_status:result.unit_status,temporary_password:temporary});
      }
      if(adminActions.has(action)) {
        // Never use actor_id from JSON. Verify the landlord's Supabase Auth token.
        const actor=requiredId(await deps.getLandlordId(bearer(req)));
        const tenant=requiredId(body.tenant_id);
        const command=action.slice(6);
        const args:Json={p_actor_id:actor,p_tenant_id:tenant,p_action:command};
        let temporary:string|undefined;
        if(command==="provision"||command==="reset") {
          if(command==="provision") args.p_username=name(body.username,usernamePattern,64);
          // Check membership before doing costly hashing; mutation also checks atomically.
          await deps.rpc("admin_credentials",{p_actor_id:actor,p_tenant_id:tenant,p_action:"status"});
          temporary=makeTemporaryPassword();
          args.p_password_hash=await passwords.hash(temporary);
        }
        const result=asRecord(await deps.rpc("admin_credentials",args));
        // Do not relay raw RPC responses; credentials or hashes are never exposed.
        const account={tenant_id:result.tenant_id,organization_id:result.organization_id,managed_auth_enabled:result.managed_auth_enabled,
          username:result.username,is_active:result.is_active,must_change_password:result.must_change_password,login_locked:result.login_locked};
        return respond(200,{account,...(temporary?{temporary_password:temporary}:{})});
      }
      // Managed token format differs from JWTs; a landlord token cannot authorize a tenant route.
      let digest:string;
      try{digest=await tokenDigest(bearer(req));}catch{throw new RequestError(401,"Authentication required");}
      if(action==="session") return respond(200,{session:safeSession(await deps.rpc("session",{p_token_hash:digest}))});
      if(action==="logout") {await deps.rpc("logout",{p_token_hash:digest});return respond(200,{ok:true});}
      if(action==="rotate") {
        const token=issueToken();
        const session=safeSession(await deps.rpc("rotate_session",{p_token_hash:digest,p_new_token_hash:await tokenDigest(token)}));
        return respond(200,{token,session});
      }
      if(action==="change_password") {
        if(!isLoginPassword(body.current_password)||!isNewPassword(body.new_password)||body.current_password===body.new_password)
          throw new RequestError(400,"Choose a different password or PIN of at least 4 characters; avoid common PINs (maximum 512 UTF-8 bytes)");
        const check=admitted(await deps.rpc("begin_password_change",{p_token_hash:digest}));
        const stored=typeof check.password_hash==="string"?check.password_hash:null;
        if(!await passwords.verify(body.current_password,stored)||stored===null) throw new RequestError(401,"Invalid current password");
        const newHash=await passwords.hash(body.new_password);
        const token=issueToken();
        const session=safeSession(await deps.rpc("change_password",{p_token_hash:digest,p_credential_version:check.credential_version,
          p_new_password_hash:newHash,p_new_token_hash:await tokenDigest(token)}));
        return respond(200,{token,session});
      }
      if(action==="respond_lease") {
        if(body.decision!=="accept"&&body.decision!=="decline") throw new RequestError(400,"Invalid lease decision");
        return respond(200,{lease:await deps.rpc("tenant_respond_lease",{
          p_token_hash:digest,p_lease_id:requiredId(body.lease_id),p_decision:body.decision
        })});
      }
      if(action==="move_out_requests") return respond(200,{requests:await deps.rpc("tenant_move_out_requests",{
        p_token_hash:digest,p_lease_id:requiredId(body.lease_id)
      })});
      if(action==="submit_move_out") {
        if(typeof body.proposed_date!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.proposed_date) ||
          (body.reason!==undefined && body.reason!==null && (typeof body.reason!=="string" || body.reason.length>1000)))
          throw new RequestError(400,"Invalid move-out details");
        return respond(200,{request:await deps.rpc("tenant_submit_move_out",{
          p_token_hash:digest,p_lease_id:requiredId(body.lease_id),p_proposed_move_out_date:body.proposed_date,p_reason:body.reason??null
        })});
      }
      if(action==="payment_summary") {
        if(!deps.checkout) return respond(200,{enabled:false,mode:null,properties:[]});
        const data=asRecord(await deps.rpc("palpluss_rent_summary",{p_token_hash:digest,p_mode:deps.checkout.mode}));
        return respond(200,{enabled:deps.checkout.enabled,mode:deps.checkout.mode,properties:data.properties});
      }
      if(action==="payment_status") {
        if(!deps.checkout) throw new RequestError(503,"M-Pesa checkout is not configured");
        return respond(200,{attempt:await deps.rpc("palpluss_rent_status",{
          p_token_hash:digest,p_attempt_id:requiredId(body.attempt_id),p_mode:deps.checkout.mode
        })});
      }
      if(action==="payment_start") {
        const checkout=deps.checkout;
        if(!checkout?.enabled) throw new RequestError(503,"M-Pesa checkout is not available");
        const property=requiredId(body.property_id),requestKey=requiredId(body.request_key);
        if(typeof body.amount!=="number"||!Number.isInteger(body.amount)||body.amount<1||body.amount>150000||
          typeof body.phone!=="string"||body.phone.length>24||!isLoginPassword(body.password))
          throw new RequestError(400,"Enter a whole Kenyan shilling amount, M-Pesa phone and Dwellio password");
        let phone:string;
        try{phone=normalizeKenyanPhone(body.phone)}catch{throw new RequestError(400,"Invalid Kenyan M-Pesa phone number")}
        const proof=admitted(await deps.rpc("begin_palpluss_payment",{p_token_hash:digest}));
        const stored=typeof proof.password_hash==="string"?proof.password_hash:null;
        if(!await passwords.verify(body.password,stored)||stored===null)throw new RequestError(403,"Incorrect Dwellio password or PIN");
        const reservation=asRecord(await deps.rpc("reserve_palpluss_rent",{
          p_token_hash:digest,p_credential_version:requiredId(proof.credential_version),p_property_id:property,
          p_amount:body.amount,p_phone:phone,p_request_key:requestKey,p_mode:checkout.mode
        }));
        if(reservation.allowed===false)admitted(reservation);
        const attemptId=requiredId(reservation.attempt_id);
        // The claim inside dispatch is the ONLY sender. Replays of the same
        // request key read existing status; they cannot produce a second prompt.
        if(reservation.status==="reserved") {
          try{await checkout.dispatch(attemptId)}catch{
            // An ambiguous provider/DB outcome may have generated a prompt.
            // Do not send another. Return its durable status when available.
            console.error("Dwellio PalPluss dispatch: outcome could not be persisted");
          }
        }
        return respond(200,{attempt:await deps.rpc("palpluss_rent_status",{
          p_token_hash:digest,p_attempt_id:attemptId,p_mode:checkout.mode
        })});
      }
      if(action==="portal") return respond(200,{portal:await deps.rpc("tenant_portal",{p_token_hash:digest})});
      if(action==="statement") {
        const month=body.month??null, limit=body.limit??25, offset=body.offset??0;
        if(Object.keys(body).some(k=>!["action","month","limit","offset"].includes(k))
           || (month!==null&&(typeof month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month)))
           || typeof limit!=="number"||!Number.isInteger(limit)||limit<1||limit>50
           || typeof offset!=="number"||!Number.isInteger(offset)||offset<0||offset>100000)
          throw new RequestError(400,"Invalid statement period or page");
        return respond(200,{statement:await deps.rpc("tenant_statement",{p_token_hash:digest,p_month:month,p_limit:limit,p_offset:offset})});
      }
      if(action==="invoices") {
        const limit=body.limit??50, offset=body.offset??0;
        if(typeof limit!=="number"||!Number.isInteger(limit)||limit<1||limit>100||
           typeof offset!=="number"||!Number.isInteger(offset)||offset<0||offset>10000) throw new RequestError(400,"Invalid pagination");
        return respond(200,{invoices:await deps.rpc("tenant_invoices",{p_token_hash:digest,p_limit:limit,p_offset:offset})});
      }
      if(action==="invoice_detail") return respond(200,{detail:await deps.rpc("tenant_invoice_detail",{p_token_hash:digest,p_invoice_id:requiredId(body.invoice_id)})});
      throw new RequestError(400,"Unsupported action");
    } catch(error) {
      if(error instanceof RequestError) return respond(error.status,{error:error.message},error.retryAfter);
      // No passwords, session tokens, SQL results, headers or upstream details in logs or responses.
      console.error("Dwellio tenant auth: unexpected failure");
      return respond(503,{error:"Authentication temporarily unavailable"});
    }
  };
}


