import {createClient} from 'npm:@supabase/supabase-js@2.112.2'
import {agentPreflight,reviewReservationAgent} from './policy.js'
const feed='https://justinis-inquiry-studio.h8w8547sfq.chatgpt.site/api/reservation-agent-feed'
const env=(name:string)=>Deno.env.get(name)||''
const str=(v:unknown)=>String(v??'')
type Row=Record<string,unknown>
function object(v:unknown):Row{if(typeof v==='string')try{v=JSON.parse(v)}catch{return {Details:v}};return v&&typeof v==='object'&&!Array.isArray(v)?v as Row:{}}
function host(row:Row){return {source:'Host',id:str(row.id),name:str(row.guest_name),phone:str(row.phone),email:str(row.email),guests:Number(row.party_size),date:str(row.preferred_date),received:str(row.created_at),status:str(row.status),notes:str(row.internal_notes),details:{Type:row.inquiry_type,'First time':row.preferred_time,'Second time':row.second_preferred_time,'Third time':row.third_preferred_time,'Guest notes':row.guest_notes,Package:row.preset_label}}}
function guest(row:Row){return {source:'Guest form',id:str(row.id),name:str(row.name),phone:str(row.phone),email:str(row.email),guests:Number(row.guests),date:str(row.event_date),received:str(row.received),status:str(row.status),notes:str(row.notes),details:{...object(row.details),category:row.category,Package:row.package_id,'Guest follow-up':row.response,'Email delivery':row.mail_status}}}
const equals=(a:string,b:string)=>{if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0}
const reason=(e:unknown)=>{const m=str((e as {message?:unknown})?.message);return /availability changed|duplicate|overlap|arrival blocked|service window|inquiry already handled|inquiry changed|seating area changed|room changed/i.test(m)?m.slice(0,180):'Booking could not be verified. Staff review required.'}
Deno.serve(async req=>{
 const token=env('PUSH_DISPATCH_TOKEN')
 if(req.method!=='POST'||!token||!equals(req.headers.get('x-push-dispatch-token')??'',token))return Response.json({error:'Not authorized'},{status:401})
 const admin=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false}})
 const sync=env('INQUIRY_SYNC_TOKEN'),deadline=Date.now()+40000
 async function rpc(name:string,args:Row={}){const r=await admin.rpc(name,args).abortSignal(AbortSignal.timeout(8000));if(r.error)throw r.error;return r.data}
 async function read(params:Record<string,string>){if(!sync)throw Error('Guest feed credential unavailable.');const u=new URL(feed);Object.entries(params).forEach(([k,v])=>u.searchParams.set(k,v));const r=await fetch(u,{headers:{Authorization:'Bearer '+sync},signal:AbortSignal.timeout(8000),cache:'no-store'});if(!r.ok)throw Error('Guest feed unavailable.');return await r.json()}
 let claim:Row|null=null,reviewed=0,booked=0,error:string|null=null
 try{
  await rpc('reservation_agent_background_ping')
  claim=await rpc('reservation_agent_background_claim')
  // The disabled agent still has a safe connectivity heartbeat (future cursor; no guest records).
  if(!claim){let ok=false;try{const test=await read({since:new Date(Date.now()+86400000).toISOString(),after:''});ok=Array.isArray(test.inquiries)&&test.inquiries.length===0}catch{}await rpc('reservation_agent_background_ping',{p_feed_ok:ok});return Response.json({status:'idle',feed_verified:ok})}
  const scope={p_location:claim.location,p_lease:claim.lease}
  async function process(raw:Row,isGuest:boolean){
   let row=isGuest?guest(raw):host(raw)
   if(!row.id||!row.status)throw Error('Inquiry feed missing identity or status.')
   if(await rpc('reservation_agent_background_seen',{...scope,p_source:row.source,p_inquiry:row.id}))return
   if(isGuest){
    const fresh=await read({id:row.id})
    if(!fresh.inquiry||fresh.inquiry.id!==row.id)throw Error('Guest inquiry could not be revalidated.')
    row=guest(fresh.inquiry)
   }
   reviewed++
   const pre=agentPreflight(row)
   if(pre.kind==='skip')return
   const staff=async(message:string)=>rpc('reservation_agent_background_exception',{...scope,p_source:row.source,p_inquiry:row.id,p_reason:message})
   if(pre.kind==='staff'){await staff(pre.reason);return}
   const capacity=await rpc('reservation_agent_background_capacity',{...scope,p_day:pre.fields.date})
   const result=reviewReservationAgent(capacity,row)
   if(result.kind!=='ready'){if(result.kind!=='skip')await staff(result.reason);return}
   // Re-read the external status/values immediately before saving. No manager credentials are used.
   if(isGuest){const fresh=await read({id:row.id});if(!fresh.inquiry||JSON.stringify(guest(fresh.inquiry))!==JSON.stringify(row)){await staff('Guest inquiry changed during availability review.');return}}
   const f=result.fields
   try{
    const saved=await rpc('reservation_agent_background_book',{...scope,p_source:row.source,p_inquiry:row.id,
     p_values:{guest_name:f.name,phone:f.phone,email:f.email||null,reservation_date:f.date,reservation_time:f.time,party_size:Number(f.size),room_id:result.roomId,notes:result.notes},
     p_fingerprint:result.fingerprint,p_tables:result.tableIds,p_duration:result.duration,p_host_version:isGuest?null:raw.updated_at})
    if(saved?.reservation_id&&saved.capacity_verified===true)booked++;else throw Error('Booking result unverified.')
   }catch(e){await staff(reason(e))}
  }
  const hosts=await rpc('reservation_agent_background_hosts',scope)
  if(!Array.isArray(hosts))throw Error('Host inquiry feed unavailable.')
  for(const h of hosts.slice(0,4)){if(Date.now()>deadline)break;await process(h,false)}
  if(claim.guest_feed===true&&Date.now()<deadline){
   const data=await read({since:str(claim.guest_cursor),after:str(claim.guest_after)})
   if(!Array.isArray(data.inquiries))throw Error('Guest feed result unavailable.')
   await rpc('reservation_agent_background_ping',{p_feed_ok:true})
   for(const g of data.inquiries.slice(0,4)){
    if(Date.now()>deadline)break
    if(!g.id||!g.received)throw Error('Guest feed cursor invalid.')
    await process(g,true)
    // Only advance after a definitive skip, exception or booked outcome.
    await rpc('reservation_agent_background_advance',{...scope,p_received:g.received,p_id:g.id})
   }
  }
  return Response.json({status:'complete',reviewed,booked})
 }catch{error='Background pass incomplete. Check the inquiry connection and retry on the next minute.';return Response.json({status:'retry',reviewed,booked},{status:503})}
 finally{if(claim)try{await rpc('reservation_agent_background_finish',{p_location:claim.location,p_lease:claim.lease,p_reviewed:reviewed,p_booked:booked,p_error:error})}catch{/* lease expires; no unlimited retries */}}
})
