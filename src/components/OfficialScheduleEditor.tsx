import {useEffect,useRef,useState} from 'react'
import {addDays,dateLabel,sundayWeekDays,validDay} from '../lib/calendarDates'
import {centralParts} from '../lib/reservationBlocks'
import {requiredWorkDefaults} from '../lib/requiredWorkDefaults'
import {supabase} from '../lib/supabase'
import {useWorkspaceRecovery} from '../lib/workspaceRecovery'
import {TimeInput12} from './TimeInput12'
import {WorkingPositionSelect} from './WorkingPositionSelect'
import {ScheduleBadgePreview} from './ScheduleBadgePreview'
import type {DraftCalendarShifts} from './StaffScheduleCalendar'
import {ScheduleAvailabilityPanel,scheduleWarnings,useScheduleAvailability} from './ScheduleAvailabilityPanel'
import './OfficialScheduleEditor.css'

type Shift = {
 id:string; user_id:string|null; role:string; station?:string; name?:string; close?:boolean; business_decline?:boolean; start?:string; end?:string;
 start_time?:string; end_time?:string; requires_closeout?:boolean;
 requires_quiz?:boolean; requires_disposal?:boolean; requires_tasks?:boolean;
}
type Day = {day:string;open:boolean;published:boolean;rows:Shift[]}
type Week = {days:Day[];employees:{id:string;name:string}[]}
type Draft = Record<string,{snapshot:Shift[];rows:Shift[]}>
type Saved = {draft:Draft;requestId:string}
type Preset = {label:string;shift:Omit<Shift,'id'|'user_id'>}

const workChoices=[
 ['requires_closeout','Closeout'],['requires_quiz','Quiz'],
 ['requires_disposal','Disposal form'],['requires_tasks','Task list'],
] as const
const timeOf=(value?:string)=>value?centralParts(value).time:''
const displayTime=(value:string)=>{
 const [hour,minute]=value.split(':')
 return hour&&minute?(Number(hour)%12||12)+':'+minute+(Number(hour)<12?' AM':' PM'):'—'
}
const emptyDraft:Saved={draft:{},requestId:''}
function reusableShift(shift:Omit<Shift,'id'|'user_id'>){
 return {
  ...requiredWorkDefaults(shift.role),...Object.fromEntries(workChoices
   .filter(([key])=>typeof shift[key]==='boolean').map(([key])=>[key,shift[key]])),
  role:shift.role,station:shift.station,start_time:shift.start_time??timeOf(shift.start),
  end_time:shift.end_time??timeOf(shift.end),
 }
}
function repeatShift(shift:Shift,activeEmployees:Set<string>):Shift{
 return {...reusableShift(shift),id:'manual:'+crypto.randomUUID(),
  user_id:shift.user_id&&activeEmployees.has(shift.user_id)?shift.user_id:null}
}

export function OfficialScheduleEditor({location,date,refresh,onBusy,onPublished,onDraft,selectedShift}:{
 location:string;date:string;refresh:number;onBusy:(busy:boolean)=>void;onPublished:()=>void;onDraft:(draft:DraftCalendarShifts)=>void;selectedShift:{day:string;id:string}|null
}){
 const weekStart=sundayWeekDays(date)[0]
 const [week,setWeek]=useState<Week>()
 const selected=date
 const availability=useScheduleAvailability(location,weekStart)
 const activeShift=useRef<HTMLFieldSetElement>(null)
 const [saved,setSaved]=useState<Saved>(emptyDraft)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [sourceDay,setSourceDay]=useState('')
 const [repeatDate,setRepeatDate]=useState('')
 const [presets,setPresets]=useState<Preset[]>([])
 const [preset,setPreset]=useState('')
 const [presetEmployee,setPresetEmployee]=useState('')
 const [revision,setRevision]=useState(0)
 const publishing=useRef(false)
 const recovery=useWorkspaceRecovery('weekly-schedule:'+location+':'+weekStart,saved,setSaved)
 const day=week?.days.find(item=>item.day===selected)
 const rows=day?(saved.draft[day.day]?.rows??day.rows):[]
 const pendingDays=week?.days.filter(item=>item.open&&(saved.draft[item.day]||!item.published))??[]
 const stale=week?.days.some(item=>saved.draft[item.day]&&(
   !item.open||JSON.stringify(item.rows)!==JSON.stringify(saved.draft[item.day].snapshot)))
 const changed=Object.keys(saved.draft).length>0

 useEffect(()=>{
  if(!week)return
  const names=new Map(week.employees.map(employee=>[employee.id,employee.name]))
  onDraft(Object.fromEntries(week.days.map(day=>{
   const draft=saved.draft[day.day]
   return [day.day,{edited:!!draft,open:day.open,rows:(draft?.rows??day.rows).map(shift=>{
    const start=shift.start_time??timeOf(shift.start),end=shift.end_time??timeOf(shift.end)
    return {id:shift.id,name:names.get(shift.user_id??'')||(draft?'Unassigned':shift.name||'Unassigned'),role:shift.role,
     time:displayTime(start)+' – '+(shift.end_time==null&&shift.close?'Close':shift.end_time==null&&shift.business_decline?'Business decline':displayTime(end)),
     warnings:scheduleWarnings(availability.data?.employees[shift.user_id??''],day.day,start,end)}
   })}]
  })))
 },[onDraft,saved.draft,week,availability.data])

 useEffect(()=>{
  if(selectedShift?.day!==date||!activeShift.current)return
  activeShift.current.scrollIntoView({block:'nearest'})
  activeShift.current.focus({preventScroll:true})
 },[date,selectedShift,week])

 useEffect(()=>{
  const controller=new AbortController()
  setWeek(undefined);setError('')
  void supabase.rpc('official_schedule_week',{p_location_id:location,p_week_start:weekStart})
   .abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]))
   .then(({data,error})=>{
    if(controller.signal.aborted)return
    if(error)setError(error.message)
    else setWeek(data)
   })
  return ()=>controller.abort()
 },[location,weekStart,revision,refresh])

 useEffect(()=>{
  const controller=new AbortController()
  void supabase.rpc('schedule_shift_presets',{p_location_id:location})
   .abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]))
   .then(({data,error})=>{
    if(controller.signal.aborted)return
    if(error)setError(error.message)
    else setPresets(data)
   })
  return ()=>controller.abort()
 },[location])

 function changeDay(next:Shift[]){
  if(!day?.open||!recovery.ready)return
  setSaved(previous=>({requestId:'',draft:{...previous.draft,[selected]:{
   snapshot:previous.draft[selected]?.snapshot??day.rows,rows:next,
  }}}))
 }
 function update(id:string,patch:Partial<Shift>){
  changeDay(rows.map(row=>row.id===id?{...row,...patch}:row))
 }
 function updateTime(shift:Shift,patch:{start_time?:string;end_time?:string}){
  update(shift.id,{start_time:shift.start_time??timeOf(shift.start),end_time:shift.end_time??timeOf(shift.end),...patch})
 }
 function add(){
  changeDay([...rows,{id:'manual:'+crypto.randomUUID(),user_id:null,role:'Server',
    start_time:'16:00',end_time:'22:00',...requiredWorkDefaults('Server')}])
 }
 async function withEditorAction(work:()=>Promise<void>){
  if(!week||busy||!recovery.ready)return
  setBusy(true)
  onBusy(true)
  setError('')
  setNotice('')
  try{await work()}
  catch(error){setError(String((error as Error).message??error))}
  finally{setBusy(false);onBusy(false)}
 }
 async function readWeek(source:string):Promise<Week>{
  if(source===weekStart&&week)return week
  const result=await supabase.rpc('official_schedule_week',{p_location_id:location,p_week_start:source})
   .abortSignal(AbortSignal.timeout(15000))
  if(result.error)throw result.error
  return result.data
 }
 function repeatDays(from:string,wholeWeek:boolean){
  if(!week||!validDay(from))return
  if(!window.confirm(wholeWeek?'Paste last week’s saved days over matching editable days in this draft?':'Replace the selected day’s shifts with shifts from '+dateLabel(from,true)+'?'))return
  void withEditorAction(async()=>{
   const previous=await readWeek(sundayWeekDays(from)[0])
   const employees=new Set(week.employees.map(employee=>employee.id))
   const additions:Draft={}
   for(const [index,target] of week.days.entries()){
    if(!target.open||(!wholeWeek&&target.day!==selected))continue
    const source=wholeWeek?previous.days[index]:previous.days.find(item=>item.day===from)
    if(!source||(wholeWeek&&!source.published&&!source.rows.length))continue
    const sourceRows=(sundayWeekDays(from)[0]===weekStart?saved.draft[source.day]?.rows:undefined)??source.rows
    additions[target.day]={snapshot:saved.draft[target.day]?.snapshot??target.rows,rows:sourceRows.map(shift=>repeatShift(shift,employees))}
   }
   if(!Object.keys(additions).length){setNotice('No saved shifts were found to paste.');return}
   setSaved(current=>({requestId:'',draft:{...current.draft,...additions}}))
   setNotice(wholeWeek?'Last week copied to this draft.':'Shifts copied to this day’s draft.')
  })
 }
 function copyShift(shift:Shift){
  const target=week?.days.find(item=>item.day===repeatDate&&item.open&&item.day!==selected)
  if(!week||!target)return
  const duplicate=repeatShift(shift,new Set(week.employees.map(employee=>employee.id)))
  setSaved(current=>{
   const previous=current.draft[target.day]
   return {requestId:'',draft:{...current.draft,[target.day]:{
    snapshot:previous?.snapshot??target.rows,
    rows:[...(previous?.rows??target.rows),duplicate],
   }}}
  })
  setNotice('Shift copied to '+dateLabel(target.day,true)+'.')
 }
 function addPreset(){
  const template=presets.find(item=>item.label===preset)
  if(!template||!presetEmployee)return
  changeDay([...rows,{...requiredWorkDefaults(template.shift.role),...template.shift,id:'manual:'+crypto.randomUUID(),user_id:presetEmployee}])
 }
 function savePreset(shift:Shift){
  const label=window.prompt('Name this shift preset')?.trim()
  if(!label)return
  if(presets.some(item=>item.label===label)&&!window.confirm('Replace the existing preset named '+label+'?'))return
  void withEditorAction(async()=>{
   const result=await supabase.rpc('schedule_shift_presets',{p_location_id:location,p_label:label,p_shift:reusableShift(shift)})
    .abortSignal(AbortSignal.timeout(15000))
   if(result.error)throw result.error
   setPresets(result.data)
   setPreset(label)
   setNotice('Shift preset saved.')
  })
 }
 function discard(){
  if(!window.confirm('Discard the draft and load the latest schedule?'))return
  recovery.save(emptyDraft)
  setSaved(emptyDraft)
  setRevision(value=>value+1)
 }
 async function publish(){
  if(!week||publishing.current||stale||!pendingDays.length)return
  if(!window.confirm('Publish this schedule for staff to see?'))return
  publishing.current=true
  setBusy(true);onBusy(true);setError('');setNotice('')
  const requestId=saved.requestId||crypto.randomUUID()
  const request={...saved,requestId}
  setSaved(request)
  recovery.save(request)
  const days=pendingDays.map(item=>({day:item.day,snapshot:saved.draft[item.day]?.snapshot??item.rows,
   rows:(saved.draft[item.day]?.rows??item.rows).map(shift=>({...requiredWorkDefaults(shift.role),...shift}))}))
  try{
   const result=await supabase.rpc('official_schedule_publish',{
    p_location_id:location,p_week_start:weekStart,p_request_id:requestId,p_days:days,
   }).abortSignal(AbortSignal.timeout(30000))
   if(result.error)throw result.error
   recovery.save(emptyDraft)
   setSaved(emptyDraft)
   window.dispatchEvent(new CustomEvent('crew-schedule-changed',{detail:{location}}))
   window.dispatchEvent(new Event('sales-targets-changed'))
   onPublished()
  }catch(caught){setError(String((caught as Error).message??caught))}
  finally{publishing.current=false;setBusy(false);onBusy(false)}
 }

 return <section className="official-calendar-editor" aria-label="Edit calendar shifts">
  <h3>Edit shifts · {dateLabel(date,true)}</h3>
  <p>Changes stay in a draft on this device until you publish the week.</p>
  {recovery.failed&&<p role="alert">This device couldn’t save the draft. Keep the editor open until you publish.</p>}
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {!week&&(!error?<p role="status">Loading the weekly schedule…</p>:<button type="button" onClick={()=>setRevision(v=>v+1)}>Retry</button>)}
  {week&&<fieldset className="official-week-editor" disabled={busy||!recovery.ready}>
   <legend>Shift assignments</legend>
   <div className="official-week-actions">
    <button type="button" disabled={!week.days.some(item=>item.open)} onClick={()=>repeatDays(addDays(weekStart,-7),true)}>Paste last week</button>
    {day?.open&&<>
     <label>Copy shifts from <input type="date" value={sourceDay} onChange={event=>setSourceDay(event.target.value)}/></label>
     <button type="button" disabled={!validDay(sourceDay)||sourceDay===selected} onClick={()=>repeatDays(sourceDay,false)}>Repeat day</button>
    </>}
   </div>
   <ScheduleAvailabilityPanel source={availability} employees={week.employees} date={date}/>
   {day&&!day.open&&<p>This service day is closed for schedule edits.</p>}
   {day?.open&&<>
    {presets.length>0&&<div className="official-week-actions">
     <label>Shift preset<select value={preset} onChange={event=>setPreset(event.target.value)}>
      <option value="">Choose a preset</option>{presets.map(item=><option key={item.label}>{item.label}</option>)}
     </select></label>
     <label>Employee<select value={presetEmployee} onChange={event=>setPresetEmployee(event.target.value)}>
      <option value="">Choose employee</option>{week.employees.map(employee=><option key={employee.id} value={employee.id}>{employee.name}</option>)}
     </select></label>
     <button type="button" disabled={!preset||!presetEmployee} onClick={addPreset}>Add preset shift</button>
    </div>}
    <details className="schedule-employee-list"><summary>Employee performance preview</summary>
     <ul>{week.employees.map(employee=><li key={employee.id}><ScheduleBadgePreview location={location} employee={employee}/></li>)}</ul>
    </details>
    {rows.length>0&&<label>Repeat a shift on <select value={repeatDate===selected?'':repeatDate} onChange={event=>setRepeatDate(event.target.value)}>
     <option value="">Choose a day this week</option>
     {week.days.filter(item=>item.open&&item.day!==selected).map(item=><option key={item.day} value={item.day}>{dateLabel(item.day,true)}</option>)}
    </select></label>}
    {!rows.length&&<p>No shifts on this day.</p>}
    {rows.map((shift,index)=><fieldset className="official-shift-row" key={shift.id} tabIndex={-1}
     ref={selectedShift?.day===date&&selectedShift.id===shift.id?activeShift:undefined}
     data-selected={selectedShift?.day===date&&selectedShift.id===shift.id}>
     <legend>Shift {index+1}</legend>
     <div className="official-shift-fields">
      <label>Employee<select value={shift.user_id??''} disabled={!!day.rows.find(row=>row.id===shift.id)?.user_id}
       onChange={event=>update(shift.id,{user_id:event.target.value||null})}>
       <option value="">Choose employee</option>{week.employees.map(employee=><option key={employee.id} value={employee.id}>{employee.name}</option>)}
      </select></label>
      <label>Position<WorkingPositionSelect value={shift.role} onChange={role=>update(shift.id,
       day.rows.some(row=>row.id===shift.id)?{role}:{role,...requiredWorkDefaults(role)})}/></label>
      <label>Start<TimeInput12 value={shift.start_time??timeOf(shift.start)} required onChange={event=>updateTime(shift,{start_time:event.target.value})}/></label>
      <label>End<TimeInput12 value={shift.end_time??timeOf(shift.end)} required onChange={event=>updateTime(shift,{end_time:event.target.value})}/></label>
     </div>
     {scheduleWarnings(availability.data?.employees[shift.user_id??''],date,
      shift.start_time??timeOf(shift.start),shift.end_time??timeOf(shift.end))
      .map(warning=><p key={warning} className="schedule-shift-warning">{warning}</p>)}
     <div className="official-work-choices">
      {workChoices.map(([key,label])=><label key={key}><input type="checkbox"
       checked={shift[key]??requiredWorkDefaults(shift.role)[key]}
       onChange={event=>update(shift.id,{[key]:event.target.checked})}/>{label}</label>)}
     </div>
     <div className="official-week-actions">
      <button type="button" disabled={!repeatDate||repeatDate===selected} onClick={()=>copyShift(shift)}>Repeat shift</button>
      <button type="button" onClick={()=>savePreset(shift)}>Save as preset</button>
      <button type="button" onClick={()=>changeDay(rows.filter(row=>row.id!==shift.id))}>Remove shift {index+1}</button>
     </div>
    </fieldset>)}
    <button type="button" onClick={add}>Add shift</button>
   </>}
   {stale&&<p role="alert">A draft day changed or closed. Discard the draft to load the current schedule.</p>}
   <div className="official-week-actions">
    {changed&&<button type="button" onClick={discard}>Discard draft</button>}
    <button type="button" className="primary-button" disabled={!!stale||!pendingDays.length} onClick={()=>void publish()}>
     {busy?'Publishing…':'Publish schedule'}
    </button>
   </div>
  </fieldset>}
 </section>
}
