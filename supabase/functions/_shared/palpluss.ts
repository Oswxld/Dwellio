// PalPluss REST transport only. No ledger writes or automatic payout operations.
// Provider docs: https://docs.palpluss.com/api-reference/stk/initiate
const BASE = "https://api.palpluss.com/v1";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type Mode = "test" | "live";
export type DestinationType = "PAYBILL" | "TILL_NUMBER";
type Json = Record<string, unknown>;
export class ProviderError extends Error {
  constructor(public status: number, public code: string, public uncertain: boolean) {
    super("PalPluss request could not be verified");
  }
}
function record(x: unknown): Json {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw new ProviderError(502,"INVALID_RESPONSE",true);
  return x as Json;
}
function id(x: unknown): string {
  if (typeof x !== "string" || !uuidPattern.test(x)) throw new ProviderError(502,"INVALID_IDENTIFIER",true);
  return x.toLowerCase();
}
function str(x: unknown): string | null { return typeof x === "string" && x.length > 0 ? x : null; }
export function normalizeKenyanPhone(value: string): string {
  const phone = value.trim().replace(/^\+/, "").replace(/^0(?=[17][0-9]{8}$)/, "254");
  if (!/^254[17][0-9]{8}$/.test(phone)) throw new Error("Invalid Kenyan M-Pesa number");
  return phone;
}
export type VerifiedRoute = {
  mode: Mode;
  channelId: string | null;
  providerAccountId: string | null;
  destinationType: DestinationType;
  shortcode: string;
  accountNumber: string | null;
};
export type StkIntent = { attemptId: string; mode: Mode; amount: number; phone: string; reference: string; route: VerifiedRoute };
export type StkTransaction = {
  id: string; providerAccountId: string | null; channelId: string | null; status: string;
  amount: number; currency: "KES"; phone: string; reference: string | null;
  type: string | null; receipt: string | null; resultCode: string | null;
  providerRequestId: string | null; providerCheckoutId: string | null; mode: Mode;
};
const statuses = new Set(["PENDING","PROCESSING","SUCCESS","FAILED","CANCELLED","EXPIRED","REVERSED"]);
function modeOf(envelope: Json, data: Json, expected: Mode): Mode {
  const markers = [envelope.livemode,data.livemode].filter(v=>v!==undefined);
  if (markers.some(v=>typeof v!=="boolean") || (markers.includes(true)&&markers.includes(false)) ||
      (expected==="live"&&markers.includes(false)) || (expected==="test"&&!markers.includes(false))) {
    throw new ProviderError(502,"MODE_MISMATCH",true);
  }
  return expected;
}
function transaction(envelope: Json, expected: Mode): StkTransaction {
  const d = record(envelope.data);
  const mode = modeOf(envelope,d,expected);
  const amount = d.amount;
  if (typeof amount!=="number" || !Number.isFinite(amount) || amount<=0 || d.currency!=="KES" ||
    typeof d.status!=="string" || !statuses.has(d.status)) throw new ProviderError(502,"INVALID_TRANSACTION",true);
  let phone: string;
  try { phone=normalizeKenyanPhone(String(d.phone ?? d.phone_number ?? "")); }
  catch { throw new ProviderError(502,"INVALID_TRANSACTION_PHONE",true); }
  const rawChannel = d.channelId ?? d.channel_id;
  const rawAccount = d.tenantId ?? d.tenant_id;
  return {
    id:id(d.transactionId ?? d.transaction_id ?? d.id),
    providerAccountId:rawAccount==null ? null : id(rawAccount),
    channelId:rawChannel==null ? null : id(rawChannel),
    status:d.status,amount,currency:"KES",phone,
    reference:str(d.accountReference ?? d.external_reference),
    type:str(d.type),receipt:str(d.mpesaReceipt ?? d.mpesa_receipt ?? d.receiptNumber),
    resultCode:d.resultCode==null&&d.result_code==null ? null : String(d.resultCode??d.result_code),
    providerRequestId:str(d.providerRequestId ?? d.provider_request_id),
    providerCheckoutId:str(d.providerCheckoutId ?? d.provider_checkout_id),mode,
  };
}
export function assertTransactionMatches(tx: StkTransaction, intent: StkIntent) {
  if (tx.mode!==intent.mode || tx.amount!==intent.amount || tx.phone!==normalizeKenyanPhone(intent.phone) ||
    tx.reference!==intent.reference || tx.type!=="STK" ||
    (tx.mode==="live"&&(tx.channelId!==intent.route.channelId||tx.providerAccountId!==intent.route.providerAccountId)) ||
    (tx.mode==="test"&&tx.channelId!==null&&tx.channelId!==intent.route.channelId) ||
    (tx.mode==="live"&&tx.receipt?.toUpperCase().startsWith("TEST")))
    throw new ProviderError(502,"TRANSACTION_MISMATCH",true);
}
// The caller obtains ROUTE from a verified private database record, not the browser.
export class PalPlussClient {
  readonly mode: Mode;
  private readonly authorization: string;
  private readonly callback: string;
  constructor(apiKey: string, callbackUrl: string, private readonly fetcher: typeof fetch=fetch) {
    if (!/^pp_(live|test)_[A-Za-z0-9_-]+$/.test(apiKey)) throw new Error("Invalid PalPluss API key configuration");
    this.mode=apiKey.startsWith("pp_live_")?"live":"test";
    const callback=new URL(callbackUrl);
    if(callback.protocol!=="https:"||callback.username||callback.password||callback.hash||callback.search)
      throw new Error("PalPluss callback must be a fixed HTTPS URL");
    this.callback=callback.href;
    // Standard Basic username:empty-password form from PalPluss authentication guide.
    this.authorization="Basic "+btoa(apiKey+":");
  }
  private async request(path:string, method:"GET"|"POST", body?:Json, requestKey?:string):Promise<Json> {
    let response:Response;
    try {
      response=await this.fetcher(BASE+path,{method,redirect:"error",signal:AbortSignal.timeout(8000),
        headers:{Authorization:this.authorization,Accept:"application/json",
          ...(body?{"Content-Type":"application/json"}:{}),...(requestKey?{"Idempotency-Key":requestKey}:{})},
        ...(body?{body:JSON.stringify(body)}:{})});
    } catch { throw new ProviderError(503,"NETWORK_OUTCOME_UNKNOWN",method==="POST"); }
    let payload:Json;
    try { payload=record(await response.json()); }
    catch { throw new ProviderError(502,"INVALID_RESPONSE",method==="POST"); }
    if (!response.ok || payload.success!==true) {
      const errorCode=payload.error&&typeof payload.error==="object"?str((payload.error as Json).code):null;
      const code=errorCode&&/^[A-Z0-9_]{1,80}$/.test(errorCode)?errorCode:"PROVIDER_REJECTED";
      // A POST error doesn't prove no transaction exists unless the adapter has
      // explicitly confirmed a documented pre-initiation rejection. Never retry blindly.
      const definite=new Set(["NO_PAYMENT_CHANNELS","NO_DEFAULT_CHANNEL","CHANNEL_NOT_FOUND","INVALID_PHONE",
        "INSUFFICIENT_SERVICE_BALANCE","INVALID_API_KEY","STK_RATE_LIMITED","STK_TEMP_BANNED","TRANSACTION_HEALTH_BLOCKED"]);
      throw new ProviderError(response.status,code,method==="POST"&&!(response.status>=400&&response.status<500&&definite.has(code)));
    }
    return payload;
  }
  async verifyRoute(route:VerifiedRoute):Promise<void> {
    if(route.mode!==this.mode) throw new Error("Payment route mode mismatch");
    if(!["PAYBILL","TILL_NUMBER"].includes(route.destinationType)||!/^[0-9]{5,10}$/.test(route.shortcode))
      throw new Error("Invalid destination");
    if(route.destinationType==="PAYBILL"&&(!route.accountNumber||route.accountNumber.length>64))throw new Error("Paybill account required");
    if(route.destinationType==="TILL_NUMBER"&&route.accountNumber!==null)throw new Error("Till account must be empty");
    if(this.mode==="test") {
      // PalPluss test keys do not require a real channel. Never simulate a real route.
      if(route.channelId!==null||route.providerAccountId!==null) throw new Error("Test destination must not use a live channel");
      return;
    }
    if(!route.channelId||!route.providerAccountId) throw new Error("Live payment requires an explicitly verified channel");
    const result=await this.request("/payment-wallet/channels/"+id(route.channelId),"GET");
    const channel=record(result.data);
    if(id(channel.id)!==route.channelId||id(channel.tenantId??channel.tenant_id)!==route.providerAccountId||
      channel.type!==route.destinationType||channel.shortcode!==route.shortcode||
      (str(channel.accountNumber??channel.account_number)??null)!==route.accountNumber)
      throw new ProviderError(409,"DESTINATION_CHANGED",false);
  }
  async initiate(intent:StkIntent):Promise<StkTransaction> {
    return this.initiateFor(intent,"rent");
  }
  async initiateSubscription(intent:StkIntent):Promise<StkTransaction> {
    if(this.mode!=="live"||intent.mode!=="live")throw new Error("Subscription transport requires a verified live route");
    return this.initiateFor(intent,"subscription");
  }
  private async initiateFor(intent:StkIntent,purpose:"rent"|"subscription"):Promise<StkTransaction> {
    if(intent.mode!==this.mode||intent.route.mode!==this.mode) throw new Error("Payment mode mismatch");
    const referencePattern=purpose==="rent"?/^DW[0-9A-F]{10}$/:/^MS[0-9A-F]{10}$/;
    if(!Number.isInteger(intent.amount)||intent.amount<1||intent.amount>150000||!referencePattern.test(intent.reference))
      throw new Error("Invalid payment intent");
    const attemptId=id(intent.attemptId), phone=normalizeKenyanPhone(intent.phone);
    // Recheck the exact channel right before the request. No default fallback.
    await this.verifyRoute(intent.route);
    const result=await this.request("/payments/stk","POST",{
      amount:intent.amount,phone,accountReference:intent.reference,transactionDesc:purpose==="rent"?"Dwellio rent":"Dwellio subscription",callbackUrl:this.callback,
      ...(this.mode==="live"?{channelId:intent.route.channelId}:{}),
    },attemptId);
    const tx=transaction(result,this.mode);
    assertTransactionMatches(tx,intent);
    return tx;
  }
  async getTransaction(transactionId:string):Promise<StkTransaction> {
    const expected=id(transactionId);
    const tx=transaction(await this.request("/transactions/"+expected,"GET"),this.mode);
    if(tx.id!==expected)throw new ProviderError(502,"TRANSACTION_ID_MISMATCH",true);
    return tx;
  }
}

