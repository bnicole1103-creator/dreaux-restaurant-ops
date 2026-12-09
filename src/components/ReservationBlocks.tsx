import {time12} from '../lib/time12'
import {notifyReservationsChanged} from '../lib/reservationSync'
import {useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {TimeInput12} from './TimeInput12'
import {centralInstant,centralParts} from '../lib/reservationBlocks'
import type {CapacityData,CapacityBlock} from '../lib/reservationCapacity'
type BlockValues=Record<string,unknown>
type BlockRequest={p_location_id:string;p_id:string|null;p_version:number;p_values:BlockValues;p_remove:boolean}
type OverlapReview={token:string;count:number;bookings:{id:string;name:string;date:string;time:string;party:number}[]}

export function ReservationBlocks({data,location,onSaved}:{data:CapacityData;location:string;onSaved:()=>void}){
 const [editing,setEditing]=useState<CapacityBlock|null>(null),[scope,setScope]=useState('day'),[startDate,setStartDate]=useState(data.day),[endDate,setEndDate]=useState(()=>{const d=new Date(data.day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10)}),[start,setStart]=useState('00:00'),[end,setEnd]=useState('00:00'),[room,setRoom]=useState(''),[section,setSection]=useState(''),[tables,setTables]=useState<string[]>([]),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const [review,setReview]=useState<{request:BlockRequest;overlap:OverlapReview}|null>(null)
 const saving=useRef(false)
 const rooms=[...new Map(data.tables.map(t=>[t.room,t.roomName])).entries()]
 function edit(b:CapacityBlock){setEditing(b);setScope(b.scope);const a=centralParts(b.starts_at),z=centralParts(b.ends_at);setStartDate(a.date);setStart(a.time);setEndDate(z.date);setEnd(z.time);setRoom(b.room_id??'');setSection(b.section_id??'');setTables(b.tableIds);setReason(b.reason);setError('')}
 async function submit(request:BlockRequest){
  if(saving.current)return
  saving.current=true
  setBusy(true);setError('')
  try{
   const result=await supabase.rpc('reservation_block_save',request)
   if(result.error?.code==='PBR01'){
    const overlap=JSON.parse(result.error.details) as OverlapReview
    setReview({request,overlap})
    return
   }
   if(result.error)throw result.error
   setReview(null);setEditing(null);setReason('')
   notifyReservationsChanged();onSaved()
  }catch(e){setError(String((e as Error).message??e))}
  finally{saving.current=false;setBusy(false)}
 }
 function save(remove=false,b=editing){
  if(busy||review)return
  if(remove&&!window.confirm('Remove this block and make its tables available again?'))return
  try{
   const values=remove?{}:{scope,starts_at:centralInstant(startDate,start),ends_at:centralInstant(endDate,end),room_id:room||null,section_id:section||null,table_ids:tables,reason}
   void submit({p_location_id:location,p_id:b?.id??null,p_version:b?.version??0,p_values:values,p_remove:remove})
  }catch(e){setError(String((e as Error).message??e))}
 }

 return <details className="reservation-blocks"><summary>Block days, rooms, sections or tables</summary><p>Blocks reduce availability for their exact dates and times. Review and confirm any overlapping reservations. They stay booked. An active seating conflict must be cleared first. Section blocks keep the tables selected when the block is saved.</p>{error&&<p role="alert">{error}</p>}{review&&<section role="alert" aria-label="Review overlapping bookings">
 <h3>{review.overlap.count} overlapping {review.overlap.count===1?'reservation':'reservations'}</h3>
 <p>Save this block and keep the existing bookings? Review seating for these parties before they arrive.</p>
 <ul>{review.overlap.bookings.map(booking=><li key={booking.id}>{booking.name} · {booking.date} at {time12(booking.time)} · {booking.party} guests</li>)}</ul>
 {review.overlap.count>review.overlap.bookings.length&&<p>Showing the first {review.overlap.bookings.length} bookings.</p>}
 <button type="button" className="primary-button" disabled={busy} onClick={()=>void submit({...review.request,p_values:{...review.request.p_values,confirmed_overlap:review.overlap.token}})}>Confirm block and keep bookings</button>
 <button type="button" disabled={busy} onClick={()=>{setReview(null);setError('')}}>Back to block</button>
 </section>}{data.canManage&&<fieldset disabled={busy||!!review}><legend>{editing?'Edit block':'Add block'}</legend><div className="capacity-fields"><label>Block<select value={scope} onChange={e=>setScope(e.target.value)}><option value="day">Whole restaurant / day</option><option value="room">Room</option><option value="section">Section</option><option value="table">Selected tables</option></select></label><label>Start date<input type="date" required value={startDate} onChange={e=>setStartDate(e.target.value)}/></label><label>Start time<TimeInput12 value={start} onChange={e=>setStart(e.target.value)}/></label><label>End date<input type="date" required value={endDate} onChange={e=>setEndDate(e.target.value)}/></label><label>End time<TimeInput12 value={end} onChange={e=>setEnd(e.target.value)}/></label></div><button type="button" onClick={()=>{setStart('00:00');setEnd('00:00');const d=new Date(startDate+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1);setEndDate(d.toISOString().slice(0,10))}}>Use full start day</button>{scope==='room'&&<label>Room<select value={room} onChange={e=>setRoom(e.target.value)}><option value="">Choose room</option>{rooms.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}{scope==='section'&&<label>Section<select value={section} onChange={e=>setSection(e.target.value)}><option value="">Choose section</option>{data.sections?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}{scope==='table'&&<div className="capacity-table-options">{data.tables.map(t=><button type="button" key={t.id} aria-pressed={tables.includes(t.id)} onClick={()=>setTables(v=>v.includes(t.id)?v.filter(id=>id!==t.id):[...v,t.id])}>{t.roomName} · {t.name}</button>)}</div>}<label>Reason<input maxLength={500} required value={reason} onChange={e=>setReason(e.target.value)} placeholder="Private event, maintenance, staffing…"/></label><button type="button" className="primary-button" disabled={!reason.trim()||scope==='room'&&!room||scope==='section'&&!section||scope==='table'&&!tables.length} onClick={()=>void save()}>{busy?'Saving…':editing?'Save block changes':'Add block'}</button>{editing&&<button type="button" onClick={()=>{setEditing(null);setReason('')}}>Cancel editing</button>}</fieldset>}{!data.canManage&&<p>Management can add or change blocks.</p>}<ul>{data.blocks?.map(b=><li key={b.id}><strong>{b.reason} · {b.scope==='day'?'Whole restaurant':b.scope}</strong><p>{new Date(b.starts_at).toLocaleString('en-US',{timeZone:'America/Chicago',hour12:true})} – {new Date(b.ends_at).toLocaleString('en-US',{timeZone:'America/Chicago',hour12:true})} CT</p>{data.canManage&&<><button type="button" disabled={busy||!!review} onClick={()=>edit(b)}>Edit block</button><button type="button" disabled={busy||!!review} onClick={()=>void save(true,b)}>Remove block</button></>}</li>)}</ul>{!data.blocks?.length&&<p>No timed blocks overlap this service window.</p>}</details>
}
