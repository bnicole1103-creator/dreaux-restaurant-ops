import {readAvailability} from '../lib/availabilityRead'
import {requireCapacitySnapshot} from '../lib/availabilitySnapshot'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {bookingPlanning} from '../lib/bookingPlanningWorker'
import {agentKey,agentPreflight,type AgentInquiry,type AgentReview} from '../lib/reservationAgent'
import {notifyReservationsChanged} from '../lib/reservationSync'

type Result={row:AgentInquiry;label:string;reason:string;reservationId?:string}
type Background={enabled:boolean;enabled_at:string|null;last_run_at:string|null;last_error:string|null;last_reviewed:number;last_booked:number;running:boolean;scheduler:{last_ping_at:string|null;feed_ok:boolean|null;feed_checked_at:string|null;sms_checked_at:string|null;sms_health:{ready:boolean;account:boolean;auth:boolean;service:boolean;provider:boolean;sender:boolean;enabled:boolean}|null}|null}
const clock=(value:string|null|undefined)=>value?new Date(value).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',hour12:true})+' CT':'Not yet'
const limit=8
const err=(value:unknown)=>String((value as {message?:string})?.message??'Unknown error')
export function ReservationAgentPanel({location,rows,loadedAt,disabled,onBusy,onRefresh,onOpen}:{location:string;rows:AgentInquiry[];loadedAt:string;disabled:boolean;onBusy:(active:boolean)=>void;onRefresh:()=>void;onOpen:(row:AgentInquiry)=>void}){
 const [auto,setAuto]=useState(false),[busy,setBusy]=useState(false),[results,setResults]=useState<Result[]>([]),[status,setStatus]=useState(''),[reviewedAt,setReviewedAt]=useState('')
 const [background,setBackground]=useState<Background|null>(null),[backgroundError,setBackgroundError]=useState(''),[backgroundBusy,setBackgroundBusy]=useState(false)
 const backgroundLocation=useRef(location);backgroundLocation.current=location
 const backgroundRevision=useRef(0)
 const lock=useRef(false),paused=useRef(true),alive=useRef(true),seen=useRef(new Set<string>()),nextRunAt=useRef(0)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;paused.current=true}},[])
 useEffect(()=>{setAuto(false);paused.current=true;seen.current.clear();nextRunAt.current=0;setResults([]);setReviewedAt('')},[location])
 async function loadBackground(enabled:boolean|null=null){
  if(!location)return
  const revision=++backgroundRevision.current
  try{
   const response=await supabase.rpc('reservation_agent_background_settings',{p_location:location,p_enabled:enabled}).abortSignal(AbortSignal.timeout(12000))
   if(response.error)throw response.error
   if(!alive.current||backgroundLocation.current!==location||backgroundRevision.current!==revision)return
   const value=response.data as Background
   if(!value||typeof value.enabled!=='boolean')throw Error('Background status unavailable.')
   setBackground(value);setBackgroundError('')
   if(value.enabled){paused.current=true;setAuto(false)}
  }catch(e){if(alive.current&&backgroundLocation.current===location&&backgroundRevision.current===revision){setBackground(null);setBackgroundError(err(e));paused.current=true;setAuto(false)}}
 }
 useEffect(()=>{setBackground(null);setBackgroundError('');void loadBackground();const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void loadBackground()},30000);return()=>{window.clearInterval(timer);backgroundRevision.current++}},[location])
 async function changeBackground(enabled:boolean){
  if(backgroundBusy||busy||disabled||!background)return
  if(enabled&&!window.confirm('Enable 24/7 automatic booking for NEW inquiries from now on? Available requests will be saved as pending reservations. The agent sends one confirmation/card link only with verified guest text permission and a healthy messaging connection; otherwise staff follow up. Existing inbox requests will not be processed automatically.'))return
  paused.current=true;setAuto(false);setBackgroundBusy(true)
  try{await loadBackground(enabled);onRefresh()}finally{if(alive.current)setBackgroundBusy(false)}
 }
 const fresh=()=>!!loadedAt&&Date.now()-Date.parse(loadedAt)<90000
 const eligible=rows.filter(r=>['new','ready_for_review'].includes(String(r.status).trim().toLowerCase().replace(/[ -]+/g,'_')))
 const queue=eligible.slice().sort((a,b)=>Date.parse(a.received)-Date.parse(b.received))
 async function record(result:Result,persist=false){if(alive.current)setResults(prev=>[result,...prev.filter(x=>agentKey(x.row)!==agentKey(result.row))].slice(0,60))
  if(persist&&['Needs staff','Booked · pending confirmation','Booked · needs staff','Booked · needs link','Booked · link sent'].includes(result.label)){
   try{const rpc=await supabase.rpc('reservation_agent_record',{p_location:location,p_source:result.row.source,p_inquiry:result.row.id,p_outcome:result.label,p_reason:result.reason.slice(0,500),p_reservation:result.reservationId??null}).abortSignal(AbortSignal.timeout(10000))
   if(rpc.error)throw rpc.error}catch{if(alive.current)setStatus('Agent activity could not be saved; check the displayed results.')}
  }
 }
 async function run(book:boolean){
  if(lock.current||disabled||!location||!fresh()||book&&(!background||background.enabled||Date.now()<nextRunAt.current))return
  if(book)nextRunAt.current=Date.now()+45000;lock.current=true;setBusy(true);onBusy(true);setStatus(book?'Checking and booking eligible requests…':'Reviewing inquiries without booking…')
  let changed=false,processed=0
  try{
   for(const row of queue){
    if(!alive.current||book&&(paused.current||document.visibilityState!=='visible')||processed>=limit)break
    const key=agentKey(row),revision=JSON.stringify([key,row.received,row.status,row.date,row.guests,row.details,row.notes,row.phone,row.email,row.name])
    if(book&&seen.current.has(revision))continue
    processed++
    let result:AgentReview
    try{
     const base=agentPreflight(row)
     if('kind' in base){await record({row,label:base.kind==='skip'?'Skipped':'Needs staff',reason:base.reason},book);if(book)seen.current.add(revision);continue}
     const cap=requireCapacitySnapshot(await readAvailability(signal=>supabase.rpc('reservation_capacity_load',{p_location_id:location,p_day:base.fields.date}).abortSignal(signal)),base.fields.date)
     result=await bookingPlanning('agentReview',[cap,row])
     if(result.kind!=='ready'){await record({row,label:'Needs staff',reason:result.reason},book);if(book)seen.current.add(revision);continue}
     if(!book){await record({row,label:'Ready to book',reason:result.area+' · '+result.reason},book);continue}
     if(paused.current||!alive.current)break
     // Record before mutation so timeout/unknown is never retried from the same snapshot.
     seen.current.add(revision)
     const {fields}=result
     const [linked,archived,existing]=await Promise.all([
      supabase.rpc('inquiry_reservation_links',{p_location_id:location}).abortSignal(AbortSignal.timeout(10000)),
      supabase.rpc('inquiry_archive_list',{p_location_id:location}).abortSignal(AbortSignal.timeout(10000)),
      supabase.from('reservations').select('id,phone,email,guest_name,status').eq('location_id',location).eq('reservation_date',fields.date).abortSignal(AbortSignal.timeout(10000)),
     ])
     if(linked.error||archived.error||existing.error||!Array.isArray(linked.data)||!Array.isArray(archived.data)||!Array.isArray(existing.data))throw Error('Could not verify duplicate and archive checks.')
     if((linked.data??[]).some((r:{source:string;inquiry_id:string})=>r.source===row.source&&r.inquiry_id===row.id)||(archived.data??[]).some((r:{source:string;inquiry_id:string})=>r.source===row.source&&r.inquiry_id===row.id)){await record({row,label:'Skipped',reason:'Inquiry already linked or archived.'},book);continue}
     const digits=(v:string|null)=>String(v??'').replace(/\D/g,'').slice(-10)
     if((existing.data??[]).some(r=>digits(r.phone)===digits(fields.phone)||fields.email&&r.email?.trim().toLowerCase()===fields.email.toLowerCase())){await record({row,label:'Needs staff',reason:'A reservation with this contact already exists on the requested day.'},book);continue}
     if(row.source==='Host'){
      const latest=await supabase.rpc('inquiry_combined_host_load',{p_location_id:location}).abortSignal(AbortSignal.timeout(10000))
      if(latest.error)throw latest.error
      const h=(latest.data??[]).find((r:{id:string})=>r.id===row.id)
      if(!h||h.status!==row.status||h.guest_name!==row.name||h.phone!==row.phone||String(h.email??'')!==row.email||h.preferred_date!==row.date||Number(h.party_size)!==row.guests||String(h.preferred_time??'')!==String(row.details['First time']??'')||String(h.guest_notes??'')!==String(row.details['Guest notes']??'')||String(h.internal_notes??'')!==String(row.notes??'')){await record({row,label:'Needs staff',reason:'Host inquiry changed during review; refresh it.'},book);continue}
     }
     if(row.source==='Guest form'){
      const session=await supabase.auth.getSession()
      const jwt=session.data.session?.access_token
      if(!jwt)throw Error('Sign in again before booking.')
      const {inquiryStudio}=await import('../lib/inquiryConnection')
      const latest=await fetch(inquiryStudio+'/api/main-app?location='+encodeURIComponent(location),{cache:'no-store',headers:{Authorization:'Bearer '+jwt,apikey:import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(15000)})
      if(!latest.ok)throw Error('Guest inbox changed or is unavailable.')
      const body=await latest.json(),g=Array.isArray(body.inquiries)?body.inquiries.find((v:{id:string})=>v.id===row.id):null
      const {inquiryDetails}=await import('../lib/inquiryReservationFields')
      const current=g?{...inquiryDetails(g.details),category:g.category,Package:g.package_name,'Guest follow-up':g.response,'Email delivery':g.mail_status}:null
      if(!g||g.status!==row.status||g.name!==row.name||g.phone!==row.phone||String(g.email??'')!==String(row.email??'')||g.event_date!==row.date||Number(g.guests)!==row.guests||String(g.notes??'')!==String(row.notes??'')||JSON.stringify(current)!==JSON.stringify(row.details)){await record({row,label:'Needs staff',reason:'Guest inquiry changed during review; refresh it.'},book);continue}
     }
     if(paused.current||!alive.current||!fresh()||document.visibilityState!=='visible')break
     const r=await supabase.rpc('reservation_agent_book',{p_location:location,p_request:crypto.randomUUID(),p_values:{guest_name:fields.name,phone:fields.phone,email:fields.email||null,reservation_date:fields.date,reservation_time:fields.time,party_size:Number(fields.size),room_id:result.roomId,notes:result.notes},p_fingerprint:result.fingerprint,p_tables:result.tableIds,p_duration:result.duration,p_source:row.source,p_inquiry:row.id}).abortSignal(AbortSignal.timeout(20000))
     if(r.error)throw r.error
     const id=r.data?.reservation_id
     if(!id||r.data.capacity_verified!==true)throw Error('Booking result not verified. Refresh before acting.')
     changed=true;notifyReservationsChanged()
     if(r.data.already_linked||r.data.matched_existing){await record({row,label:'Needs staff',reason:'Existing linked booking found; no new message sent.',reservationId:id},book);continue}
     await record({row,label:'Booked · pending confirmation',reason:result.area+' · Guest has not confirmed.',reservationId:id},book)
     if(!alive.current||paused.current){await record({row,label:'Booked · needs link',reason:'Agent paused before sending; staff must review confirmation.',reservationId:id},book);break}
     if(row.source!=='Guest form'){await record({row,label:'Booked · needs staff',reason:'No verified written guest-form text consent; staff must arrange confirmation.',reservationId:id},book);continue}
     try{
      const send=await supabase.functions.invoke('reservation-agent-send',{body:{location_id:location,inquiry_id:row.id,reservation_id:id}})
      if(send.error||send.data?.status!=='accepted')throw Error(send.data?.reason??'Confirmation send not verified; review messaging history before retrying.')
      await record({row,label:'Booked · link sent',reason:'Provider accepted the confirmation text. Guest response and required card are still pending.',reservationId:id},book)
     }catch(e){await record({row,label:'Booked · needs staff',reason:err(e),reservationId:id},book)}
    }catch(e){await record({row,label:'Needs staff',reason:book?'Booking not verified. Refresh before retrying: '+err(e):err(e)},book);if(book)seen.current.add(revision)}
   }
   if(alive.current){setReviewedAt(new Date().toISOString());setStatus(processed?('Processed '+processed+' inquiry'+(processed===1?'':'ies')+'.'):'No new eligible inquiries in this snapshot.')}
  }finally{lock.current=false;onBusy(false);if(alive.current){setBusy(false);if(changed||book&&processed>0)onRefresh()}}
 }
 const runRef=useRef(run);runRef.current=run
 useEffect(()=>{if(auto&&!busy&&!disabled&&fresh()&&document.visibilityState==='visible')void runRef.current(true)},[auto,loadedAt,disabled])
 function start(){if(disabled||busy||!fresh()||!background||background.enabled||backgroundBusy)return;if(!window.confirm('Start automatically saving eligible reservations from this inbox? The agent will check each first-choice arrival, leave exceptions for staff, and send confirmation texts only with verified guest permission. It pauses when this page is hidden and stops when you leave it.'))return;paused.current=false;setAuto(true);setStatus('Automatic booking is active while this inbox stays open.')}
 function stop(){paused.current=true;setAuto(false);setStatus('Paused. An in-flight save or send may still finish; check its result.')}
 return <section className="card" aria-label="Reservation agent"><h3>Reservation agent</h3>
 <div className="reservation-hub-card"><strong>24/7 background agent · {background?(background.enabled?'Enabled':'Paused'):'Checking status'}</strong>
 <p>Runs every minute without an open inbox. Books new straightforward requests and sends one confirmation/card link when messaging is verified and the guest explicitly opts in. Staff handle exceptions.</p>
 {background&&<><p>Scheduler: {background.scheduler?.last_ping_at&&Date.now()-Date.parse(background.scheduler.last_ping_at)<180000?'Online':'Not verified'} · Guest inquiry feed: {background.scheduler?.feed_ok===true?'Connected':background.scheduler?.feed_ok===false?'Unavailable':'Not verified'}</p><p>Last check: {clock(background.last_run_at)} · {background.last_reviewed} reviewed · {background.last_booked} booked{background.running?' · Processing…':''}</p>{background.last_error&&<p role="alert">{background.last_error}</p>}</>}
 {background&&<p role="status">Automatic confirmation texts: {background.scheduler?.sms_health?.ready&&background.scheduler.sms_checked_at&&Date.now()-Date.parse(background.scheduler.sms_checked_at)<1200000?'Ready · opted-in guest forms only':background.scheduler?.sms_health?'Not ready · staff must send links':'Awaiting messaging check'}{background.scheduler?.sms_health&&!background.scheduler.sms_health.ready?' · '+(!background.scheduler.sms_health.account||!background.scheduler.sms_health.auth||!background.scheduler.sms_health.service?'Twilio credentials incomplete':!background.scheduler.sms_health.provider||!background.scheduler.sms_health.sender?'Messaging service or sender not verified':!background.scheduler.sms_health.enabled?'Automatic SMS is disabled':'Check messaging settings'):''}</p>}
 {backgroundError&&<p role="alert">Background status unavailable: {backgroundError}</p>}
 <div className="reservation-hub-controls"><button type="button" disabled={disabled||busy||backgroundBusy||!background||(!background.enabled&&(!background.scheduler?.feed_ok||!background.scheduler.last_ping_at||Date.now()-Date.parse(background.scheduler.last_ping_at)>180000))} onClick={()=>void changeBackground(!background?.enabled)}>{background?.enabled?'Pause 24/7 agent':'Enable 24/7 agent'}</button><button type="button" disabled={backgroundBusy} onClick={()=>void loadBackground()}>Refresh status</button></div>
 </div><p>{background?.enabled?'Background agent active · Manual review is available.':auto?'Automatic booking is active · Keep this inbox open and visible.':'Inbox booking paused · Review first or start automatic booking.'} {queue.length} new or ready inquiries loaded.</p>
 <div className="reservation-hub-controls"><button type="button" disabled={disabled||busy||auto||!fresh()} onClick={()=>void run(false)}>Review inquiries</button>{auto?<button type="button" onClick={stop}>Pause agent</button>:<button type="button" disabled={disabled||busy||!fresh()||!background||background.enabled||backgroundBusy} onClick={start}>Start auto-booking</button>}<button type="button" disabled={busy||disabled} onClick={()=>{seen.current.clear();nextRunAt.current=0;onRefresh()}}>Refresh & re-review</button></div>
 <p>Never overbooks, changes existing table assignments, chooses unrequested alternatives or confirms on behalf of a guest. Host inquiries and texts without verified permission need staff follow-up. Up to {limit} per fresh inbox pass.</p>
 {status&&<p role="status">{status}</p>}{busy&&<p role="status">Checking live availability…</p>}
 {reviewedAt&&<p>Last pass: {new Date(reviewedAt).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour12:true})} CT</p>}
 {results.length>0&&<details open><summary>Agent activity · {results.length} reviewed</summary>{results.map(item=><article className="reservation-hub-card" key={agentKey(item.row)}><strong>{item.row.name} · {item.row.guests} guests · {item.row.date||'No date'}</strong><p><strong>{item.label}</strong> · {item.reason}</p>{item.reservationId?<a href={'/reservations?date='+encodeURIComponent(item.row.date)}>Open reservations</a>:<button type="button" disabled={disabled||busy} onClick={()=>onOpen(item.row)}>Review inquiry</button>}</article>)}</details>}
 </section>
}

