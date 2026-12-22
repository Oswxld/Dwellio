// Real crypto + isolated PostgreSQL + Edge handler, with a mocked verified landlord identity.
// No network requests and no live Supabase or tenant records.
import {PGlite} from "npm:@electric-sql/pglite@0.3.14";
import {createTenantHandler,RequestError} from "../../functions/dwellio-tenant-auth/handler.ts";
import {tokenDigest} from "../../functions/dwellio-tenant-auth/crypto.ts";
const id=(n:number)=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const owner=id(1),tenant=id(20),org=id(10);
const equal=(actual:unknown,expected:unknown)=>{if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error("Unexpected result");};
const check=(value:unknown)=>{if(!value)throw Error("Assertion failed");};

Deno.test("managed credentials: real provisioning → login → password change → portal → logout/reset",async()=>{
 const db=new PGlite();
 try{
  for(const file of ["./baseline.sql","../phase02.sql","../phase03.sql"]){
   if(file==="../phase03.sql")await db.exec("alter table auth.users add column email_confirmed_at timestamptz default now()");
   await db.exec(await Deno.readTextFile(new URL(file,import.meta.url)));
  }
  await db.query("insert into auth.users(id,email) values($1,'owner@example.test')",[owner]);
  await db.query("insert into public.profiles(id,full_name) values($1,'Fixture Owner')",[owner]);
  await db.query("insert into public.organizations(id,name,slug,created_by) values($1,'Fixture Plaza','fixture-plaza',$2)",[org,owner]);
  await db.query("insert into public.organization_members(organization_id,user_id) values($1,$2)",[org,owner]);
  await db.query("insert into public.tenants(id,organization_id,full_name,phone,identification_type,identification_number) values($1,$2,'Fixture Tenant','0700000000','national_id','FIX20')",[tenant,org]);
  async function rpc(name:string,payload:Record<string,unknown>){
   const args=Object.entries(payload);
   try{
    await db.exec("set role service_role");
    const result=await db.query<{value:unknown}>("select public.dwellio_v2_"+name+"("+args.map(([k],i)=>k+" => $"+(i+1)).join(",")+") as value",args.map(x=>x[1]));
    return result.rows[0]?.value;
   }catch(e){
    const code=(e as {code?:string}).code;
    const status=code&&/^PT[0-9]{3}$/.test(code)?Number(code.slice(2)):503;
    throw new RequestError(status,"Fixture request rejected");
   }finally{await db.exec("reset role");}
  }
  const handler=createTenantHandler({rpc,getLandlordId:async jwt=>{if(jwt!=="verified.fixture.owner")throw new RequestError(401,"Not authorized");return owner;},allowedOrigins:new Set(["https://fixture.test"])});
  async function call(body:Record<string,unknown>,token?:string){
   const response=await handler(new Request("https://fixture.test/edge",{
    method:"POST",headers:{"Content-Type":"application/json",Origin:"https://fixture.test",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body)
   }));
   return {status:response.status,data:await response.json()};
  }
  const provision=await call({action:"admin_provision",tenant_id:tenant,username:"james"},"verified.fixture.owner");
  equal(provision.status,200);
  const temporary=provision.data.temporary_password;
  check(typeof temporary==="string");
  const stored=await db.query<{password_hash:string}>("select password_hash from dwellio_private.tenant_credentials where tenant_id=$1",[tenant]);
  check(stored.rows[0].password_hash.startsWith("$argon2id$"));
  check(!stored.rows[0].password_hash.includes(temporary));
  const login=await call({action:"login",organization_code:"fixture-plaza",username:"james",password:temporary});
  equal(login.status,200);equal(login.data.session.must_change_password,true);
  equal((await call({action:"portal"},login.data.token)).status,403);
  const rawDigest=await tokenDigest(login.data.token);
  const digests=await db.query<{digest:string}>("select encode(token_hash,'hex') as digest from dwellio_private.tenant_sessions");
  equal(digests.rows[0].digest,rawDigest);
  const password="Fixture new password is safe 47!";
  const changed=await call({action:"change_password",current_password:temporary,new_password:password},login.data.token);
  equal(changed.status,200);equal(changed.data.session.must_change_password,false);
  equal((await call({action:"session"},login.data.token)).status,401);
  const portal=await call({action:"portal",tenant_id:id(999)},changed.data.token);
  equal(portal.status,200);equal(portal.data.portal.tenant.id,tenant);
  equal((await call({action:"invoices"},changed.data.token)).data.invoices,[]);
  equal((await call({action:"logout"},changed.data.token)).status,200);
  equal((await call({action:"portal"},changed.data.token)).status,401);
  const next=await call({action:"login",organization_code:"fixture-plaza",username:"james",password});
  equal(next.status,200);
  const reset=await call({action:"admin_reset",tenant_id:tenant},"verified.fixture.owner");
  equal(reset.status,200);
  equal((await call({action:"session"},next.data.token)).status,401);
  equal((await call({action:"login",organization_code:"fixture-plaza",username:"james",password})).status,401);
  const rows=await db.query<{n:number}>("select count(*)::int as n from public.profiles");equal(rows.rows[0].n,1);
 }finally{await db.close();}
});
