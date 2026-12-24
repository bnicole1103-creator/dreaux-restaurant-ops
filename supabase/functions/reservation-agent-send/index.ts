// Authenticated, one-link sender. No service key or consent assertion comes from the browser.
import {createClient} from 'npm:@supabase/supabase-js@2.112.2'
const cors={'Access-Control-Allow-Origin':'https://justinis-nola.vercel.app','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'}
const response=(value:unknown,status=200)=>Response.json(value,{status,headers:cors})
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const consentVersion='2026-11-20-inquiry-text-v1'
const consentDisclosure='I agree to receive texts from JusTini’s New Orleans about this reservation request, including a confirmation link if a reservation is available. Message and data rates may apply. Reply STOP to opt out or HELP for help. This is optional.'
const phone=(v:unknown)=>{const n=String(v??'').replace(/\D/g,'');return n.length===10?'1'+n:n}
const env=(name:string)=>Deno.env.get(name)||''
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors})
 if(req.method!=='POST')return response({status:'staff',reason:'POST required.'},405)
 const auth=req.headers.get('Authorization')??''
 if(!auth.startsWith('Bearer '))return response({status:'staff',reason:'Sign in again.'},401)
 const url=env('SUPABASE_URL'),anon=env('SUPABASE_ANON_KEY'),service=env('SUPABASE_SERVICE_ROLE_KEY')
 if(!url||!anon||!service)return response({status:'staff',reason:'Messaging service configuration incomplete.'})
 const client=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false}})
 const admin=createClient(url,service,{auth:{persistSession:false}})
 const {data:user,error:authError}=await client.auth.getUser()
 if(authError||!user.user)return response({status:'staff',reason:'Sign in again.'},401)
 const input=await req.json().catch(()=>null)
 const loc=input?.location_id,id=input?.reservation_id,inquiry=input?.inquiry_id
 if(![loc,id,inquiry].every(v=>typeof v==='string'&&uuid.test(v)))return response({status:'staff',reason:'Invalid booking reference.'},400)
 const sid=env('TWILIO_ACCOUNT_SID'),token=env('TWILIO_AUTH_TOKEN'),messaging=env('TWILIO_MESSAGING_SERVICE_SID')
 if(env('RESERVATION_AGENT_SMS_ENABLED')!=='true'||!sid||!token||!messaging)return response({status:'staff',reason:'Automatic SMS is disabled or not configured. Staff must send the confirmation link.'})
 let attempt:string|undefined
 try{
  // Existing RPC enforces staff access and the link ties this exact source inquiry to the booking.
  const links=await client.rpc('inquiry_reservation_links',{p_location_id:loc})
  if(links.error||!(links.data??[]).some((r:{source:string;inquiry_id:string;reservation_id:string})=>r.source==='Guest form'&&r.inquiry_id===inquiry&&r.reservation_id===id))return response({status:'staff',reason:'Could not establish the inquiry-to-reservation link.'})
  const saved=await client.from('reservations').select('id,phone,party_size,status,notes,reservation_date,reservation_time').eq('location_id',loc).eq('id',id).single()
  if(saved.error||!saved.data||saved.data.status!=='booked'||!String(saved.data.notes??'').startsWith('Reservation agent · automated capacity review'))return response({status:'staff',reason:'Not a newly agent-booked pending reservation.'})
  // Read the original guest-form record using the caller's verified session; do not accept browser evidence.
  const source=await fetch('https://justinis-inquiry-studio.h8w8547sfq.chatgpt.site/api/main-app?location='+encodeURIComponent(loc),{headers:{Authorization:auth,apikey:anon},signal:AbortSignal.timeout(12000)})
  if(!source.ok)return response({status:'staff',reason:'Could not verify the original guest consent.'})
  const inbox=await source.json()
  const row=Array.isArray(inbox.inquiries)?inbox.inquiries.find((r:{id:string})=>r.id===inquiry):null
  let details:Record<string,unknown>={}
  try{details=typeof row?.details==='string'?JSON.parse(row.details):row?.details??{}}catch{}
  const choice=details.reservationTextChoice as {optedIn?:boolean;phone?:string;version?:string;disclosure?:string;recordedAt?:string}|undefined
  if(row?.category!=='reservation'||choice?.optedIn!==true||choice.version!==consentVersion||choice.disclosure!==consentDisclosure||!choice.recordedAt||!Number.isFinite(Date.parse(choice.recordedAt))||Date.parse(choice.recordedAt)>Date.now()||phone(choice.phone)!==phone(saved.data.phone)||phone(row.phone)!==phone(saved.data.phone)||!/^1\d{10}$/.test(phone(saved.data.phone)))return response({status:'staff',reason:'No verified guest request for this confirmation text. Staff follow-up required.'})
  // Do not replace an existing confirmation or retry a prior/uncertain send.
  const summaries=await client.rpc('reservation_confirmation_summaries',{p_location:loc,p_ids:[id]})
  const state=summaries.data?.[id]
  if(summaries.error||!state)return response({status:'staff',reason:'Confirmation and card state could not be verified.'})
  if(state.link_id||state.valid||state.booking_confirmed||state.link_sent_at)return response({status:'staff',reason:'A guest link already exists. Review its history before sending again.'})
  const claim=await client.rpc('reservation_agent_claim_send',{p_location:loc,p_inquiry:inquiry,p_reservation:id})
  if(claim.error||claim.data!==true)return response({status:'staff',reason:'Another send was already claimed. Staff must check messaging history.'})
  const made=await client.rpc('reservation_staff_link_create',{p_id:id})
  if(made.error||!/^[0-9a-f]{64}$/.test(made.data?.token??''))return response({status:'staff',reason:'Could not create the guest confirmation link.'})
  const code=made.data.token as string
  const link='https://justinis-nola.vercel.app/reservation-confirmation#token='+code
  const card=state.square_card_required===true&&state.square_card_saved!==true
  const body='JusTini’s New Orleans: Please review and confirm your reservation here:\n'+link+(card?'\n\nFor parties of 5 or more, your booking isn’t complete until you add a card on file and tap Confirm. There’s no charge at booking.':'')+'\nReply STOP to opt out or HELP for help. Msg & data rates may apply.'
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))),b=>b.toString(16).padStart(2,'0')).join('')
  const prepared=await client.rpc('reservation_link_sms_prepare',{p_id:id,p_token:code,p_claim:true,p_method:'written',p_note:'Guest form '+inquiry+' · explicitly opted in '+choice.recordedAt+' · '+consentVersion,p_agreed:true,p_body_hash:hash})
  if(prepared.error||prepared.data?.claimed!==true||!prepared.data?.attempt_id)return response({status:'staff',reason:'Sending permission, opt-out or duplicate-send guard prevented the text. Staff review required.'})
  attempt=prepared.data.attempt_id
  const provider=await fetch('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(sid)+'/Messages.json',{method:'POST',headers:{Authorization:'Basic '+btoa(sid+':'+token),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({To:prepared.data.destination,MessagingServiceSid:messaging,Body:body}),signal:AbortSignal.timeout(12000)})
  const result=await provider.json().catch(()=>null)
  const accepted=provider.ok&&typeof result?.sid==='string'
  const finish=await admin.rpc('reservation_link_sms_finish',{p_attempt:attempt,p_status:accepted?'accepted':'failed',p_provider_id:accepted?result.sid:null,p_error_code:accepted?null:String(result?.code??provider.status)})
  if(finish.error)return response({status:'staff',reason:'Text attempt result could not be recorded. Check Twilio before retrying.'})
  if(!accepted)return response({status:'staff',reason:'Text provider rejected the request. Check the recorded attempt; do not send again automatically.'})
  const marked=await client.rpc('reservation_staff_link_mark_sent',{p_location:loc,p_id:id,p_token:code})
  if(marked.error)return response({status:'staff',reason:'Twilio accepted the text, but link-sent status could not be updated. Review the sending history.'})
  return response({status:'accepted'})
 }catch{
  if(attempt)await Promise.resolve(admin.rpc('reservation_link_sms_finish',{p_attempt:attempt,p_status:'unknown',p_provider_id:null,p_error_code:null})).catch(()=>{})
  return response({status:'staff',reason:'Confirmation result unverified. Check the messaging history before retrying.'})
 }
})
