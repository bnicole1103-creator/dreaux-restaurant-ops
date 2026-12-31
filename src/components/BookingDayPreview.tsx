import {readAvailability} from '../lib/availabilityRead'
import {requireCapacitySnapshot} from '../lib/availabilitySnapshot'
import { seatingArea, type SeatingPreference } from '../lib/reservationSeating'
import {ReservationPlanReview} from './ReservationPlanReview'
import {bookingPlanning} from '../lib/bookingPlanningWorker'
import {useEffect,useMemo,useState} from 'react'
import {supabase} from '../lib/supabase'
import {useReservationRevision} from '../lib/reservationSync'
import {capacityClock,type CapacityData,type CapacityBooking} from '../lib/reservationCapacity'
const emptyTables:string[]=[]
const arrivalClock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
export function BookingDayPreview(props:Parameters<typeof BookingDayPreviewContent>[0]){
 return <BookingDayPreviewContent key={props.location+':'+props.day} {...props}/>
}
function BookingDayPreviewContent({location,day,party,room,time,onTime,tableIds=emptyTables,manualRefresh=false,seating,preferRoom=false}:{manualRefresh?:boolean;preferRoom?:boolean;seating?:SeatingPreference;tableIds?:string[];location:string;day:string;party:number;room:string;time:string;onTime:(time:string)=>void}){
 const [snapshot,setSnapshot]=useState<{key:string;data:CapacityData}|null>(null)
 const [refresh,setRefresh]=useState({key:'',loading:false,error:''})
 const [manualRevision,setManualRevision]=useState(0)
 const revision=useReservationRevision(location,!manualRefresh)
 const key=location+':'+day+':'+revision+':'+manualRevision
 const data=snapshot?.key===key?snapshot.data:null
 const {loading,error}=refresh.key===key?refresh:{loading:!!day&&!!location,error:''}
 useEffect(()=>{
  if(!day||!location)return
  const controller=new AbortController()
  setRefresh(previous=>({key,loading:true,error:previous.key===key?previous.error:''}))
  void readAvailability(signal=>supabase.rpc('reservation_capacity_load',{p_location_id:location,p_day:day}).abortSignal(signal),controller.signal)
   .then(value=>requireCapacitySnapshot(value,day))
   .then(data=>{if(controller.signal.aborted)return;setSnapshot({key,data});setRefresh({key,loading:false,error:''})})
   .catch(e=>{if(!controller.signal.aborted)setRefresh({key,loading:false,error:'Unable to verify bookings, guest counts and booking blocks. Refresh availability to retry.'})})
  return()=>controller.abort()
 },[location,day,key,revision,manualRevision])
 const start=data?.slots.find(s=>arrivalClock.format(new Date(s.value*60000))===time.slice(0,5))?.value
 const candidate=useMemo<CapacityBooking|null>(()=>data?.configured&&!data.config.closed&&start!=null&&start>=data.now&&start<=data.close-15&&Number.isInteger(party)&&party>0
  ?{id:'candidate',name:'New reservation',party,start,end:start+data.config.duration,tableIds,room,version:0,seating}:null,
  [data,start,party,tableIds,room,seating])
 const [calculation,setCalculation]=useState<{data:CapacityData;candidate:CapacityBooking|null;input:string;result:Awaited<ReturnType<typeof bookingPlanning<'preview'>>>}|null>(null)
 const input=JSON.stringify([party,room,time,seating,preferRoom])
 const computed=calculation&&calculation.data===data&&calculation.candidate===candidate&&calculation.input===input?calculation.result:null
 const [planError,setPlanError]=useState('')
 useEffect(()=>{
  setCalculation(null)
  setPlanError('')
  if(!data)return
  if(data.bookings.some(b=>b.start==null||b.end==null||b.end<=b.start)){setPlanError('Existing booking times are incomplete. Availability cannot be verified.');return}
  const controller=new AbortController()
  const timer=setTimeout(()=>{
   void bookingPlanning('preview',[data,candidate,party,room,time,seating,preferRoom],controller.signal)
    .then(result=>{if(!controller.signal.aborted)setCalculation({data,candidate,input,result})})
    .catch(error=>{if(!controller.signal.aborted)setPlanError(String(error.message??error))})
  },150)
  return()=>{clearTimeout(timer);controller.abort()}
 },[data,candidate,party,room,time,seating,preferRoom,input])
 const baseline=computed?.baseline
 const reviewed=computed?.reviewed
 const options=computed?.options??[]
 return <section aria-label="Selected day reservations and availability"><h3>Reservations & availability · {day||'Choose a date'}</h3>{manualRefresh&&day&&<button type="button" disabled={loading} onClick={()=>setManualRevision(value=>value+1)}>{loading?'Checking availability…':'Refresh availability'}</button>}{!manualRefresh&&loading&&!data&&<p role="status">Checking this day…</p>}{error&&<p role="alert">Day list unavailable: {error}</p>}{data&&<>{!computed&&<p role="status">{planError||"Checking table options…"}</p>}<p>Service: {capacityClock(data.open)} – {capacityClock(data.close)}. Last arrival: {capacityClock(data.close-15)}.</p>{seating&&reviewed?.ok&&<p>Available seating: {seatingArea(data.tables.filter(t=>reviewed.assignments.candidate?.includes(t.id)))}</p>}{candidate&&baseline&&<ReservationPlanReview data={data} candidate={candidate} plan={reviewed??baseline} existingPlan={baseline}/>}
{!candidate&&baseline&&!baseline.ok&&<p role="alert">Existing table assignments need review: {baseline?.reason}</p>}{options.length>0?<><p>Nearest verified times and suggested tables:</p>{options.map(s=><button key={s.value} type="button" onClick={()=>onTime(s.time)}>{s.label}{seating&&s.area?' · '+s.area:''}{s.tableNames?' · '+s.tableNames:''}</button>)}</>:computed&&<p>{party<1?'Enter the party size to see fitting times and tables.':data.config.closed?'This service day is closed.':!data.configured?'Save recurring service settings first.':'No verified alternatives found for this party and room. Review the list below or another date.'}</p>}<details open><summary>Day list · {data.bookings.length} loaded parties</summary>{!data.bookings.length&&<p>No active bookings or seated parties loaded for this service window.</p>}{[...data.bookings].sort((a,b)=>(a.start??0)-(b.start??0)).map(b=><p key={b.id}><strong>{b.name} · {b.party} guests · {data.day} · {b.start==null?'Time missing':capacityClock(b.start)}</strong> · {b.live?'Seated':'Reservation'} · {b.tableIds.map(id=>data.tables.find(t=>t.id===id)?.name??id).join(' + ')||'Tables unassigned'}</p>)}</details><p>Suggestions are checked again when saving. The list includes adjacent-day parties overlapping this service window.</p></>}</section>
}

