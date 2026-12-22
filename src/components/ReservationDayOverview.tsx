import {CalendarReservationActions} from './CalendarReservationActions'
import {ReservationLinkContact} from './ReservationLinkContact'
import {TaskDialog} from './TaskDialog'
import {useAppAccess} from './AppAccess'
import {ReservationDateBlocks} from './ReservationBlockNotice'
import { useEffect, useMemo, useState } from 'react'
import { capacityClock, type CapacityData } from '../lib/reservationCapacity'
import { inquiryReservationFields } from '../lib/inquiryReservationFields'
import type {inquiryAvailability} from '../lib/inquiryAvailability'
import { supabase } from '../lib/supabase'
import { time12 } from '../lib/time12'
import type { InquiryReservationSource } from './InquiryReservationDialog'
import './ReservationDayOverview.css'

const serviceDate = new Intl.DateTimeFormat('en-US',{timeZone:'UTC',weekday:'long',month:'long',day:'numeric'})

export function ReservationDayOverview({data,inquiry,onBooking}:{data:CapacityData;inquiry?:InquiryReservationSource;onBooking?:(id:string)=>void}) {
 const [result,setResult]=useState<{
  data:CapacityData;inquiry:InquiryReservationSource;availability?:ReturnType<typeof inquiryAvailability>;error?:boolean
 }|null>(null)
 useEffect(()=>{
  if(!inquiry)return
  let worker:Worker
  try{
   worker=new Worker(new URL('../lib/inquiryAvailability.worker.ts',import.meta.url),{type:'module'})
  }catch{
   setResult({data,inquiry,error:true})
   return
  }
  const finish=(outcome:{availability?:ReturnType<typeof inquiryAvailability>;error?:boolean})=>{
   clearTimeout(timeout)
   worker.terminate()
   setResult({data,inquiry,...outcome})
  }
  const timeout=window.setTimeout(()=>finish({error:true}),10000)
  worker.onmessage=event=>finish(event.data)
  worker.onerror=()=>finish({error:true})
  worker.postMessage({day:data,inquiry})
  return()=>{clearTimeout(timeout);worker.terminate()}
 },[data,inquiry])
 const current=result?.data===data&&result.inquiry===inquiry?result:null
 const availability=current?.availability
 const arrivals=useMemo(()=>{
  const groups=new Map<number|null,typeof data.bookings>()
  const sorted=[...data.bookings].sort((a,b)=>(a.start??Infinity)-(b.start??Infinity)||String(a.name??'').localeCompare(String(b.name??'')))
  for(const booking of sorted){
   const minute=booking.start==null?null:Math.floor(booking.start)
   const at=groups.get(minute)??[]
   at.push(booking)
   groups.set(minute,at)
  }
  return [...groups]
 },[data.bookings])
 const guests=data.bookings.reduce((total,row)=>total+(Number(row.party)||0),0)
 const tables=new Map(data.tables.map(table=>[table.id,table]))
 return <section className="reservation-day-overview" aria-label="Day bookings and availability">
  <h3>{serviceDate.format(new Date(data.day+'T12:00:00Z'))}</h3>
  <p><strong>{data.bookings.length} {data.bookings.length===1?'party':'parties'} · {guests} guests</strong>{data.configured&&!data.config.closed&&<> · {capacityClock(data.open)}–{capacityClock(data.close)} Central</>}</p>
  {!data.configured&&<p role="status">Service settings are needed to verify availability.</p>}
  {data.configured&&data.config.closed&&<p role="status">Closed for reservations.</p>}
  {inquiry&&!current&&<p role="status">Checking requested times…</p>}
  {current?.error&&<p role="status">Availability could not be verified. Review the bookings below or refresh availability.</p>}
  {availability&&<div className="reservation-day-availability">
   {!!availability.requested.length&&<><h4>Requested times</h4><ul>{availability.requested.map(row=><li key={row.time}><strong>{time12(row.time)}</strong> · {row.label}</li>)}</ul></>}
   <h4>{availability.requested.length?'Nearby available times':'Available times'}</h4>
   {availability.alternatives.length?<ul>{availability.alternatives.map(row=><li key={row.minute}><strong>{capacityClock(row.minute)}</strong> · {row.area}</li>)}</ul>
    :<p>{availability.verified?'No other arrival times verified.':'Staff review needed before availability can be verified.'}</p>}
  </div>}
  <h4>Bookings by arrival time</h4>
  {arrivals.length?<ol className="reservation-day-arrivals">{arrivals.map(([minute,bookings])=><li key={minute??'unset'}>
   <div className="reservation-day-time"><strong>{minute===null?'Time pending':capacityClock(minute)}</strong><span>{bookings.reduce((total,row)=>total+(Number(row.party)||0),0)} guests</span></div>
   <ul>{bookings.map(row=>{
    const assigned=row.tableIds.flatMap(id=>tables.get(id)??[])
    const room=assigned[0]?.roomName || row.room
    return <li key={row.id}>{onBooking&&!row.live?<button type="button" className="reservation-day-booking-link" onClick={()=>onBooking(row.id)} aria-label={'View reservation for '+row.name}><strong>{row.name}</strong></button>:<strong>{row.name}</strong>} · {row.party??'?'} guests{row.live?' · Seated':''}
     <small>{room?room+' · ':''}{assigned.length?assigned.map(table=>table.name).join(', '):'Tables pending'}</small>
    </li>
   })}</ul>
  </li>)}</ol>:<p>No active bookings or seated parties are listed for this service window.</p>}
 </section>
}

export function InquiryDayOverview({location,inquiry}:{location:string;inquiry:InquiryReservationSource}){
 const date=inquiryReservationFields(inquiry).date
 const canView=useAppAccess().can('floor','reservations')
 const [bookingId,setBookingId]=useState<string|null>(null)
 const [data,setData]=useState<CapacityData|null>(null)
 const [error,setError]=useState('')
 const [loading,setLoading]=useState(false)
 const [revision,setRevision]=useState(0)
 useEffect(()=>{
  if(!location||!date)return
  const controller=new AbortController()
  setLoading(true)
  setError('')
  void Promise.resolve(supabase.rpc('reservation_capacity_load',{p_location_id:location,p_day:date})
   .abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]))).then(result=>{
    if(controller.signal.aborted)return
    if(result.error)throw result.error
    if(result.data?.day!==date)throw Error('Availability returned a different date.')
    setData(result.data)
   }).catch(caught=>{
    if(!controller.signal.aborted)setError(String(caught.message??caught))
   }).finally(()=>{if(!controller.signal.aborted)setLoading(false)})
  return()=>controller.abort()
 },[location,date,revision])
 if(!date)return <p>Add a requested date to see bookings and availability.</p>
 return <section className="reservation-day-inquiry">
  <div className="reservation-day-heading"><h3>Bookings & availability</h3><button type="button" disabled={loading||!location} onClick={()=>setRevision(value=>value+1)}>{loading?'Checking…':'Refresh availability'}</button></div>
  <ReservationDateBlocks location={location} day={date}/>
  {error&&<p role="alert">Availability could not refresh. {data?.day===date?'Showing the last loaded day. ':''}{error}</p>}
  {data?.day===date&&<ReservationDayOverview data={data} inquiry={inquiry} onBooking={canView?setBookingId:undefined}/>}
  {bookingId&&canView&&<OverviewBookingDetails key={location+bookingId} location={location} id={bookingId} onClose={()=>setBookingId(null)} onSaved={()=>{setBookingId(null);setRevision(value=>value+1)}}/>}
 </section>
}

function OverviewBookingDetails({location,id,onClose,onSaved}:{location:string;id:string;onClose:()=>void;onSaved:()=>void}){
 const [booking,setBooking]=useState<{guest_name:string;reservation_date:string;reservation_time:string|null;party_size:number;notes:string|null;status:string}|null>(null)
 const [editing,setEditing]=useState(false)
 const [error,setError]=useState('')
 useEffect(()=>{
  const controller=new AbortController()
  void Promise.resolve(supabase.from('reservations').select('guest_name,reservation_date,reservation_time,party_size,notes,status')
   .eq('location_id',location).eq('id',id).abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])).single())
   .then(result=>{if(controller.signal.aborted)return;if(result.error)throw result.error;setBooking(result.data)})
   .catch(error=>{if(!controller.signal.aborted)setError(String(error.message??error))})
  return()=>controller.abort()
 },[location,id])
 return <TaskDialog title="Reservation details" busy={editing} onClose={onClose}>
  {error?<p role="alert">{error}</p>:booking?<><h3>{booking.guest_name}</h3>
   <p>{booking.reservation_date} · {time12(booking.reservation_time)||'Time pending'} · {booking.party_size} guests</p>
   {booking.notes&&<p style={{whiteSpace:'pre-wrap'}}>{booking.notes}</p>}
   <ReservationLinkContact location={location} reservationId={id} time={booking.reservation_time}/>
   {!['seated','completed','cancelled','canceled','no_show','removed','departed'].includes(booking.status?.toLowerCase())&&
    <CalendarReservationActions location={location} id={id} date={booking.reservation_date} accessPage="floor" disabled={false} onEditing={setEditing} onSaved={onSaved}/>}
  </>:<p role="status">Loading reservation…</p>}
 </TaskDialog>
}
