export type MessagingHealth={credentials:boolean;account:boolean;auth:boolean;service:boolean;provider:boolean;sender:boolean;legacyEnabled:boolean}
const secret=(name:string)=>Deno.env.get(name)||''
export async function checkMessaging():Promise<MessagingHealth>{
 const sid=secret('TWILIO_ACCOUNT_SID'),token=secret('TWILIO_AUTH_TOKEN'),service=secret('TWILIO_MESSAGING_SERVICE_SID')
 const account=/^AC[a-f0-9]{32}$/i.test(sid),auth=!!token,serviceSet=/^MG[a-f0-9]{32}$/i.test(service)
 const result={credentials:account&&auth&&serviceSet,account,auth,service:serviceSet,provider:false,sender:false,legacyEnabled:secret('RESERVATION_AGENT_SMS_ENABLED')==='true'}
 if(!result.credentials)return result
 try{
  const headers={Authorization:'Basic '+btoa(sid+':'+token)}
  const base='https://messaging.twilio.com/v1/Services/'+encodeURIComponent(service)
  const res=await fetch(base,{headers,signal:AbortSignal.timeout(6000)})
  const body=await res.json().catch(()=>null)
  result.provider=res.ok&&body?.sid===service&&body?.account_sid===sid
  if(result.provider){
   const senders=await fetch(base+'/PhoneNumbers?PageSize=50',{headers,signal:AbortSignal.timeout(6000)})
   const data=await senders.json().catch(()=>null)
   result.sender=senders.ok&&Array.isArray(data?.phone_numbers)&&data.phone_numbers.some((p:Record<string,unknown>)=>Array.isArray(p.capabilities)&&p.capabilities.some(x=>String(x).toLowerCase()==='sms')||typeof p.capabilities==='object'&&p.capabilities!==null&&(p.capabilities as Record<string,unknown>).sms===true)
  }
 }catch{/* Never return credentials, provider payloads or raw errors. */}
 return result
}
