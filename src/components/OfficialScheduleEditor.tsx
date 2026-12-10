import {scheduleBecameOfficial} from '../lib/officialSchedule'
import {useEffect,useRef,useState} from 'react'
import {dateLabel,weekDays} from '../lib/calendarDates'
import {centralParts} from '../lib/reservationBlocks'
import {requiredWorkDefaults} from '../lib/requiredWorkDefaults'
import {supabase} from '../lib/supabase'
import {useWorkspaceRecovery} from '../lib/workspaceRecovery'
import {TaskDialog} from './TaskDialog'
import {TimeInput12} from './TimeInput12'
import {WorkingPositionSelect} from './WorkingPositionSelect'
import './OfficialScheduleEditor.css'

type Shift = {
 id:string; user_id:string|null; role:string; start?:string; end?:string;
 start_time?:string; end_time?:string; requires_closeout?:boolean;
 requires_quiz?:boolean; requires_disposal?:boolean; requires_tasks?:boolean;
}
type Day = {day:string;open:boolean;published:boolean;rows:Shift[]}
type Week = {days:Day[];official:boolean;employees:{id:string;name:string}[]}
type Draft = Record<string,{snapshot:Shift[];rows:Shift[]}>
type Saved = {draft:Draft;requestId:string}

const workChoices=[
 ['requires_closeout','Closeout'],['requires_quiz','Quiz'],
 ['requires_disposal','Disposal form'],['requires_tasks','Task list'],
] as const
const timeOf=(value?:string)=>value?centralParts(value).time:''
const emptyDraft:Saved={draft:{},requestId:''}

export function OfficialScheduleEditor({location,date,onClose,onPublished}:{
 location:string;date:string;onClose:()=>void;onPublished:()=>void
}){
 const weekStart=weekDays(date)[0]
 const [week,setWeek]=useState<Week>()
 const [selected,setSelected]=useState(date)
 const [saved,setSaved]=useState<Saved>(emptyDraft)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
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
 },[location,weekStart,revision])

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
 function discard(){
  if(!window.confirm('Discard the draft and load the latest schedule?'))return
  recovery.save(emptyDraft)
  setSaved(emptyDraft)
  setRevision(value=>value+1)
 }
 async function publish(){
  if(!week||publishing.current||stale||!pendingDays.length)return
  const action=week.official?'Publish this schedule for staff to see?':
    'Publish this schedule and make JusTini’s the official schedule for this location? Existing saved schedules will stay available and 7shifts updates will stop.'
  if(!window.confirm(action))return
  publishing.current=true
  setBusy(true);setError('')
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
   scheduleBecameOfficial(location)
   window.dispatchEvent(new CustomEvent('crew-schedule-changed',{detail:{location}}))
   window.dispatchEvent(new Event('sales-targets-changed'))
   onPublished()
  }catch(caught){setError(String((caught as Error).message??caught))}
  finally{publishing.current=false;setBusy(false)}
 }

 return <TaskDialog title="Build weekly schedule" busy={busy} onClose={onClose}>
  <p><strong>{dateLabel(weekStart,true)} – {dateLabel(weekDays(date)[6],true)}</strong> · Central time</p>
  <p>Changes stay in a draft on this device until you publish. Publish includes every open day with edits or no saved app roster.</p>
  {recovery.failed&&<p role="alert">This device couldn’t save the draft. Keep the editor open until you publish.</p>}
  {error&&<p role="alert">{error}</p>}
  {!week&&(!error?<p role="status">Loading the weekly schedule…</p>:<button type="button" onClick={()=>setRevision(v=>v+1)}>Retry</button>)}
  {week&&<fieldset className="official-week-editor" disabled={busy||!recovery.ready}>
   <legend>Shift assignments</legend>
   <div className="official-week-days" aria-label="Choose service day">
    {week.days.map(item=><button key={item.day} type="button" aria-pressed={item.day===selected} onClick={()=>setSelected(item.day)}>
     {dateLabel(item.day,true)}<small>{saved.draft[item.day]?'Draft':item.open?item.rows.length+' shifts':'Past'}</small>
    </button>)}
   </div>
   {day&&!day.open&&<p>This service day is closed for schedule edits.</p>}
   {day?.open&&<>
    {!rows.length&&<p>No shifts on this day.</p>}
    {rows.map((shift,index)=><fieldset className="official-shift-row" key={shift.id}>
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
     <div className="official-work-choices">
      {workChoices.map(([key,label])=><label key={key}><input type="checkbox"
       checked={shift[key]??requiredWorkDefaults(shift.role)[key]}
       onChange={event=>update(shift.id,{[key]:event.target.checked})}/>{label}</label>)}
     </div>
     <button type="button" onClick={()=>changeDay(rows.filter(row=>row.id!==shift.id))}>Remove shift {index+1}</button>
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
 </TaskDialog>
}
