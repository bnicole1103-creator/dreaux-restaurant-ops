import { workingPositionKey as roleKey, workingPositions } from '../lib/workingPositions'
import {usePreparedAction,usePrepareRelease} from './PrepareRelease'
import {usePrepareWorkStatus} from './PrepareWorkStatus'
import {time12} from '../lib/time12'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {AssignedTaskLists} from './AssignedTaskLists'
import {buildQuickTaskPlan, groupTaskPresets, groupTaskRecipientMatches, taskAssignmentGroupKey, taskAssignmentPriority, type QuickTaskEntry} from '../lib/quickTaskPlan'
import {positionLabel, type TaskPreset} from '../lib/taskWorkflow'
type Shift={id:string;user_id:string|null;name:string;role:string;start:string;end:string;close?:boolean;assigned?:boolean}
type Section={employee_id:string|null;name:string;starts_at:string;ends_at:string;cancelled_at?:string|null;published_at?:string|null}
type Crew={user:string;name:string;role:string;opening:boolean;roleOverride?:string;closing:boolean;included:boolean;shifts:Shift[];sections:Section[]}
const workPhases=['Opening','Running','Closing','Weekly','Other']
const groupPhase=(phase:string)=>phase==='Morning'?'Opening':phase
const clock=(s:string)=>/^\d{2}:\d{2}$/.test(s)?time12(s):new Date(s).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',hour12:true})
export function QuickTaskDistribution({location,day,templates,onAssigned}:{location:string;day:string;templates:TaskPreset[];onAssigned:()=>void}){
 const [crew,setCrew]=useState<Crew[]>([]),[confirmed,setConfirmed]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[phases,setPhases]=useState(['Opening']),[selected,setSelected]=useState<string[]>([]),[plan,setPlan]=useState<QuickTaskEntry[]>([]),[refresh,setRefresh]=useState(0),[rosterRevision,setRosterRevision]=useState(0),[unlinked,setUnlinked]=useState<string[]>([])
 const release=usePrepareRelease(),queuedCrew=release?.entries.find(e=>e.operation==='crew_schedule_save'&&e.selected),crewSignature=JSON.stringify(queuedCrew?.args.p_rows??null)
 const request=useRef<string|null>(null),lock=useRef(false)
 useEffect(()=>{let live=true;setConfirmed(false);setSelected([]);setPlan([]);request.current=null;setLoading(true);setError('');void Promise.all([supabase.rpc('crew_schedule_tools_load',{p_location_id:location,p_day:day}),supabase.rpc('floor_schedule_list',{p_location_id:location})]).then(([schedule,sections])=>{if(!live)return;if(schedule.error)throw schedule.error;if(sections.error)throw sections.error;if(schedule.data?.source_error)throw Error('Schedule source needs review: '+schedule.data.source_error);const proposed=queuedCrew?.args.p_rows as {id:string;user_id:string;role:string;start_time:string;end_time:string;end_mode?:string}[]|undefined;const roster=proposed?proposed.map(row=>({id:row.id,user_id:row.user_id,role:row.role,name:schedule.data.employees?.find((person:{id:string})=>person.id===row.user_id)?.name??'Crew member',start:row.start_time,end:row.end_time,assigned:true,close:row.end_mode==='close'})):schedule.data?.rows??[];const shifts=roster.filter((s:Shift)=>s.assigned!==false) as Shift[];const plans=(sections.data?.plans??[]).filter((s:Section)=>!s.cancelled_at&&s.starts_at&&s.ends_at&&new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(new Date(s.starts_at).getTime()-4*3600000))<=day&&new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(new Date(s.ends_at).getTime()-4*3600000))>=day) as Section[];setUnlinked(shifts.filter(s=>!s.user_id).map(s=>s.name));setCrew([...new Set(shifts.map(s=>s.user_id).filter((s):s is string=>!!s))].map(user=>{const own=shifts.filter(s=>s.user_id===user);return {user,name:own[0].name,role:roleKey(own[0].role),opening:own.some(s=>s.start===shifts.filter(x=>roleKey(x.role)===roleKey(s.role)).map(x=>x.start).sort()[0]),closing:own.some(s=>s.close),included:true,shifts:own,sections:plans.filter(s=>s.employee_id===user)}}))}).catch(e=>{if(live)setError(String(e.message??e))}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[location,day,rosterRevision,crewSignature])
 useEffect(()=>{
  const reload=()=>setRosterRevision(v=>v+1)
  window.addEventListener('prepare-roster-saved',reload)
  return()=>window.removeEventListener('prepare-roster-saved',reload)
 },[])
 const eligibleCrew=(phase:string)=>crew.filter(c=>c.included&&(phase!=='Opening'||c.opening)&&(phase!=='Closing'||c.closing))
 const scheduledShifts=crew.flatMap(person=>person.shifts)
 const allPositions=(person:Crew)=>person.roleOverride?[person.roleOverride]:[...new Set(person.shifts.map(shift=>roleKey(shift.role)))]
 const scheduledPositions=(person:Crew,phase:string)=>{
  if(person.roleOverride)return [person.roleOverride]
  const phaseShifts=person.shifts.filter(shift=>phase==='Closing'?shift.close:
   phase==='Opening'?!scheduledShifts.some(other=>roleKey(other.role)===roleKey(shift.role)&&other.start<shift.start):true)
  return [...new Set((phaseShifts.length?phaseShifts:person.shifts).map(shift=>roleKey(shift.role)))]
 }
 const crewByPosition=new Map<string,number>()
 for(const person of crew.filter(person=>person.included)){
  const roles=allPositions(person)
  for(const role of roles)crewByPosition.set(role,(crewByPosition.get(role)??0)+1)
 }
 const groups=templates.filter(t=>t.reviewed&&t.items.length>0&&t.items.length<=8&&(t.weekday==null||t.weekday===new Date(day+'T12:00:00Z').getUTCDay())&&phases.includes(groupPhase(t.phase)))
 const namedGroups=groupTaskPresets(groups)
 const related=(list:TaskPreset)=>namedGroups.get(taskAssignmentGroupKey(list)??'')??[list]
 const recipients=(lists:TaskPreset[])=>{
  if(!lists.length)return []
  return crew.filter(person=>person.included&&groupTaskRecipientMatches(lists,allPositions(person)))
 }
 const matchingGroups=groups.filter(list=>recipients(related(list)).length)
 function toggleLists(lists:TaskPreset[],checked:boolean){
  const ids=lists.map(list=>list.id)
  setSelected(previous=>checked?[...new Set([...previous,...ids])]:previous.filter(id=>!ids.includes(id)))
  invalidate()
 }
 function invalidate(){setPlan([]);request.current=null;setNotice('')}
 function distribute(ids:string[]){
  setError('');invalidate()
  const chosen=groups.filter(g=>ids.includes(g.id))
  if(!confirmed||!chosen.length){setError('Confirm the roster and select groups first.');return}
  try{setPlan(phases.flatMap(phase=>buildQuickTaskPlan(chosen.filter(group=>groupPhase(group.phase)===phase),eligibleCrew(phase).map(person=>({...person,positions:scheduledPositions(person,phase)})),true)))}
  catch(error){setError((error as Error).message)}
 }
 const assignments=plan.flatMap(({users,list})=>users.map(user=>({user,list})))
 async function publish(){
  if(lock.current||!plan.length||plan.some(entry=>!entry.users.length))return
  const covered=new Set(plan.map(entry=>groupPhase(entry.list.phase)))
  if(release?.entries.some(entry=>entry.id!==distributionId&&entry.selected&&entry.workId==='task-distribution'&&
   (entry.args.p_plan as {list:{phase:string}}[]|undefined)?.some(item=>covered.has(groupPhase(item.list.phase))))) {
   setError('Remove the overlapping task distribution from Review & release before queuing this preview.');return
  }
  lock.current=true;setBusy(true);setError('')
  request.current??=crypto.randomUUID()
  const args={p_location_id:location,p_day:day,p_plan:assignments,p_request_id:request.current}
  const expected=assignments.map(({user,list})=>({
   user,name:crew.find(person=>person.user===user)?.name,title:list.title,items:list.items,
  }))
  try{
   if(prepared.stage('staff_tasks_distribute_v1',args,expected)){
    setNotice('Queued for Review & release.');return
   }
   const result=await supabase.rpc('staff_tasks_distribute_v1',args)
   if(result.error)throw result.error
   setNotice(assignments.length+' checklist assignments saved. View them below.')
   setPlan([]);setSelected([]);request.current=null;onAssigned();setRefresh(v=>v+1)
  }catch(error){setError(String((error as Error).message??error))}
  finally{lock.current=false;setBusy(false)}
 }
 const distributionId='task-distribution:'+phases.join('+')
 const prepared=usePreparedAction(distributionId,'task-distribution',phases.join(', ')+' tasks · '+assignments.length+' checklist assignments',[day,phases,plan],plan.length>0||selected.length>0)
 usePrepareWorkStatus({id:'task-distribution',phase:'service',label:'Task distribution',dirty:plan.length>0||selected.length>0,busy:loading||busy,error,detail:notice|| (plan.length?'Assignment preview is not assigned yet.':'No new task assignments confirmed in this session.')})
 return <section className="quick-task-distribution"><h2>Today’s work groups</h2>{queuedCrew&&<p role="status">Using the queued crew schedule. Confirm opening and closing responsibilities before distributing.</p>}<div className="task-crew-glance" aria-label="Crew by position">{[...crewByPosition].map(([role,count])=><span key={role}><strong>{count}</strong> {role}{count===1?'':'s'}</span>)}</div>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{loading?<p>Loading schedule and sections…</p>:<><details open={!confirmed}><summary>1. Who’s working · {crew.filter(c=>c.included).length} employees</summary><p>Confirm the scheduled position and time, review section windows, then confirm openers and closers. The earliest start for each position is suggested as opening; review before assigning. Draft sections are labeled.</p>{unlinked.length>0&&<p role="alert">Link these scheduled employees to app accounts before including them: {unlinked.join(', ')}</p>}<fieldset disabled={busy}>{crew.map((c,i)=><div className="task-card task-crew-row" key={c.user}><label><input type="checkbox" checked={c.included} onChange={e=>{setConfirmed(false);invalidate();setCrew(v=>v.map((x,n)=>n===i?{...x,included:e.target.checked}:x))}}/>{c.name}</label><select aria-label={c.name+' working position'} value={c.roleOverride??''} onChange={e=>{setConfirmed(false);invalidate();setCrew(v=>v.map((x,n)=>n===i?{...x,roleOverride:e.target.value||undefined}:x))}}><option value="">Scheduled · {[...new Set(c.shifts.map(s=>roleKey(s.role)))].join(' / ')}</option>{[...new Set([...workingPositions.map(roleKey),...c.shifts.map(s=>roleKey(s.role))])].map(r=><option key={r}>{r}</option>)}</select><small>{c.shifts.map(s=>clock(s.start)+'–'+(s.close?'Close':clock(s.end))).join(' · ')}</small><p>{c.sections.length?c.sections.map(s=>s.name+' · '+clock(s.starts_at)+'–'+clock(s.ends_at)+(s.published_at?'':' (draft)')).join('; '):'No timed section assigned'}</p>{(['opening','closing'] as const).map(key=><label key={key}><input type="checkbox" checked={c[key]} onChange={e=>{setConfirmed(false);invalidate();setCrew(v=>v.map((x,n)=>n===i?{...x,[key]:e.target.checked}:x))}}/>{key==='opening'?'Opener':'Closer'}</label>)}</div>)}<button type="button" disabled={!crew.some(c=>c.included)} onClick={()=>{setConfirmed(true);invalidate()}}>Confirm roster & positions</button><button type="button" onClick={()=>setRosterRevision(v=>v+1)}>Reload schedule & sections</button></fieldset></details>
 <details open={confirmed}><summary>2. Distribute by position</summary><fieldset disabled={!confirmed||busy}><fieldset><legend>Work phases</legend>
 {workPhases.map(phase=><label key={phase}><input type="checkbox" checked={phases.includes(phase)} onChange={event=>{
  const checked=event.target.checked
  setPhases(previous=>workPhases.filter(option=>option===phase?checked:previous.includes(option)))
  if(!checked)setSelected(previous=>previous.filter(id=>groups.some(group=>group.id===id&&groupPhase(group.phase)!==phase)))
  invalidate()
 }}/>{phase}</label>)}
 <button type="button" onClick={()=>{setPhases(workPhases);invalidate()}}>Select all phases</button>
 </fieldset><p>Automatic suggestions use the phase and position priorities. Open Recipients to choose other scheduled staff in matching positions. Named groups stay together.</p>
 {namedGroups.size>0&&<fieldset><legend>Named groups</legend>
 {[...namedGroups].map(([key,lists])=><label key={key}><input type="checkbox"
  checked={lists.every(list=>selected.includes(list.id))} disabled={!recipients(lists).length}
  onChange={event=>toggleLists(lists,event.target.checked)}/>
  {lists[0].assignment_group} · {groupPhase(lists[0].phase)} · {lists.length} {lists.length===1?'list':'lists'}
  {!recipients(lists).length&&' · No shared eligible employee'}
 </label>)}
 </fieldset>}
 <button type="button" disabled={!matchingGroups.length} onClick={()=>{
 const matched=matchingGroups.map(list=>list.id)
 setSelected(matched);distribute(matched)
 }}>Preview all matching groups</button>{groups.map(g=><label className="task-card" key={g.id}><input type="checkbox" disabled={!recipients(related(g)).length} checked={selected.includes(g.id)} onChange={e=>toggleLists(related(g),e.target.checked)}/><span><strong>{g.title}</strong><small>{taskAssignmentPriority(g).map(positionLabel).join(' → ')} · {g.phase}{g.assignment_group?' · '+g.assignment_group:''}{!recipients(related(g)).length?' · Unassigned: no eligible crew':''} · {g.items.length} tasks{g.due_time?' · Due '+time12(g.due_time):''}</small><small>{g.items.slice(0,2).join(' · ')}{g.items.length>2?' · +'+(g.items.length-2)+' more':''}</small></span></label>)}{!groups.length&&<p>No reviewed groups for the selected phases and weekday. Add or review them under Presets.</p>}<button type="button" disabled={!selected.length} onClick={()=>distribute(selected)}>Preview distribution</button>{plan.length>0&&<div><h3>Review recipients</h3>{plan.map((p,i)=><div className="task-distribution-row" key={i}><strong>{p.list.title}</strong><small>{p.list.position} · {p.list.items.length} tasks · {p.list.phase}</small><details><summary>Recipients · {p.users.length}</summary>
 <fieldset><legend>Assign {p.assignmentGroup?namedGroups.get(p.assignmentGroup)?.[0].assignment_group:p.list.title} to</legend>
 {!p.users.length&&<small>No automatic match for this phase. Choose a scheduled recipient.</small>}
 {p.split&&<small>Each selected employee gets a copy of these tasks.</small>}
 {recipients(p.assignmentGroup?namedGroups.get(p.assignmentGroup)??[]:groups.filter(group=>group.id===p.groupId)).map(c=><label key={c.user}><input type="checkbox" checked={p.users.includes(c.user)} onChange={event=>{
  const checked=event.target.checked
  request.current=null
  setPlan(previous=>previous.map((entry,index)=>{
   const sameAssignment=p.assignmentGroup?entry.assignmentGroup===p.assignmentGroup:index===i
   if(!sameAssignment)return entry
   return {...entry,users:checked?[...new Set([...entry.users,c.user])]:entry.users.filter(user=>user!==c.user)}
  }))
 }}/>{c.name} · {allPositions(c).map(positionLabel).join(' / ')} · {c.shifts.map(s=>clock(s.start)+'–'+(s.close?'Close':clock(s.end))).join(' · ')}{!eligibleCrew(groupPhase(p.list.phase)).includes(c)?' · Manual choice':''}</label>)}
 </fieldset></details><p>{crew.filter(person=>p.users.includes(person.user)).map(person=>person.name+' · '+allPositions(person).map(positionLabel).join(' / ')).join(', ')||'Choose at least one recipient.'}</p><details><summary>View tasks</summary><ul>{p.list.items.map((item,n)=><li key={n}>{item}</li>)}</ul></details></div>)}<button type="button" disabled={plan.some(entry=>!entry.users.length)} onClick={()=>void publish()}>{busy?'Working…':prepared.active?'Queue these groups for release':'Assign these groups'}</button></div>}</fieldset></details></>}
 <h2>Assigned groups · {day}</h2><AssignedTaskLists location={location} day={day} team refresh={refresh}/></section>
}
