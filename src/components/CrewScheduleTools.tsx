import {quickTaskRecipientMatches,taskAssignmentPriority} from '../lib/quickTaskPlan'
import {requiredWorkDefaults} from '../lib/requiredWorkDefaults'
import { useWorkspaceRecovery } from '../lib/workspaceRecovery'
import {workingPositionKey} from '../lib/workingPositions'
import { WorkingPositionSelect } from './WorkingPositionSelect'
import {RosterTaskPicker,useRosterTaskCatalog} from './RosterTaskPicker'
import {usePrepareWorkStatus} from './PrepareWorkStatus'
import {usePreparedAction,usePrepareRelease} from './PrepareRelease'
import {TimeInput12} from './TimeInput12'
import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import './CrewScheduleTools.css'
import {estimateEnd,type DiningSettings,type EndMode} from '../lib/diningHours'
import './DiningHoursSettings.css'
type TaskPreset={id:string;version:number}
type Row={id:string;user_id:string|null;name:string;role:string;station?:string;start:string;end:string;requires_closeout:boolean;requires_quiz:boolean;requires_disposal:boolean;requires_tasks:boolean;has_tasks?:boolean;task_templates?:TaskPreset[];task_template_id?:string;task_template_version?:number;close?:boolean;business_decline?:boolean}
type Request={id:string;original_user:string;cover_user:string;requested_by:string;status:string;note:string;created_at:string;reviewed_at:string|null;original_name:string;cover_name:string;approver_name:string|null;impact?:{task_lists:number;section_plans:number;disposal_assignments:number}}
type Data={requirements_supported?:boolean;task_presets:{id:string;title:string;version:number}[];dining_preserve?:boolean;dining_hours?:DiningSettings;confirmed_at?:string|null;me:string;manager:boolean;rows:Row[];snapshot:Row[];open:boolean;override:boolean;source_error:string|null;employees:{id:string;name:string}[];requests:Request[]}
type Draft={defaultsApplied?:boolean;workOverrides?:Partial<ReturnType<typeof requiredWorkDefaults>>;id:string;original_user:string|null;user_id:string;name:string;role:string;start_time:string;end_time:string;end_mode:EndMode;requires_closeout:boolean;requires_quiz:boolean;requires_disposal:boolean;requires_tasks:boolean;has_tasks?:boolean;task_templates?:TaskPreset[];task_template_id?:string;task_template_version?:number}
const errorMessage=(e:unknown)=>String((e as {message?:string}).message??e)
async function call<T>(name:string,args:Record<string,unknown>):Promise<T>{const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;try{const r=await Promise.race([supabase.rpc(name,args).abortSignal(controller.signal),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{reject(Error('The server did not confirm this change. Reload coverage requests before retrying.'));controller.abort()},30000)})]);if(r.error)throw r.error;return r.data as T}finally{if(timer)clearTimeout(timer)}}
function localTime(value:string){const d=new Date(value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d):''}
// Ask the database to resolve Central-time daylight saving rules, rather than guessing UTC offsets.
function payload(rows:Draft[],date:string){return rows.map(r=>({id:r.id,user_id:r.user_id,name:r.name,role:r.role,requires_closeout:r.requires_closeout,requires_quiz:r.requires_quiz,requires_disposal:r.requires_disposal,requires_tasks:r.requires_tasks,task_templates:r.task_templates??[],task_template_id:null,task_template_version:r.task_template_version??null,start_time:r.start_time,end_time:r.end_time,end_mode:r.end_mode,date}))}
export function CrewScheduleTools({location,date,disabled,active=true,inlineReview=false,coverageOnly=false,onChanged,onDirty,onBusy}:{inlineReview?:boolean;coverageOnly?:boolean;active?:boolean;location:string;date:string;disabled:boolean;onChanged:()=>void;onDirty:(dirty:boolean)=>void;onBusy:(busy:boolean)=>void}){
 const [data,setData]=useState<Data|null>(null),[draft,setDraft]=useState<Draft[]>([]),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [original,setOriginal]=useState(''),[cover,setCover]=useState(''),[note,setNote]=useState(''),[review,setReview]=useState<'request'|'approved'|null>(null),[saveReview,setSaveReview]=useState(false)
 const lock=useRef(false),dirtyRef=useRef(false),live=useRef(true),generation=useRef(0),token=useRef<{body:string;id:string}|null>(null),callbacks=useRef({onChanged,onDirty,onBusy});callbacks.current={onChanged,onDirty,onBusy}
 const activeRef=useRef(active),previousActive=useRef(active);activeRef.current=active
 function setEdited(value:boolean){dirtyRef.current=value;setDirty(value);callbacks.current.onDirty(value);setSaveReview(false)}
 const [baseSnapshot,setBaseSnapshot]=useState<Row[]|null>(null)
 const release=usePrepareRelease()
 const recovery=useWorkspaceRecovery(
  inlineReview&&location?'prepare-crew:'+location+':'+date:'',
  {draft,dirty,snapshot:baseSnapshot},
  saved=>{
   if(!saved.dirty||!Array.isArray(saved.draft)||!Array.isArray(saved.snapshot))return
   setDraft(saved.draft)
   setBaseSnapshot(saved.snapshot)
   setEdited(true)
   setNotice('Roster draft restored on this device.')
  },
 )
 const taskCatalog=useRosterTaskCatalog(data?.manager?location:'')
 const ready=!inlineReview||recovery.ready
 const dataRef=useRef(data);dataRef.current=data
 const load=useCallback(async(force=false)=>{
  const ticket=++generation.current
  try{
   const next=await call<Data>('crew_schedule_tools_load',{p_location_id:location,p_day:date})
   if(!live.current||ticket!==generation.current||(!activeRef.current&&!force))return
   if(dirtyRef.current&&dataRef.current&&!force)return
   setData(next);setError('')
   if(!dirtyRef.current||force){
    setBaseSnapshot(next.snapshot)
    setDraft(next.rows.map(r=>{
     const start=localTime(r.start)
     const mode:EndMode=!next.override&&!next.dining_preserve&&r.close?'close':!next.override&&!next.dining_preserve&&r.business_decline?'business_decline':'scheduled'
     return {id:r.id,original_user:r.user_id,user_id:r.user_id??'',name:r.name,role:r.role,
      start_time:start,end_time:next.dining_hours?estimateEnd(next.dining_hours,date,start,mode,localTime(r.end)).end:localTime(r.end),
      end_mode:mode,defaultsApplied:!next.override&&!next.confirmed_at,
      ...(!next.override&&!next.confirmed_at ? requiredWorkDefaults(r.role) : {
       requires_closeout:r.requires_closeout??false,requires_quiz:r.requires_quiz??true,
       requires_disposal:r.requires_disposal??false,requires_tasks:r.requires_tasks??false,
      }),has_tasks:r.has_tasks,task_templates:r.task_templates??[]}
    }))
    if(force){dirtyRef.current=false;setDirty(false);callbacks.current.onDirty(false)}
   }
   setCover(v=>v||next.me)
  }catch(e){if(live.current&&ticket===generation.current)setError(errorMessage(e))}
  finally{if(live.current&&ticket===generation.current)setLoading(false)}
 },[location,date])
 useEffect(()=>{
  if(!ready)return
  live.current=true
  if(activeRef.current)void load()
  const refresh=()=>{if(activeRef.current&&document.visibilityState==='visible'&&!dirtyRef.current&&!lock.current)void load()}
  const timer=setInterval(refresh,10000)
  return()=>{live.current=false;generation.current++;clearInterval(timer);callbacks.current.onBusy(false);callbacks.current.onDirty(false)}
 },[load,ready])
 useEffect(()=>{
  const resumed=active&&!previousActive.current
  previousActive.current=active
  if(!active){generation.current++;return}
  if(ready&&resumed&&(!dirtyRef.current||!dataRef.current)&&!lock.current)void load()
 },[active,load,ready])
 const queuedFingerprint=release?.entries.find(entry=>entry.id==='crew'&&entry.operation==='crew_schedule_save')?.fingerprint
 const inspectedQueue=useRef('')
 useEffect(()=>{
  if(!ready||!queuedFingerprint||inspectedQueue.current===queuedFingerprint)return
  inspectedQueue.current=queuedFingerprint
  if(dirtyRef.current||release?.result)return
  try{
   const [savedDay,rows,snapshot]=JSON.parse(queuedFingerprint)
   if(savedDay!==date||!Array.isArray(rows)||!Array.isArray(snapshot))return
   setDraft(rows);setBaseSnapshot(snapshot);setEdited(true)
   setNotice('Queued roster restored for review.')
  }catch{}
 },[ready,queuedFingerprint,release?.result,date])
 const suggestedFor=useRef('')
 useEffect(()=>{
  const key=location+':'+date
  if(!inlineReview||coverageOnly||!active||!ready||!data?.manager||!data.open||!data.requirements_supported
   ||data.confirmed_at||data.override||!taskCatalog||!draft.length
   ||dirtyRef.current||queuedFingerprint||suggestedFor.current===key)return
  const crew=draft.filter(r=>r.requires_tasks&&r.user_id&&/^\d{2}:\d{2}$/.test(r.start_time))
   .sort((a,b)=>a.start_time.localeCompare(b.start_time)||a.id.localeCompare(b.id))
  const assigned=new Map<string,TaskPreset[]>()
  const used=new Set(draft.flatMap(r=>(r.task_templates??[]).map(t=>t.id)))
  const loadByUser=new Map<string,number>()
  const minutes=(time:string)=>Number(time.slice(0,2))*60+Number(time.slice(3,5))
  const weekday=new Date(date+'T12:00:00Z').getUTCDay()
  const groups=new Map<string,{pick:TaskPreset;items:number;ranks:Map<string,number>}[]>()
  for(const option of [...data.task_presets].sort((a,b)=>a.title.localeCompare(b.title)||a.id.localeCompare(b.id))){
   const template=taskCatalog.templates[option.id]
   const phase=template?.phase?.trim().toLowerCase()??''
   const opening=phase==='opening'||phase==='morning'
   if(!template?.reviewed||!template.items.length||(!opening&&!['running','midday','evening','closing'].includes(phase))
    ||(template.weekday!=null&&template.weekday!==weekday) )continue
   const priority=taskAssignmentPriority(template).filter(role=>role.trim().toLowerCase()!=='general')
   const phaseCrew=crew.filter(row=>{
    const start=minutes(row.start_time)
    if(workingPositionKey(row.role)==='server')return opening?start<=13*60:start>13*60
    if(phase==='closing')return row.end_mode==='close'||data.rows.some(shift=>shift.id===row.id&&shift.close)
    if(phase==='evening')return start>13*60
    if(phase==='midday'){
     const end=minutes(row.end_time)
     return start<=13*60&&Number.isFinite(end)&&(end<start||end>13*60)
    }
    return true
   })
   const ranked=phaseCrew.map(row=>({row,rank:priority.findIndex(role=>
    quickTaskRecipientMatches({...template,assignment_positions:[role]},row.role))})).filter(candidate=>candidate.rank>=0)
   const firstByRank=new Map<number,number>()
   for(const {row,rank} of ranked)if(!firstByRank.has(rank))firstByRank.set(rank,minutes(row.start_time))
   const ranks=new Map(ranked.filter(({row,rank})=>!opening||minutes(row.start_time)-firstByRank.get(rank)!<=60)
    .map(({row,rank})=>[row.id,rank]))
   const name=template.assignment_group?.trim().toLowerCase()
   const groupKey=name?JSON.stringify([opening?'opening':phase,name]):option.id
   groups.set(groupKey,[...(groups.get(groupKey)??[]),{pick:{id:option.id,version:option.version},items:template.items.length,ranks}])
  }
  for(const group of groups.values()){
   if(group.some(entry=>used.has(entry.pick.id)))continue
   const pool=crew.flatMap(row=>{
    if(row.has_tasks||row.task_templates?.length)return []
    const ranks=group.map(entry=>entry.ranks.get(row.id)??-1)
    return ranks.includes(-1)?[]:[{row,worst:Math.max(...ranks),total:ranks.reduce((a,b)=>a+b,0)}]
   })
   const row=pool.sort((a,b)=>a.worst-b.worst||a.total-b.total
    ||(loadByUser.get(a.row.user_id)??0)-(loadByUser.get(b.row.user_id)??0)
    ||a.row.start_time.localeCompare(b.row.start_time)||a.row.id.localeCompare(b.row.id))[0]?.row
   if(!row)continue
   assigned.set(row.id,[...(assigned.get(row.id)??[]),...group.map(entry=>entry.pick)])
   loadByUser.set(row.user_id,(loadByUser.get(row.user_id)??0)+group.reduce((sum,entry)=>sum+entry.items,0))
  }
  suggestedFor.current=key
  if(!assigned.size)return
  setDraft(draft.map(row=>assigned.has(row.id)?{...row,task_templates:assigned.get(row.id)}:row))
  setEdited(true)
  setNotice('Task groups are preselected by shift. Review, uncheck or add lists before saving.')
 },[active,baseSnapshot,coverageOnly,data,date,draft,inlineReview,location,queuedFingerprint,ready,taskCatalog])
 const signature=JSON.stringify([date,draft,baseSnapshot])
 const applied=release?.result&&release.attempt?.plan.some(item=>item.id==='crew'&&item.fingerprint===signature)
 useEffect(()=>{
  if(!ready||!dirty||!applied)return
  setEdited(false)
  if(activeRef.current)void load(true)
 },[ready,applied,dirty,load])
 const importedChanged=!!data&&dirty&&JSON.stringify(baseSnapshot)!==JSON.stringify(data.snapshot)
 async function mutate(work:()=>Promise<void>,success:string){if(lock.current)return;lock.current=true;setBusy(true);callbacks.current.onBusy(true);setError('');setNotice('');try{await work();window.dispatchEvent(new CustomEvent('crew-schedule-changed',{detail:{location,date}}));window.dispatchEvent(new Event('sales-targets-changed'));if(live.current){setNotice(success);setReview(null);setSaveReview(false);await load(true);callbacks.current.onChanged()}}catch(e){if(live.current)setError(errorMessage(e))}finally{lock.current=false;if(live.current){setBusy(false);callbacks.current.onBusy(false)}}}
 function edit(id:string,patch:Partial<Draft>){setDraft(v=>v.map(r=>{if(r.id!==id)return r;const next={...r,...patch};if(r.defaultsApplied&&patch.role!==undefined)Object.assign(next,requiredWorkDefaults(patch.role),r.workOverrides);if(patch.end_mode==='scheduled'){const source=data?.rows.find(x=>x.id===id);if(source)next.end_time=localTime(source.end)}if(data?.dining_hours&&(patch.start_time!==undefined||patch.end_mode!==undefined))next.end_time=estimateEnd(data.dining_hours,date,next.start_time,next.end_mode,next.end_time).end;return next}));setEdited(true);setNotice('')}
 async function submitCoverage(approved:boolean){if(!data||!original||!cover||dirty)return;const body=JSON.stringify({original,cover,note,approved,snapshot:data.snapshot});if(!token.current||token.current.body!==body)token.current={body,id:crypto.randomUUID()};const requestId=token.current.id;await mutate(async()=>{await call('crew_coverage_request',{p_location_id:location,p_day:date,p_original:original,p_cover:cover,p_note:note,p_snapshot:data.snapshot,p_request:requestId,p_approve_now:approved});token.current=null;setOriginal('');setNote('')},approved?'Coverage approved. Schedule and remaining work updated.':'Coverage requested. Management approval is required before anything moves.')}
 function addShift(){const settings=data?.dining_hours,day=settings?.days[new Date(date+'T12:00:00Z').getUTCDay()],start=day&&!day.closed?day.open:'16:00',mode:EndMode=day&&!day.closed?'close':'manual';const end=settings?estimateEnd(settings,date,start,mode,'').end:'';setDraft(v=>[...v,{id:'manual:'+crypto.randomUUID(),original_user:null,user_id:'',name:'',role:'Server',start_time:start,end_time:end,end_mode:mode,defaultsApplied:true,...requiredWorkDefaults('Server'),has_tasks:false,task_templates:[]}]);setEdited(true)}
 const prepared=usePreparedAction('crew','crew','Confirmed crew schedule',[date,draft,baseSnapshot],dirty)
 async function confirmHours(saveNow=false){if(!data||!baseSnapshot||importedChanged)return;try{const args={p_location_id:location,p_day:date,p_snapshot:baseSnapshot,p_rows:payload(draft,date)};if(!saveNow&&prepared.stage('crew_schedule_save',args)){setNotice('Roster, hours and required work queued together for final release.');callbacks.current.onDirty(false);setSaveReview(false);return}await mutate(async()=>{await call('crew_schedule_save',args);recovery.save({draft,dirty:false,snapshot:baseSnapshot});setEdited(false);if(queuedFingerprint)release?.remove('crew')},'Roster, hours and required work saved.')}catch(e){setError(errorMessage(e))}}
 // A roster read can be paused on the review step. Only a write or draft recovery needs to finish there.
 usePrepareWorkStatus({id:'crew',phase:'service',label:'Roster, hours & required work',dirty,busy:busy||!ready||(active&&loading),error,detail:prepared.queued?'Roster, hours and requirements queued together.':data?.confirmed_at?'Confirmed roster loaded.':'Review and confirm the roster once.'})
 const people=[...new Map((data?.rows??[]).filter(r=>r.user_id).map(r=>[r.user_id!,{id:r.user_id!,name:r.name}])).values()]
 const invalidShifts=draft.flatMap((row,index)=>{
  const timeError=data?.dining_hours&&estimateEnd(data.dining_hours,date,row.start_time,row.end_mode,row.end_time).error
  const issue=!row.role.trim()?'Choose a position.':!row.start_time?'Enter a start time.':!row.end_time?'Enter an end time.':timeError
  return issue?[{id:row.id,label:row.name||'Shift '+(index+1),issue}]:[]
 })
 const locked=busy||disabled||!data?.open||!data?.requirements_supported
 return <section className="crew-tools" aria-label="Schedule editing and approved coverage">{!coverageOnly&&<><h2>Roster, hours & required work</h2><p>Confirm this date’s start and end times and required work here once. The same reviewed hours feed sales targets, required work and Smart Sections. Close and Business decline shifts use your editable dining presets. Review the estimates here, then confirm once. Explicit end times and previously confirmed schedules stay as saved.</p></>}{data?.confirmed_at&&<p role="status">Hours confirmed: {new Date(data.confirmed_at).toLocaleString('en-US',{timeZone:'America/Chicago',hour12:true})} CT. Reconfirm only after changing this schedule.</p>}{loading&&<p role="status">Loading schedule tools…</p>}{error&&<p className="crew-alert" role="alert">{error}<button type="button" disabled={busy||dirty} onClick={()=>void load()}>Reload</button>{dirty&&<span> Discard the schedule draft to reload current assignments.</span>}</p>}{notice&&<p role="status">{notice}</p>}{inlineReview&&dirty&&<p role="status">{recovery.failed?'Roster draft could not save on this device. Keep this page open.':'Roster draft saves on this device as you edit.'}</p>}{importedChanged&&<p role="alert">The saved schedule changed since this draft began. Review your draft before discarding it and loading the current roster.</p>}
 {data&&<>{!data.requirements_supported&&<p role="alert">Install the roster requirements SQL before confirming this roster.</p>}<p className="crew-meta">{data.override?'Using the reviewed app schedule. Approved edits survive 7shifts refreshes.':'Starting from 7shifts or your confirmed Required Work roster.'} Changes here are saved in this app; update 7shifts separately if needed.</p>{data.source_error&&<p role="alert">7shifts refresh: {data.source_error}. Your reviewed app schedule is still in use.</p>}{!data.open&&<p role="status">This service day has passed its 4 AM deadline. Its assignments are preserved for history.</p>}
 {data.manager&&!coverageOnly&&<details className="crew-manager-editor" open={inlineReview||undefined}><summary>Edit this day’s app schedule</summary><p>New rosters start with required work for each position. You can change any checkbox before saving. To replace a linked employee and move their duties, use coverage below.</p><fieldset disabled={locked}><legend>Schedule for {date}</legend>{draft.map((r,i)=><article className="crew-edit-row" key={r.id}><h3>Shift {i+1} · {r.name||'New employee'}</h3><div className="crew-edit-fields"><label>Employee<select value={r.user_id} disabled={!!r.original_user} onChange={e=>edit(r.id,{user_id:e.target.value,name:data.employees.find(p=>p.id===e.target.value)?.name??r.name})}><option value="">No linked account</option>{data.employees.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>{!r.user_id&&<label>Employee name<input value={r.name} maxLength={200} onChange={e=>edit(r.id,{name:e.target.value})}/></label>}<label>Position<WorkingPositionSelect value={r.role} onChange={role=>edit(r.id,{role})}/></label><label>Start (Central)<TimeInput12  value={r.start_time} onChange={e=>edit(r.id,{start_time:e.target.value})}/></label><label>End calculation<select value={r.end_mode} onChange={e=>edit(r.id,{end_mode:e.target.value as EndMode})}><option value="scheduled">Scheduled end</option><option value="close" disabled={!data.dining_hours}>Dining close + closing duties</option><option value="business_decline" disabled={!data.dining_hours}>Business decline duration</option><option value="manual">Manual end / date exception</option></select></label><label>End (Central)<TimeInput12  value={r.end_time} onChange={e=>edit(r.id,{end_time:e.target.value,end_mode:'manual'})}/></label><fieldset className="crew-work-checks"><legend>Required work</legend>{([['requires_closeout','Required closeout'],['requires_quiz','Required quiz'],['requires_disposal','Required disposal form'],['requires_tasks','Required task list']] as const).map(([key,label])=><label className="crew-inline-check" key={key}><input type="checkbox" checked={r[key]} onChange={e=>edit(r.id,{[key]:e.target.checked,workOverrides:{...r.workOverrides,[key]:e.target.checked}})}/>{label}</label>)}{r.requires_tasks&&<RosterTaskPicker position={r.role} catalog={taskCatalog} options={data.task_presets} value={r.task_templates??[]} onChange={task_templates=>edit(r.id,{task_templates})}/>}</fieldset></div>{data.dining_hours&&<p className="crew-estimate-note">{(()=>{const est=estimateEnd(data.dining_hours,date,r.start_time,r.end_mode,r.end_time);return est.error?<span role="alert">{est.error}</span>:`${est.hours?.toFixed(2)} expected hours · ${r.end_mode==='close'?'Dining close plus '+data.dining_hours.closing_minutes+' minutes':r.end_mode==='business_decline'?data.dining_hours.decline_minutes/60+' hours from scheduled start':'Using entered end time'}. Actual clock-in/out stays separate.`})()}</p>}<p role="status">{[!r.user_id?'Account not linked — work is pending account assignment':null,!r.name.trim()?'Employee name missing':null,!r.role.trim()?'Position missing':null,!r.start_time?'Start time missing':null,!r.end_time?'End time missing':null,r.requires_tasks&&!r.task_templates?.length&&!r.has_tasks?'Required task list: not assigned':null].filter(Boolean).join(' · ')}</p><button type="button" onClick={()=>{setDraft(v=>v.filter(x=>x.id!==r.id));setEdited(true)}}>Remove shift</button></article>)}<div className="crew-tool-actions"><button type="button" disabled={draft.length>=200} onClick={addShift}>Add shift</button><button type="button" disabled={!dirty} onClick={()=>void load(true)}>Discard draft</button><button type="button" disabled={importedChanged||invalidShifts.length>0} onClick={()=>setSaveReview(true)}>Review roster, hours & required work</button></div>{invalidShifts.length>0&&<ul aria-label="Shifts to fix before saving">{invalidShifts.map(shift=><li key={shift.id}>{shift.label} · {shift.issue}</li>)}</ul>}{dirty&&<p role="status">{prepared.queued?'Roster queued for release.':inlineReview&&!recovery.failed?'Roster draft on this device. Use Review roster to save it to the schedule.':'Unsaved schedule changes.'} Coverage is available after saving or discarding the draft.</p>}{saveReview&&<div className="crew-approval-review"><p>Save the displayed roster, hours and checked requirements together? Account links and task preset selections are optional; missing assignments remain visible. Unchecking task lists removes unfinished assignments; completed records remain. With multiple shifts, quiz, disposal and task list requirements apply if checked on any shift. Later changes to weekly presets will not rewrite this confirmed day. Removing someone’s last shift clears their unfinished assignments for this day. Completed records stay under their original author. Linked employee replacements must use coverage approval.</p><button type="button" onClick={()=>void confirmHours(true)}>Save roster now</button>{prepared.active&&<button type="button" onClick={()=>void confirmHours()}>Queue roster for final release</button>}<button type="button" onClick={()=>setSaveReview(false)}>Keep editing</button>{error&&<p role="alert">{error}</p>}</div>}</fieldset></details>}
 <fieldset className="crew-cover-form" disabled={locked||dirty}><legend>{data.manager?'Request or record approved coverage':'Request shift coverage'}</legend><p>Coverage replaces <strong>all of the original employee’s shifts on this service date</strong> and moves their remaining day assignments. Completed records stay with the person who completed them.</p><div className="crew-edit-fields"><label>Whose day is being covered?<select value={original} onChange={e=>{setOriginal(e.target.value);setReview(null)}}><option value="">Choose a scheduled employee</option>{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Who is working instead?<select value={cover} onChange={e=>{setCover(e.target.value);setReview(null)}}><option value="">Choose an active employee</option>{data.employees.filter(p=>p.id!==original).map(p=><option key={p.id} value={p.id}>{p.name}{p.id===data.me?' · Me':''}</option>)}</select></label></div><label>Approval or coverage note<textarea maxLength={500} rows={2} placeholder="For example: Jessica approved this by phone; I am covering Myra today." value={note} onChange={e=>{setNote(e.target.value);setReview(null)}}/></label><p className="crew-meta">A note about prior approval does not approve the change. A manager must confirm it here.</p><div className="crew-tool-actions"><button type="button" disabled={!original||!cover||original===cover||(!data.manager&&![original,cover].includes(data.me))} onClick={()=>setReview('request')}>Request coverage</button>{data.manager&&<button type="button" disabled={!original||!cover||original===cover} onClick={()=>setReview('approved')}>Record already approved coverage</button>}</div>{review&&<div className="crew-approval-review"><p>{review==='approved'?'Confirm management approval and transfer the day’s remaining work now?':'Send this coverage request to management? The current assignments stay in place until approval.'}</p><button type="button" onClick={()=>void submitCoverage(review==='approved')}>{review==='approved'?'Approve & transfer now':'Send coverage request'}</button><button type="button" onClick={()=>setReview(null)}>Cancel</button></div>}</fieldset>
 <h3>Coverage requests for this day</h3>{!data.requests.length&&<p>No coverage requests yet.</p>}{data.requests.map(r=><article className="crew-request-card" key={r.id}><strong>{r.cover_name} covers {r.original_name}</strong><span className={'crew-request-status crew-request-'+r.status}>{r.status}</span>{r.note&&<p>{r.note}</p>}<p className="crew-meta">Requested {new Date(r.created_at).toLocaleString('en-US',{timeZone:'America/Chicago',hour12:true})}{r.approver_name&&' · Reviewed by '+r.approver_name}</p>{r.status==='approved'&&r.impact&&<p>Transferred: {r.impact.task_lists} unfinished task lists, {r.impact.section_plans} current/future section plans, {r.impact.disposal_assignments} disposal assignments. Required Work and target ownership updated.</p>}{r.status==='pending'&&<div className="crew-tool-actions">{data.manager&&<><button type="button" disabled={locked||dirty} onClick={()=>void mutate(async()=>{await call('crew_coverage_review',{p_location_id:location,p_id:r.id,p_decision:'approve'})},'Coverage approved and remaining work transferred.')}>Approve coverage</button><button type="button" disabled={busy||dirty} onClick={()=>void mutate(async()=>{await call('crew_coverage_review',{p_location_id:location,p_id:r.id,p_decision:'reject'})},'Coverage request rejected.')}>Reject</button></>}{r.requested_by===data.me&&<button type="button" disabled={busy||dirty} onClick={()=>void mutate(async()=>{await call('crew_coverage_review',{p_location_id:location,p_id:r.id,p_decision:'cancel'})},'Coverage request cancelled.')}>Cancel my request</button>}</div>}</article>)}</>}
 </section>
}
