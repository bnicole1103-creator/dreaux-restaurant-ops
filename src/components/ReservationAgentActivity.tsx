import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import type {AgentInquiry} from '../lib/reservationAgent'
type Event={source:string;inquiry_id:string;outcome:string;reason:string;reservation_id?:string;updated_at:string}
export function ReservationAgentActivity({location,rows,revision,onOpen}:{location:string;rows:AgentInquiry[];revision:string;onOpen:(row:AgentInquiry)=>void}){
 const [events,setEvents]=useState<Event[]>([]),[error,setError]=useState('')
 useEffect(()=>{let live=true;setError('');if(!location)return;void supabase.rpc('reservation_agent_activity',{p_location:location}).abortSignal(AbortSignal.timeout(10000)).then(r=>{if(!live)return;if(r.error)setError(r.error.message);else setEvents(Array.isArray(r.data)?r.data:[])});return()=>{live=false}},[location,revision])
 const visible=events.filter(e=>e.reservation_id||rows.some(r=>r.id===e.inquiry_id&&r.source===e.source&&!['Booked','Confirmed','Closed'].includes(r.status)))
 const exceptions=visible.filter(e=>e.outcome==='Needs staff'||e.outcome.includes('needs staff')||e.outcome.includes('needs link')||e.outcome.includes('pending confirmation'))
 return <details className="card"><summary>Agent follow-up queue · {exceptions.length} need attention</summary>{error&&<p role="alert">Agent activity is unavailable. {error}</p>}{!error&&!exceptions.length&&<p>No loaded agent exceptions.</p>}{exceptions.map(e=>{const row=rows.find(r=>r.id===e.inquiry_id&&r.source===e.source);return <article className="reservation-hub-card" key={e.source+':'+e.inquiry_id}><strong>{row?.name??'Linked reservation'} · {e.outcome}</strong><p>{e.reason}</p>{e.reservation_id?<a href={'/reservations'+(row?.date?'?date='+row.date:'')}>Open reservations</a>:row?<button type="button" onClick={()=>onOpen(row)}>Review inquiry</button>:null}</article>})}</details>
}
