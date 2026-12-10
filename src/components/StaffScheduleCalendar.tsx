import {useEffect,useState,type ReactNode} from 'react'
import {addDays,calendarToday,dateLabel,monthDays,shiftClock,sundayWeekDays} from '../lib/calendarDates'
import {supabase} from '../lib/supabase'
import type {CalendarShift} from './CalendarData'
import './StaffScheduleCalendar.css'

type Coverage = {id:string;day:string;status:string;note:string;original_name:string;cover_name:string}
type Day = {crew:CalendarShift[];synced:boolean;error:string|null}
type GridShift={id:string;name:string;role:string;time:string;warnings?:string[]}
export type DraftCalendarShifts=Record<string,{rows:GridShift[];edited:boolean;open:boolean}>
type Calendar = {days:Record<string,Day>;requests:Coverage[]}
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const requestStatus:Record<string,string>={approved:'Approved',rejected:'Denied',pending:'Pending',cancelled:'Cancelled'}
const monthLabel=new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'})
const errorMessage=(error:unknown)=>String((error as {message?:string})?.message??error)
const monthEnd=(day:string,step:number)=>{
 const target=new Date(day.slice(0,7)+'-01T12:00:00Z')
 target.setUTCMonth(target.getUTCMonth()+step)
 return target.toISOString().slice(0,10)
}

export function StaffScheduleCalendar({location,date,editing,disabled,refresh,importsPaused,canReview,draftShifts,onSelect,onReview,onEditShift,children}:{
 location:string;date:string;editing:boolean;disabled:boolean;refresh:number;importsPaused:boolean;canReview:boolean
 draftShifts:DraftCalendarShifts
 onSelect:(day:string)=>void;onReview:()=>void;onEditShift:(day:string,id:string)=>void;children?:ReactNode
}){
 const [browseMode,setMode]=useState<'week'|'month'>('week')
 const mode=editing?'week':browseMode
 const [calendar,setCalendar]=useState<Calendar>()
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [busy,setBusy]=useState(false)
 const month=monthDays(date.slice(0,7))
 const days=mode==='week'?sundayWeekDays(date):month.grid
 const from=days[0],through=days[days.length-1]
 const selectedRequests=calendar?.requests.filter(request=>request.day===date)??[]
 const selectedShifts=calendar?.days[date]?.crew??[]
 const earlier=mode==='week'?addDays(date,-7):monthEnd(date,-1)
 const later=mode==='week'?addDays(date,7):monthEnd(date,1)
 const locked=disabled||busy
 const withinRange=(target:string)=>{
  const grid=mode==='week'?sundayWeekDays(target):monthDays(target.slice(0,7)).grid
  const today=calendarToday()
  return grid[0]>=addDays(today,-365)&&grid[grid.length-1]<=addDays(today,365)
 }

 useEffect(()=>{
  const controller=new AbortController()
  setCalendar(undefined)
  setError('')
  void supabase.rpc('staff_schedule_calendar',{p_location_id:location,p_from:from,p_through:through})
   .abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]))
   .then(({data,error})=>{
    if(controller.signal.aborted)return
    if(error)setError(error.message)
    else setCalendar(data)
   })
  return ()=>controller.abort()
 },[location,from,through,refresh])

 async function review(request:Coverage,approve:boolean){
  if(!window.confirm(approve?'Approve this coverage request and transfer remaining assignments?':'Deny this coverage request?'))return
  setBusy(true)
  setError('')
  setNotice('')
  try{
   const result=await supabase.rpc('crew_coverage_review',{
    p_location_id:location,p_id:request.id,p_decision:approve?'approve':'reject',
   }).abortSignal(AbortSignal.timeout(25000))
   if(result.error)throw result.error
   setNotice(approve?'Coverage approved.':'Coverage denied.')
   onReview()
  }catch(error){setError(errorMessage(error))}
  finally{setBusy(false)}
 }

 return <section className="staff-calendar" aria-label="Staff schedule calendar"
  data-design-block="schedule.week" data-layout-item="true" data-layout-label="Staff schedule calendar">
  <header className="staff-calendar-header">
   <h2>{mode==='week'?dateLabel(from,true)+' – '+dateLabel(through,true):monthLabel.format(new Date(month.first+'T12:00:00Z'))}</h2>
   <div className="staff-calendar-actions">
    <button type="button" aria-pressed={mode==='week'} disabled={locked} onClick={()=>setMode('week')}>Week</button>
    <button type="button" aria-pressed={mode==='month'} disabled={locked||editing} onClick={()=>setMode('month')}>Month</button>
    <button type="button" aria-label={'Previous '+mode} disabled={locked||!withinRange(earlier)} onClick={()=>onSelect(earlier)}>←</button>
    <button type="button" aria-label={'Next '+mode} disabled={locked||!withinRange(later)} onClick={()=>onSelect(later)}>→</button>
    <button type="button" disabled={locked} onClick={()=>onSelect(calendarToday())}>Today</button>
   </div>
  </header>
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  <div className="staff-calendar-scroll" tabIndex={0} aria-label="Calendar days from Sunday to Saturday">
   <div className="staff-calendar-grid" data-view={mode}>
    {weekdays.map(label=><strong className="staff-calendar-weekday" key={label} aria-label={label}>{label.slice(0,3)}</strong>)}
    {days.map(day=>{
     const draft=draftShifts[day]
     const shifts:GridShift[]=draft?.rows??(calendar?.days[day]?.crew??[]).map(shift=>({
      id:shift.id,name:shift.name,role:[shift.role,shift.station].filter(Boolean).join(' · '),
      time:shiftClock(shift.start)+' – '+(shift.close?'Close':shift.business_decline?'Business decline':shiftClock(shift.end)),
     }))
     const requests=calendar?.requests.filter(request=>request.day===day)??[]
     const visibleShifts=mode==='week'?shifts.slice(0,4):shifts.slice(0,2)
     const displayShift=(shift:GridShift)=><li key={shift.id}>
      {editing&&draft?.open?<button type="button" className="staff-calendar-shift" disabled={locked}
       aria-label={'Edit '+shift.name+' · '+shift.role+' · '+dateLabel(day,true)+' · '+shift.time+(shift.warnings?.length?' · '+shift.warnings.join(', '):'')}
       onClick={()=>onEditShift(day,shift.id)}><strong>{shift.name}</strong><small>{shift.role}</small><small>{shift.time}</small>
       {shift.warnings?.map(warning=><span className="staff-calendar-status" key={warning}>{warning}</span>)}
      </button>:<><strong>{shift.name}</strong>{mode==='week'&&<small>{shift.role}</small>}<small>{shift.time}</small></>}
     </li>
     return <article key={day} className="staff-calendar-day" data-selected={day===date} data-outside={mode==='month'&&!day.startsWith(date.slice(0,7))}>
      <button type="button" className="staff-calendar-date" aria-label={dateLabel(day)} aria-pressed={day===date} disabled={locked} onClick={()=>onSelect(day)}>
       {mode==='week'?dateLabel(day,true).split(', ')[1]:Number(day.slice(-2))}
      </button>
      {visibleShifts.length>0&&<ul>{visibleShifts.map(displayShift)}</ul>}
      {shifts.length>visibleShifts.length&&<details><summary>+{shifts.length-visibleShifts.length} more</summary>
       <ul>{shifts.slice(visibleShifts.length).map(displayShift)}</ul>
      </details>}
      {draft?.edited&&<small>Draft</small>}
      {shifts.length===0&&<small>{draft?'No shifts':!calendar?(error?'Unavailable':'Loading…'):calendar.days[day]?.error?'Unavailable':calendar.days[day]?.synced?'Off':importsPaused?'Unpublished':'Not synced'}</small>}
      {Object.entries(requestStatus).map(([status,label])=>{
       const count=requests.filter(request=>request.status===status).length
       return count>0&&<span key={status} className="staff-calendar-status" data-status={status}>{label} · {count}</span>
      })}
     </article>
    })}
   </div>
  </div>
  {children}
  {mode==='month'&&!editing&&selectedShifts.length>0&&<details className="staff-calendar-selected-shifts" open>
   <summary>Shifts · {dateLabel(date,true)}</summary>
   <ul>{selectedShifts.map(shift=><li key={shift.id}>
    <strong>{shift.name}</strong>{' · '}{shift.role}{' · '}{shiftClock(shift.start)} – {shift.close?'Close':shift.business_decline?'Business decline':shiftClock(shift.end)}
   </li>)}</ul>
  </details>}
  {selectedRequests.length>0&&<section className="staff-calendar-requests" aria-label="Coverage requests">
   <h3>Coverage requests · {dateLabel(date,true)}</h3>
   {selectedRequests.map(request=><article key={request.id}>
    <strong>{request.cover_name} covers {request.original_name}</strong>{' '}
    <span className="staff-calendar-status" data-status={request.status}>{requestStatus[request.status]??request.status}</span>
    {request.note&&<p>{request.note}</p>}
    {canReview&&request.status==='pending'&&<div className="staff-calendar-actions">
     <button type="button" disabled={locked} onClick={()=>void review(request,true)}>Approve</button>
     <button type="button" disabled={locked} onClick={()=>void review(request,false)}>Deny</button>
    </div>}
   </article>)}
  </section>}
  <p className="crew-meta">Central time{editing?' · Select a day to edit its shifts.':' · Select a day to see its coverage requests.'}</p>
 </section>
}
