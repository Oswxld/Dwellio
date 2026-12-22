type Json = Record<string,unknown>;
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type Target={route_id:string;type:"PAYBILL"|"TILL_NUMBER";shortcode:string;account_number:string|null};
export type Channel={id:string;tenantId:string;type:string;shortcode:string;accountNumber:string|null;name:string};
export function object(value:unknown):Json {
 if(!value || typeof value!=="object" || Array.isArray(value))throw Error("Invalid response");
 return value as Json;
}
export function identifier(value:unknown):string{
 if(typeof value!=="string"||!uuid.test(value))throw Error("Invalid identifier");
 return value.toLowerCase();
}
export const channelLabel=(routeId:string)=>"Dwellio "+identifier(routeId);
export class ChannelClient {
 constructor(private key:string,private transport:typeof fetch=fetch){
  if(!/^pp_live_[A-Za-z0-9_-]+$/.test(key))throw Error("Live channel configuration required");
 }
 private async request(path:string,method:"GET"|"POST",body?:Json){
  const res=await this.transport("https://api.palpluss.com/v1/payment-wallet/channels"+path,{
   method,redirect:"error",signal:AbortSignal.timeout(8000),headers:{Authorization:"Basic "+btoa(this.key+":"),Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},
   ...(body?{body:JSON.stringify(body)}:{})
  });
  const json=object(await res.json());
  if(!res.ok||json.success!==true)throw Error("Provider response not verified");
  return {status:res.status,data:object(json.data)};
 }
 async create(target:Target):Promise<{approvalId:string}|{channelId:string}>{
  if(!["PAYBILL","TILL_NUMBER"].includes(target.type)||!/^[0-9]{5,10}$/.test(target.shortcode)||
    (target.type==="PAYBILL"&&(!target.account_number||target.account_number.length>64))||
    (target.type==="TILL_NUMBER"&&target.account_number!==null))throw Error("Invalid destination");
  const {status,data}=await this.request("","POST",{name:channelLabel(target.route_id),type:target.type,shortcode:target.shortcode,
   ...(target.type==="PAYBILL"?{accountNumber:target.account_number}:{}),isDefault:false});
  if(status===202||data.status==="PENDING_APPROVAL")return {approvalId:identifier(data.approvalId)};
  return {channelId:identifier(data.id)};
 }
 async get(channelId:string,target:Target,expectedAccountId?:string,requireLabel=true):Promise<Channel>{
  const {data}=await this.request("/"+identifier(channelId),"GET");
  const channel={id:identifier(data.id),tenantId:identifier(data.tenantId??data.tenant_id),type:String(data.type),shortcode:String(data.shortcode),
   accountNumber:(data.accountNumber??data.account_number??null) as string|null,name:String(data.name)};
  if(channel.id!==channelId.toLowerCase()||channel.type!==target.type||channel.shortcode!==target.shortcode||
   channel.accountNumber!==target.account_number||(expectedAccountId&&channel.tenantId!==expectedAccountId)||
   (requireLabel&&channel.name!==channelLabel(target.route_id)))throw Error("Provider channel mismatch");
  return channel;
 }
}
