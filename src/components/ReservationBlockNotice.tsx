import {useEffect,useState} from 'react'
import {addDays,validDay} from '../lib/calendarDates'
import {centralInstant} from '../lib/reservationBlocks'
import {capacityClock} from '../lib/reservationCapacity'
import {useReservationRevision} from '../lib/reservationSync'
import {supabase} from '../lib/supabase'
import './ReservationBlockNotice.css'

type Block={id:string;scope:string;label:string;reason:string;starts_at:string;ends_at:string}
type BlockRange={blocks:Block[];closed_days:string[]}

export function useCalendarBlocks(location:string,from:string,to:string,revision:number){
 const key=location+':'+from+':'+to
 const [loaded,setLoaded]=useState<{key:string;range?:BlockRange;error?:string}>()
 useEffect(()=>{
  if(!location||!validDay(from)||!validDay(to))return
  const controller=new AbortController()
  void Promise.resolve(supabase.rpc('reservation_calendar_blocks',{p_location_id:location,p_from:from,p_to:to})
   .abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])))
   .then(response=>{
    if(controller.signal.aborted)return
    if(response.error){setLoaded({key,error:response.error.message});return}
    setLoaded({key,range:response.data})
   })
   .catch(error=>{if(!controller.signal.aborted)setLoaded({key,error:String(error.message??error)})})
  return()=>controller.abort()
 },[location,from,to,key,revision])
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
