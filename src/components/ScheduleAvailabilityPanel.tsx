import {useEffect,useState} from 'react'
import {addDays,dateLabel} from '../lib/calendarDates'
import {supabase} from '../lib/supabase'
import {approvedTimeOffConflicts,type AvailabilityImport,type EmployeeAvailability,type Window} from '../../supabase/functions/schedule-availability/availability'

const displayClock=(clock:string)=>{
 const [hour,minute]=clock.split(':').map(Number)
 return (hour%12||12)+':'+String(minute).padStart(2,'0')+(hour<12?' AM':' PM')
}
function displayWindow(window:Window){
 return window.start&&window.end?displayClock(window.start)+' – '+displayClock(window.end):''
}
export function timeOffForDay(employee:EmployeeAvailability|undefined,day:string){
 return employee?.timeOff.filter(request=>request.from<=day&&(
  request.through>=day||!!request.window.start&&!!request.window.end&&request.window.end<request.window.start&&addDays(request.through,1)===day
 ))??[]
}
export function scheduleWarnings(employee:EmployeeAvailability|undefined,day:string,start:string,end:string){
 if(!employee)return []
 const warnings:string[]=[]
 if(approvedTimeOffConflicts(employee.timeOff,day,start||null,end||null).length)warnings.push('Approved time-off conflict')
 const dayRequests=timeOffForDay(employee,day)
 if(dayRequests.some(request=>request.status==='pending'))warnings.push('Pending time-off request')
 if(dayRequests.some(request=>request.status==='approved'&&request.partial&&(!request.window.start||!request.window.end))){
  warnings.push('Check approved time-off hours')
 }
 const availability=employee.availability.filter(entry=>entry.day===day&&entry.status==='approved')
 if(availability.some(entry=>entry.kind==='unavailable'&&!entry.window.start&&!entry.window.end))warnings.push('Marked unavailable')
 return warnings
}
export function useScheduleAvailability(location:string,week:string){
 const [snapshot,setSnapshot]=useState<{location:string;week:string;data:AvailabilityImport}>()
 const [revision,setRevision]=useState(0)
 const [loading,setLoading]=useState(true)
 const [error,setError]=useState('')
 useEffect(()=>{
  const controller=new AbortController()
  setLoading(true)
  setError('')
  void (async()=>{
   try{
    const {data,error}=await supabase.functions.invoke<AvailabilityImport>('schedule-availability',{
     body:{location_id:location,from:week},
     signal:AbortSignal.any([controller.signal,AbortSignal.timeout(32000)]),
    })
    if(error){
     const context=error.context
     const body=context instanceof Response?await context.json().catch(()=>null):null
     throw Error(body?.error||'Could not load availability and time off from 7shifts.')
    }
    if(!data?.employees)throw Error('7shifts scheduling information was unavailable.')
    if(!controller.signal.aborted)setSnapshot({location,week,data})
   }catch(error){
    if(!controller.signal.aborted){setError(error instanceof Error?error.message:'Could not load 7shifts.')}
   }finally{
    if(!controller.signal.aborted)setLoading(false)
   }
  })()
  return ()=>controller.abort()
 },[location,week,revision])
 const data=snapshot?.location===location&&snapshot.week===week?snapshot.data:undefined
 return {data,loading,error,refresh:()=>setRevision(value=>value+1)}
}

export function ScheduleAvailabilityPanel({source,employees,date}:{
 source:ReturnType<typeof useScheduleAvailability>;employees:{id:string;name:string}[];date:string
}){
 const imported=source.data
 return <details className="schedule-availability-panel">
  <summary>7shifts availability & time off · {dateLabel(date,true)}</summary>
  <button type="button" disabled={source.loading} onClick={source.refresh}>Refresh from 7shifts</button>
  {source.loading&&<p role="status">Loading 7shifts details…</p>}
  {source.error&&<p role="alert">{source.error}{imported?' Showing the previous import.':''}</p>}
  {imported?.warnings.map(warning=><p role="alert" key={warning}>{warning}</p>)}
  {imported&&<>
   <small>Imported {new Date(imported.importedAt).toLocaleString('en-US',{timeZone:'America/Chicago'})} CT</small>
   <ul className="schedule-availability-people">{employees.map(person=>{
    const employee=imported.employees[person.id]
    const availability=employee?.availability.filter(entry=>entry.day===date)??[]
    const requests=timeOffForDay(employee,date)
    return <li key={person.id}><strong>{person.name}</strong>
     {!employee?<small>7shifts profile link needed.</small>:<>
      {availability.map(entry=><small key={entry.status}>
       {entry.status==='pending'?'Pending availability':entry.kind==='available'?'Available':entry.kind==='unavailable'?'Unavailable':'Saved availability'}
       {displayWindow(entry.window)&&' · '+displayWindow(entry.window)}
      </small>)}
      {requests.map(request=><small key={request.id} data-status={request.status}>
       {request.status==='approved'?'Approved time off':'Pending time-off request'} · {displayWindow(request.window)||(request.partial?'Hours unavailable':'All day')}
      </small>)}
      {!availability.length&&!requests.length&&<small>{imported.warnings.length?'No details from the records returned.':'No availability or time-off entries for this day.'}</small>}
     </>}
    </li>
   })}</ul>
  </>}
 </details>
}
