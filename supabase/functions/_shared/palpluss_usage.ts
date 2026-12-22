// Read-only actual service-wallet charges/refunds. No fee estimates or STK calls.
type Json = Record<string, unknown>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
function obj(x:unknown):Json {
  if(!x||typeof x!=="object"||Array.isArray(x))throw Error("Invalid wallet history");
  return x as Json;
}
export function walletCursor(x:unknown):string|null {
  if(x===null||x===undefined)return null;
  if(typeof x!=="string"||!x.length||x.length>2048||/[\u0000-\u001f\u007f]/.test(x))throw Error("Invalid wallet cursor");
  return x;
}
export function parseUsageHistory(raw:unknown){
  const envelope=obj(raw),data=obj(envelope.data);
  if(envelope.success!==true||envelope.livemode===false||data.livemode===false||!Array.isArray(data.items)||data.items.length>100)
    throw Error("Invalid live wallet history");
  const entries:Json[]=[];
  for(const item of data.items){
    const e=obj(item);
    if(e.wallet!=="service"||e.livemode===false)throw Error("Unexpected wallet mode");
    if(!["charge","refund","topup","payout","bonus","other"].includes(String(e.category)))throw Error("Unknown wallet category");
    if(e.category!=="charge"&&e.category!=="refund")continue;
    if(typeof e.id!=="string"||!uuid.test(e.id)||
      (e.transactionId!=null&&(typeof e.transactionId!=="string"||!uuid.test(e.transactionId)))||
      typeof e.entryType!=="string"||!e.entryType.length||e.entryType.length>80||
      e.currency!=="KES"||typeof e.amount!=="number"||!Number.isFinite(e.amount)||
      e.amount<=0||e.amount>=1e12||!/^\d+(\.\d{1,2})?$/.test(String(e.amount))||
      typeof e.createdAt!=="string"||!timestamp.test(e.createdAt)||!Number.isFinite(Date.parse(e.createdAt))||
      (e.category==="charge"?e.direction!=="DEBIT":e.direction!=="CREDIT"))
      throw Error("Invalid fee evidence");
    entries.push({id:e.id.toLowerCase(),wallet:"service",transactionId:typeof e.transactionId==="string"?e.transactionId.toLowerCase():null,
      entryType:e.entryType,category:e.category,direction:e.direction,currency:"KES",amount:e.amount,createdAt:e.createdAt});
  }
  return {entries,nextCursor:walletCursor(data.nextCursor)};
}
export class UsageHistoryClient {
  private readonly authorization:string;
  constructor(key:string,private readonly fetcher:typeof fetch=fetch){
    if(!/^pp_live_[A-Za-z0-9_-]+$/.test(key))throw Error("Live PalPluss credential required");
    this.authorization="Basic "+btoa(key+":");
  }
  async page(cursor:string|null){
    const url=new URL("https://api.palpluss.com/v1/wallets/history");
    url.searchParams.set("wallet","service");url.searchParams.set("limit","100");
    if(cursor!==null)url.searchParams.set("cursor",walletCursor(cursor)!);
    const response=await this.fetcher(url.href,{method:"GET",redirect:"error",
      headers:{Authorization:this.authorization,Accept:"application/json"},signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw Error("Wallet history unavailable");
    const page=parseUsageHistory(await response.json());
    if(page.nextCursor!==null&&page.nextCursor===cursor)throw Error("Wallet cursor did not advance");
    return page;
  }
}
