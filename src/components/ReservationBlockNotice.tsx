import {useEffect,useState} from 'react'
import {readAvailability} from '../lib/availabilityRead'
import {addDays,validDay} from '../lib/calendarDates'
import {centralInstant} from '../lib/reservationBlocks'
import {capacityClock} from '../lib/reservationCapacity'
import {useReservationRevision} from '../lib/reservationSync'
import {supabase} from '../lib/supabase'
import './ReservationBlockNotice.css'

type Block={id:string;scope:string;label:string;reason:string;starts_at:string;ends_at:string}
type BlockRange={blocks:Block[];closed_days:string[]}
const pendingBlocks=new Map<string,Promise<BlockRange>>()
function loadBlocks(location:string,from:string,to:string,key:string){
 const existing=pendingBlocks.get(key)
 if(existing)return existing
 const request=readAvailability(signal=>supabase.rpc('reservation_calendar_blocks',{p_location_id:location,p_from:from,p_to:to}).abortSignal(signal))
  .then(value=>{
   if(!value||!Array.isArray(value.blocks)||!Array.isArray(value.closed_days))throw Error('Booking blocks could not be verified.')
   return value as BlockRange
  }).finally(()=>pendingBlocks.delete(key))
 pendingBlocks.set(key,request)
 return request
}

export function useCalendarBlocks(location:string,from:string,to:string,revision:number){
 const scope=location+':'+from+':'+to
 const key=scope+':'+revision
 const [loaded,setLoaded]=useState<{key:string;range?:BlockRange;error?:string}>()
 useEffect(()=>{
  if(!location||!validDay(from)||!validDay(to))return
  let active=true
  // Focus/realtime refreshes share the in-flight read instead of aborting it.
  void loadBlocks(location,from,to,scope)
   .then(range=>{if(active)setLoaded({key,range})})
   .catch(()=>{if(active)setLoaded({key,error:'Unable to verify booking blocks. Refresh to retry.'})})
  return()=>{active=false}
 },[location,from,to,key,scope])
 return loaded?.key===key?loaded:undefined
}

export function ReservationBlockNotice({day,range,compact=false}:{day:string;range?:BlockRange;compact?:boolean}){
 if(!validDay(day)||!range)return null
 const start=Date.parse(centralInstant(day,'00:00'))
 const end=Date.parse(centralInstant(addDays(day,1),'00:00'))
 const closed=range.closed_days.includes(day)
 const blocks=range.blocks.map(block=>({...block,start:Date.parse(block.starts_at),end:Date.parse(block.ends_at)}))
  .filter(block=>block.start<end&&block.end>start)
 if(!closed&&!blocks.length)return null
 const label=(block:typeof blocks[number])=>block.start<=start&&block.end>=end?'All day':
  (block.start<=start?'12:00 AM':capacityClock(block.start/60000))+' – '+
  (block.end>=end?'Midnight':capacityClock(block.end/60000))
 if(compact){
  const first=blocks[0],remaining=blocks.length-(closed?0:1)
  return <div className="calendar-block-chip" title={[closed?'Closed for reservations':'',...blocks.map(block=>block.label+' blocked · '+label(block))].filter(Boolean).join(' / ')}>
   <strong>{closed?'Closed':'Blocked'}</strong>
   {!closed&&first&&<span>{label(first)}</span>}
   {remaining>0&&<span>+{remaining}</span>}
  </div>
 }
 return <aside className="reservation-block-notice" aria-label="Booking blocks">
  <strong>{closed?'Closed for reservations':'Booking blocks · Central time'}</strong>
  {blocks.length>0&&<ul>{blocks.map(block=><li key={block.id}><strong>{label(block)}</strong> · {block.label} · {block.reason}</li>)}</ul>}
 </aside>
}

export function ReservationDateBlocks({location,day}:{location:string;day:string}){
 const revision=useReservationRevision(location)
 const loaded=useCalendarBlocks(location,day,day,revision)
 return <>{loaded?.error&&<p role="status">Booking blocks could not load. {loaded.error}</p>}
  <ReservationBlockNotice day={day} range={loaded?.range}/>
 </>
}

