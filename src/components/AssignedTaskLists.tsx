import {TimeInput12} from './TimeInput12'
import { TeamProfileName } from './TeamProfileName'
import {TaskDialog} from './TaskDialog'
import {taskPhases,taskSections,positionLabel} from '../lib/taskWorkflow'
import '../pages/TaskWorkflow.css'
// page-designer-instrumented
import { PageWord } from "./PageDesign"
import { ScreenText } from "./ScreenText"
import { useCallback, useEffect, useState, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { taskGroups } from '../lib/taskGroups'
import { submissionLabel } from '../lib/submissionTime'
import '../pages/TasksPage.css'
export type TaskRun={id:string;title:string;position:string;phase:string;items:string[];shift_label:string;business_date:string;user_id:string;name:string;version:number;checks:{index:number;at:string}[];available_at?:string|null;due_at?:string|null}
const errorText=(e:unknown)=>String((e as {message?:string})?.message??e)
export function AssignedTaskLists({location,day,team=false,refresh=0}:{location:string;day:string;team?:boolean;refresh?:number}){
 return <AssignedTaskListsForDay key={location+'|'+day+'|'+team} location={location} day={day} team={team} refresh={refresh}/>
}
function AssignedTaskListsForDay({location,day,team=false,refresh=0}:{location:string;day:string;team?:boolean;refresh?:number}){
 const [phase,setPhase]=useState(''),[position,setPosition]=useState(''),[action,setAction]=useState<{kind:'due'|'remove';run:TaskRun}|null>(null),[due,setDue]=useState('');const operation=useRef(false)
 const [runs,setRuns]=useState<TaskRun[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState('')
 const load=useCallback(async()=>{const r=await supabase.rpc('staff_tasks_day',{p_location_id:location,p_day:day,p_team:team});if(r.error)throw r.error;return (r.data??[]) as TaskRun[]},[location,day,team])
 const editing=useRef(false),generation=useRef(0),alive=useRef(true)
 editing.current=!!action
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++}},[])
 useEffect(()=>{let live=true,fetching=false,releasedWhileLoading=false
  async function update(){if(!location||fetching||operation.current||editing.current)return
   const request=++generation.current;fetching=true
   try{const data=await load();if(live&&request===generation.current&&!operation.current&&!editing.current){setRuns(data);setError('')}}
   catch(e){if(live&&request===generation.current&&!operation.current&&!editing.current)setError(errorText(e))}
   finally{fetching=false;if(live){setLoading(false);if(releasedWhileLoading){releasedWhileLoading=false;void update()}}}
  }
  const released=()=>{if(fetching)releasedWhileLoading=true;else void update()}
  window.addEventListener('prepare-day-released',released)
  void update();const visible=()=>{if(document.visibilityState==='visible')void update()};const timer=setInterval(visible,30000);window.addEventListener('focus',visible);document.addEventListener('visibilitychange',visible)
  return()=>{live=false;generation.current++;clearInterval(timer);window.removeEventListener('prepare-day-released',released);window.removeEventListener('focus',visible);document.removeEventListener('visibilitychange',visible)}
 },[load,location,refresh])
 function begin(){if(operation.current)return false;operation.current=true;generation.current++;setError('');return true}
 async function reloadAfterChange(){const next=await load();if(alive.current)setRuns(next)}
 async function toggle(run:TaskRun,index:number,done:boolean){
  if(!begin())return;setBusy(run.id)
  try{const r=await supabase.rpc(team?'staff_tasks_manager_check':'staff_tasks_check',{p_location_id:location,p_run_id:run.id,...(team?{p_user_id:run.user_id}:{}),p_item:index,p_done:done,p_version:run.version});if(r.error)throw r.error;await reloadAfterChange()}
  catch(e){if(alive.current)setError(errorText(e));try{await reloadAfterChange()}catch{/* Keep the original failure visible. */}}
  finally{operation.current=false;if(alive.current)setBusy('')}
 }
 async function performAction(){
  if(!action||operation.current)return
  if(action.kind==='due'&&due&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(due)){setError('Choose a valid time.');return}
  if(!begin())return;setBusy(action.run.id)
  try{const run=action.run,r=action.kind==='due'
   ?await supabase.rpc('staff_tasks_set_due',{p_location_id:location,p_run_id:run.id,p_due:due||null,p_expected:run.due_at??null})
   :await supabase.rpc('staff_tasks_remove_assignee',{p_location_id:location,p_run_id:run.id,p_user_id:run.user_id})
   if(r.error)throw r.error;await reloadAfterChange();if(alive.current)setAction(null)
  }catch(e){if(alive.current)setError(errorText(e))}finally{operation.current=false;if(alive.current)setBusy('')}
 }
 async function editRun(run:TaskRun){
  if(!begin())return;setBusy(run.id)
  try{const title=window.prompt('Checklist title',run.title);if(title===null)return;const text=window.prompt('Tasks separated by |. Unchanged tasks retain completed checks; changed tasks need a new check.',run.items.join(' | '));if(text===null)return
   const r=await supabase.rpc('staff_tasks_edit_run_v1',{p_location_id:location,p_run_id:run.id,p_expected:run.items,p_title:title,p_items:text.split('|').map(x=>x.trim()).filter(Boolean)});if(r.error)throw r.error;await reloadAfterChange()
  }catch(e){if(alive.current)setError(errorText(e))}finally{operation.current=false;if(alive.current)setBusy('')}
 }
 const visible=runs.filter(run=>(!phase||run.phase===phase)&&(!position||run.position===position||run.position==='General'))
 return <div data-design-block="copy.7340533fd0fd4ad6.1" className="assigned-task-lists">{loading&&<p data-design-block="copy.d32ae976e2bf4cb7.1" role="status"><ScreenText id="AssignedTaskLists.37e4f4cd95ffa4f5">Loading task groups…</ScreenText></p>}{error&&<p data-design-block="copy.25e7ee06153148dd.1" role="alert">{error}</p>}{team&&<p className="muted">Live progress pauses while a deadline or removal dialog is open and while changes are saving. It resumes after you finish.</p>}{!loading&&!error&&!runs.length&&<p data-design-block="copy.a2463ccde36c3937.1"><ScreenText id="AssignedTaskLists.44d8bf411a6101b7">No task groups assigned for this day.</ScreenText></p>}<div className="task-progress-filters"><label><PageWord id="sectioncopy.d0ac5e67dd1b1e12547e">{"Phase"}</PageWord><select value={phase} onChange={e=>setPhase(e.target.value)}><option value="">All phases</option>{taskPhases.map(p=><option key={p}>{p}</option>)}</select></label><label><PageWord id="sectioncopy.c07b26180eb9b4daf8af">{"Position"}</PageWord><select value={position} onChange={e=>setPosition(e.target.value)}><option value="">All positions</option>{[...new Set(runs.map(r=>r.position))].sort().map(p=><option key={p} value={p}>{positionLabel(p)}</option>)}</select></label></div>{!loading&&runs.length>0&&!visible.length&&<p><PageWord id="sectioncopy.85cac1a21630ff70513a">{"No assigned groups match these filters."}</PageWord></p>}{taskSections(visible).map(([phase,rows])=><section data-design-block="section.ae9b5a51fc2b3ea25110" key={phase} className="task-phase-runs"><h2 data-design-block="font.tasks.assigned-phase">{phase}</h2>{rows.map(run=><article data-design-block="copy.2ff0f35454a23645.1" className="task-card" key={run.id+run.user_id}><details className="task-run-compact" open={!team}><summary><strong>{run.title}</strong><span>{team?run.name+' · ':''}{run.position} · {run.checks.length}/{run.items.length} complete</span></summary><p data-design-block="copy.a2463ccde36c3937.2">{team?<><TeamProfileName locationId={location} userId={run.user_id} name={run.name}/>{' · '}</>:<PageWord id="copy.370846ab0116aa10.1">{""}</PageWord>}{run.shift_label||run.phase}<PageWord id="copy.eae2cd8ff14fcaf9.1">· </PageWord>{run.checks.length}<PageWord id="copy.1bb96ef060195cd2.1">/</PageWord>{run.items.length}<ScreenText id="AssignedTaskLists.8bd73d049d7baaa6"> completed</ScreenText></p>{!team&&<p data-design-block="copy.27809bef4399a837.1" className="muted"><ScreenText id="AssignedTaskLists.fbd72a6c065967c4">Tap a group to open it, then tap a task or its checkbox to mark it complete.</ScreenText></p>}{run.available_at&&<p>Available {submissionLabel(run.available_at)}</p>}{team&&<p>Manager check-offs count toward this employee’s completion and approve deadline credit. Unchecking removes that credit.</p>}{run.due_at&&<p><PageWord id="sectioncopy.ebc128a7a826d959f148">{"Due "}</PageWord>{submissionLabel(run.due_at)}{new Date(run.due_at).getTime()<Date.now()&&run.checks.length<run.items.length?' · Overdue':''}</p>}{team&&<button type="button" disabled={!!busy} onClick={()=>void editRun(run)}>Edit assigned checklist</button>}{team&&<button type="button" disabled={!!busy} onClick={()=>{setError('');setDue(run.due_at?new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(run.due_at)):'');editing.current=true;generation.current++;setAction({kind:'due',run})}}><PageWord id="sectioncopy.12e3a3e2c306c042a084">{"Change due time"}</PageWord></button>}<progress max={run.items.length} value={run.checks.length} aria-label={run.title+' completion'} />{run.checks.length===run.items.length&&<p data-design-block="copy.6525d7df27f89e70.1" className="task-complete"><ScreenText id="AssignedTaskLists.bf1569190878d18a">✓ Group complete</ScreenText></p>}<div data-design-block="copy.53a06544da194187.1" className="task-groups">{taskGroups(run.items,run.title).map((group,groupIndex)=>{const completed=group.tasks.filter(t=>run.checks.some(c=>c.index===t.index)).length;return <details className="task-group" key={group.title} open={!team&&groupIndex===0}><summary><span>{group.title}</span><strong>{completed}<PageWord id="copy.1bb96ef060195cd2.2">/</PageWord>{group.tasks.length} {completed===group.tasks.length?<PageWord id="copy.6f678b286486196d.1">{"✓"}</PageWord>:<PageWord id="copy.370846ab0116aa10.2">{""}</PageWord>}</strong></summary><div data-design-block="copy.ed4a37bb750d8192.1" className="task-checkboxes">{group.tasks.map(({text,index})=>{const check=run.checks.find(c=>c.index===index);return <label data-design-block="copy.bbfa373eb4d54c99.1" className={check?'task-done':''} key={index}><input type="checkbox" checked={!!check} disabled={!!busy||!!(run.available_at&&new Date(run.available_at).getTime()>Date.now())} onChange={e=>void toggle(run,index,e.target.checked)}/><span>{text}{check&&<small><ScreenText id="AssignedTaskLists.a1f897b9e2b738f3">Completed </ScreenText>{submissionLabel(check.at)}</small>}</span></label>})}</div></details>})}</div>{team&&<button data-design-block="copy.6de8d741fc1e1f1e.1" type="button" disabled={!!busy} onClick={()=>{setError('');editing.current=true;generation.current++;setAction({kind:'remove',run})}}><ScreenText id="AssignedTaskLists.ffc4a851cc456ee7">Remove assignment</ScreenText></button>}</details></article>)}</section>)}{action&&<TaskDialog title={action.kind==='due'?'Change due time':'Remove assignment'} busy={!!busy} onClose={()=>{setAction(null);setError('')}}>{error&&<p role="alert">{error}</p>}<p>{action.run.title}<PageWord id="sectioncopy.03ffb51664e257c1e02e">{" · "}</PageWord><TeamProfileName userId={action.run.user_id} locationId={location} name={action.run.name}/></p>{action.kind==='due'?<><p><PageWord id="sectioncopy.5b7e078b1fb45802af85">{"This changes the deadline for all assignees of this checklist group."}</PageWord></p><label><PageWord id="sectioncopy.7623c3fa40ef0e074d64">{"New Orleans due time"}</PageWord><TimeInput12  value={due} disabled={!!busy} onChange={e=>setDue(e.target.value)}/></label><p><PageWord id="sectioncopy.6e4e480cf4d642d0363b">{"Leave blank to remove the deadline."}</PageWord></p></>:<p><PageWord id="sectioncopy.19f833369400b7cb8fba">{"Remove this employee’s assignment? Recorded check-offs stay in history."}</PageWord></p>}<button type="button" disabled={!!busy} onClick={()=>void performAction()}>{busy?'Saving…':'Confirm'}</button><button type="button" disabled={!!busy} onClick={()=>{setAction(null);setError('')}}><PageWord id="sectioncopy.8c2e58e59ec1c182592b">{"Cancel"}</PageWord></button></TaskDialog>}</div>
}
