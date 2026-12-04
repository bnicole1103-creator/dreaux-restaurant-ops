import {time12} from '../lib/time12'
import {usePreparedTargetPreview} from '../components/usePreparedTargetPreview'
import {usePreparedAction} from '../components/PrepareRelease'
import {usePrepareWorkStatus} from '../components/PrepareWorkStatus'
import {MonthlyGoalPlanner} from '../components/MonthlyGoalPlanner'
import {IndividualTargetEditor} from '../components/IndividualTargetEditor'
import {DesignSection} from '../components/DesignSection'
import { TeamProfileName } from '../components/TeamProfileName'
import { SalesTargetRoster } from '../components/SalesTargetRoster'
// page-designer-instrumented
import { PageWord, PageInput, PageOption } from "../components/PageDesign"
import { ScreenText } from "../components/ScreenText"
import { useEffect,useRef,useState } from 'react'
import { Link } from 'react-router-dom'
import { loadTenantData } from '../lib/tenant'
import { supabase } from '../lib/supabase'
import { loadSalesTargets } from '../lib/loadSalesTargets'
import { calculateTargets,targetsChunk,parseTargetAmount,salesMoney,shiftGroup,shiftHours,scheduledHours,type TargetInputs,type TargetGroup,type SalesShift } from '../lib/salesTargets'
import './SalesTargetsPage.css'
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const yesterday=()=>{const d=new Date(today()+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10)}
const windowStart=(end:string)=>{const d=new Date(end+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-41);return d.toISOString().slice(0,10)}
export function SalesTargetsPage({initialDate,onAddToPost,locationId}:{initialDate?:string;locationId?:string;onAddToPost?:(text:string)=>void}={}){
 const [teamDraft,setTeamDraft]=useState<string|null>(null),[teamSaving,setTeamSaving]=useState(false)
 const teamSaveLock=useRef(false)
 const [rosterDirty,setRosterDirty]=useState(false),[rosterRevision,setRosterRevision]=useState(0),[rosterRefreshing,setRosterRefreshing]=useState(false)
 const editedGroups=useRef<Record<string,TargetGroup>>({})
 const [location,setLocation]=useState(locationId??''),[date,setDate]=useState(initialDate??today()),[inputs,setInputs]=useState<TargetInputs|null>(null),[shifts,setShifts]=useState<SalesShift[]>([]),[history,setHistory]=useState<Record<string,string>>({}),[through,setThrough]=useState(yesterday),[error,setError]=useState(''),[message,setMessage]=useState(''),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[refresh,setRefresh]=useState(0),[scheduleError,setScheduleError]=useState(''),[dirty,setDirty]=useState(false)
 useEffect(()=>{if(locationId){setLocation(locationId);return}let live=true;void loadTenantData().then(t=>{if(!t.locations[0])throw Error('No active location found.');if(live)setLocation(t.locations[0].id)}).catch(e=>{if(live){setError(String(e.message??e));setLoading(false)}});return()=>{live=false}},[locationId])
 const lastLoad=useRef('')
 const dirtyRef=useRef(dirty);dirtyRef.current=dirty
 useEffect(()=>{
  const updated=()=>setRefresh(value=>value+1)
  const rosterChanged=(event:Event)=>{
   const detail=(event as CustomEvent<{location:string;date:string}>).detail
   if(detail?.location===location&&detail.date===date)setRosterRevision(value=>value+1)
  }
  window.addEventListener('prepare-day-released',updated)
  window.addEventListener('crew-schedule-changed',rosterChanged)
  return()=>{
   window.removeEventListener('prepare-day-released',updated)
   window.removeEventListener('crew-schedule-changed',rosterChanged)
  }
 },[location,date])
 useEffect(()=>{
  if(!location)return
  let active=true
  const key=JSON.stringify([location,date,refresh])
  const rosterOnly=lastLoad.current===key
  lastLoad.current=key
  setRosterRefreshing(rosterOnly)
  setLoading(!rosterOnly)
  setScheduleError('')
  setError('')
  if(!rosterOnly){
   setInputs(null);setShifts([]);setMessage('');setDirty(false);setRosterDirty(false);setTeamDraft(null);editedGroups.current={}
  }
  function applyInputs(fresh:TargetInputs){
   if(rosterOnly&&dirtyRef.current){
    setInputs(current=>current?{
     ...fresh,settings:{...current.settings,version:fresh.settings.version},
     overrides:Object.fromEntries(Object.entries(fresh.overrides).map(([id,row])=>[
      id,{...row,group:editedGroups.current[id]??row.group}
     ]))
    }:fresh)
   }else{
    setInputs(fresh)
    setHistory(Object.fromEntries((fresh.weekday_totals??[]).map(row=>[String(row.weekday),row.total==null?'':String(row.total)])))
    setThrough(fresh.weekday_totals?.[0]?.through_date??yesterday())
   }
  }
  void loadSalesTargets(location,date).then(data=>{
   if(active){setShifts(data.shifts);applyInputs(data.inputs)}
  }).catch(async problem=>{
   if(!active)return
   setScheduleError(String(problem.message??problem))
   if(rosterOnly)return
   try{
    const loaded=await supabase.rpc('sales_target_inputs',{p_location_id:location,p_date:date})
    if(loaded.error)throw loaded.error
    if(active)applyInputs(loaded.data)
   }catch(error){
    if(active)setError(String((error as Error).message??error))
   }
  }).finally(()=>{
   if(active){setRosterRefreshing(false);setLoading(false)}
  })
  return()=>{active=false}
 },[location,date,refresh,rosterRevision])
 function patch(change:Partial<TargetInputs>){setInputs(v=>v?{...v,...change}:v);setDirty(true);setMessage('')}
 async function save(){if(!inputs||saving)return false;setSaving(true);setError('');setMessage('');try{
 if(!through||through>=today()||through>=date)throw Error('Choose a completed six-week period ending before the target date.');
 const records=weekdays.map((_,weekday)=>({weekday,total:history[String(weekday)]?.trim()?Number(history[String(weekday)]):null}));if(records.some(r=>r.total!=null&&(!Number.isFinite(r.total)||r.total<0)))throw Error('Enter valid six-week totals, or leave missing weekdays blank.');
 if(prepared.stage('sales_target_save_weekday_totals',{p_location_id:location,p_date:date,p_through:through,p_version:inputs.settings.version,p_bar_percent:inputs.settings.bar_percent,p_growth_percent:inputs.settings.growth_percent,p_role_groups:inputs.settings.role_groups,p_totals:records,p_overrides:schedulePreview.inputs?.overrides??inputs.overrides})){setMessage('Queued for final release — target settings have not been applied.');setDirty(false);return true;}
const r=await supabase.rpc('sales_target_save_weekday_totals',{p_location_id:location,p_date:date,p_through:through,p_version:inputs.settings.version,p_bar_percent:inputs.settings.bar_percent,p_growth_percent:inputs.settings.growth_percent,p_role_groups:inputs.settings.role_groups,p_totals:records,p_overrides:schedulePreview.inputs?.overrides??inputs.overrides});if(r.error)throw r.error;
 const saved=await supabase.rpc('sales_target_inputs',{p_location_id:location,p_date:date});if(saved.error)throw saved.error;setInputs(saved.data);setHistory(Object.fromEntries((saved.data.weekday_totals??[]).map((h:{weekday:number;total:number|null})=>[String(h.weekday),h.total==null?'':String(h.total)])));setDirty(false);setMessage('Sales target inputs saved. Pre-Shift will use these values when it loads or refreshes targets.');return true;
 }catch(e){setError(String((e as Error).message));return false}finally{setSaving(false)}}
 const savedTeamGoal=inputs?.team_goal_override??null
 const teamAmount=teamDraft===null?savedTeamGoal:teamDraft.trim()===''?null:parseTargetAmount(teamDraft)
 const teamInvalid=teamDraft!==null&&teamDraft.trim()!==''&&teamAmount===null
 const teamDirty=teamDraft!==null&&teamAmount!==savedTeamGoal
 async function saveTeamGoal(){
  if(!inputs||teamSaveLock.current||teamInvalid||!teamDirty)return
  teamSaveLock.current=true;setTeamSaving(true);setError('');setMessage('')
  try{
   const r=await supabase.rpc('sales_target_team_goal_save',{p_location_id:location,p_date:date,p_target:teamAmount,p_previous:savedTeamGoal})
   if(r.error)throw r.error
   setInputs(current=>current?{...current,team_goal_override:teamAmount}:current)
   setTeamDraft(null);setMessage('Team goal saved. Automatic employee targets recalculated.')
   window.dispatchEvent(new Event('sales-targets-changed'))
  }catch(e){setError(String((e as Error).message??e))}
  finally{teamSaveLock.current=false;setTeamSaving(false)}
 }
 const effective=inputs?{...inputs,team_goal_override:teamInvalid?savedTeamGoal:teamAmount,history:[],weekday_totals:weekdays.flatMap((_,weekday)=>history[String(weekday)]?.trim()?[{weekday,total:Number(history[String(weekday)]),through_date:through}]:[])}:null
 const schedulePreview=usePreparedTargetPreview(effective,shifts,date,true)
 const result=schedulePreview.inputs&&!schedulePreview.error?calculateTargets(date,schedulePreview.inputs,schedulePreview.shifts):null,locked=loading||rosterRefreshing||saving||teamSaving
 const postPreview=usePreparedTargetPreview(effective,shifts,date)
 const postTargets=onAddToPost&&postPreview.inputs&&!postPreview.error?calculateTargets(date,postPreview.inputs,postPreview.shifts):null
 const calculated=schedulePreview.inputs&&!schedulePreview.error?calculateTargets(date,{...schedulePreview.inputs,personal_targets:{}},schedulePreview.shifts):null
 const prepared=usePreparedAction('target-settings','target-settings','Sales target settings',[date,inputs?.settings,inputs?.overrides,history,through],dirty)
 usePrepareWorkStatus({id:'target-settings',phase:'service',label:'Target settings & roster',dirty:dirty||teamDirty||teamInvalid||(!prepared.active&&rosterDirty),busy:locked,error:error||scheduleError,detail:message|| (inputs?'Existing target settings loaded.':'Target settings not loaded.')})
 return <DesignSection as="section" data-design-block="copy.ae2f7c61d09d06e3.1" className="page sales-target-page">{!initialDate&&<><Link to="/settings"><ScreenText id="SalesTargetsPage.ad38ada26e3e5960">← Settings</ScreenText></Link><p><Link to="/sales-targets">Open detailed sales calculator & coaching →</Link></p></>}<h1 data-design-block="copy.c212a7bfc5748bce.1"><ScreenText id="SalesTargetsPage.80824852a0f51869">Sales target setup</ScreenText></h1><p data-design-block="copy.7989bfe05c00ff24.1"><ScreenText id="SalesTargetsPage.5633c1a02ead3c1e">Enter one combined net sales total per weekday for the past six weeks. For example, add all six Tuesdays and enter that total once. The system divides it by six. Blank means missing; 0 means a confirmed zero total.</ScreenText></p>
 {location&&!prepared.active&&<MonthlyGoalPlanner location={location}/>}
 <label data-design-block="copy.e63e1b0127ac67c1.1"><ScreenText id="SalesTargetsPage.fed6ba6c4a47b680">Target date</ScreenText><input type="date" value={date} disabled={locked||!!initialDate} onChange={e=>{if(!e.target.value)return;if((dirty||rosterDirty)&&!window.confirm('Discard unsaved sales target changes?'))return;setDate(e.target.value)}}/></label><button data-design-block="copy.465b2d9248557489.1" type="button" disabled={locked} onClick={()=>{if((!dirty&&!rosterDirty)||window.confirm('Discard changes and reload?'))setRefresh(v=>v+1)}}><ScreenText id="SalesTargetsPage.63b224b233660386">Reload schedule &amp; inputs</ScreenText></button>
 {loading&&<p data-design-block="copy.f0d79a8fc15ff765.1" role="status"><ScreenText id="SalesTargetsPage.2636b0a0386e6314">Loading sales target setup…</ScreenText></p>}{error&&<p data-design-block="copy.488cd3d148b71a9c.1" role="alert">{error}</p>}{message&&<p data-design-block="copy.f0d79a8fc15ff765.2" role="status">{message}</p>}{rosterRefreshing&&<p role="status">Refreshing sales targets from the saved roster…</p>}{scheduleError&&<p role="alert">{scheduleError}</p>}{inputs&&<section className="task-card" aria-label="Team sales target"><h2>Team sales target</h2>
 <label>Manual daily team goal ($)<input type="number" inputMode="decimal" min="0" max="9999999999.99" step="0.01" placeholder="Automatic" value={teamDraft??(savedTeamGoal===null?'':String(savedTeamGoal))} disabled={locked||!!inputs.locked_day} onChange={event=>setTeamDraft(event.target.value)}/></label>
 <p>Leave blank to use the automatic goal. Automatic employee targets update in the preview as you type.</p>
 {teamInvalid&&<p role="alert">Enter a dollar amount with up to two decimal places.</p>}
 {inputs.locked_day&&<p role="status">The team goal is locked by a submitted closeout.</p>}
 <button type="button" disabled={locked||!teamDirty||teamInvalid||!!inputs.locked_day} onClick={()=>void saveTeamGoal()}>{teamSaving?'Saving team goal…':'Save team goal now'}</button>
 </section>}{inputs&&<IndividualTargetEditor key={date+':'+refresh} location={location} date={date} allocationPreview={scheduleError?null:result} calculated={scheduleError?null:calculated} manualTargets={schedulePreview.inputs?.personal_targets} disabled={locked||rosterDirty||!!scheduleError||teamDirty||teamInvalid} pendingSettings={dirty} beforeSave={async()=>!dirty||await save()} blockedReason={teamDirty||teamInvalid?'Save the team goal before saving individual targets.':rosterDirty?'Save the employee list above before saving individual targets.':''} onSaved={()=>{void supabase.rpc('sales_target_inputs',{p_location_id:location,p_date:date}).then(r=>{if(r.error)setError(r.error.message);else setInputs(r.data)})}}/>}
 {onAddToPost&&<button type="button" disabled={locked||dirty||rosterDirty||teamDirty||teamInvalid||!!scheduleError||!postTargets?.ready} onClick={()=>{
  try{if(postPreview.inputs)onAddToPost(targetsChunk(date,postPreview.inputs,postPreview.shifts))}
  catch(problem){setError((problem as Error).message)}
 }}>Add calculated sales targets to pre-shift</button>}{inputs&&<details><summary>Optional sales allocation override</summary><p>Confirm hours once on the <Link to={'/schedule?date='+date}>Schedule page</Link>. Use this override only for a deliberate sales-only adjustment or an employee without an account.</p>{inputs&&<SalesTargetRoster key={date+':'+refresh} location={location} date={date} disabled={loading||saving||dirty} onDirty={setRosterDirty} onSaved={()=>{setRosterDirty(false);setRefresh(v=>v+1)}}/>}</details>}{rosterDirty&&<p role="status">Save your employee list before editing calculation settings.</p>}{inputs&&<fieldset data-design-block="copy.a36531d83468de4f.1" disabled={locked||rosterDirty}><legend><ScreenText id="SalesTargetsPage.a41eae4c48ebead8">Calculation settings</ScreenText></legend><div data-design-block="copy.e23dbdd540fa7a70.1" className="sales-target-fields"><label data-design-block="copy.e63e1b0127ac67c1.2"><ScreenText id="SalesTargetsPage.625759988defaa78">Bar share (%)</ScreenText><input type="number" min="0" max="100" step="0.1" value={inputs.settings.bar_percent} onChange={e=>patch({settings:{...inputs.settings,bar_percent:Number(e.target.value)}})}/><small><ScreenText id="SalesTargetsPage.b6d1353b02fa9a28">Floor receives </ScreenText>{100-inputs.settings.bar_percent}<PageWord id="copy.72a1f46a9d8754af.1">%.</PageWord></small></label><label data-design-block="copy.e63e1b0127ac67c1.3"><ScreenText id="SalesTargetsPage.14385b3ceb4d794c">Growth adjustment (%)</ScreenText><input type="number" min="-100" max="300" step="0.1" value={inputs.settings.growth_percent} onChange={e=>patch({settings:{...inputs.settings,growth_percent:Number(e.target.value)}})}/></label></div>
 {inputs.locked_day&&<p data-design-block="copy.f0d79a8fc15ff765.3" role="status"><PageWord id="copy.26828ffa70bcc339.1">Targets for this date were locked when the first closeout was submitted. Changes to inputs affect unlocked dates; this preview uses the saved targets.</PageWord></p>}<h2 data-design-block="copy.4fe515bc49955aae.1"><PageWord id="copy.9e6d2735749adbaa.1">Six-week totals by weekday</PageWord></h2><label data-design-block="copy.e63e1b0127ac67c1.4"><PageWord id="copy.bf8be82cb8892e9d.1">Six-week period ending</PageWord><input type="date" value={through} max={yesterday()} onChange={e=>{if(e.target.value){setThrough(e.target.value);setDirty(true)}}}/></label><p data-design-block="copy.7989bfe05c00ff24.2">{windowStart(through)}<PageWord id="copy.a6e88974b95d3d92.1">through </PageWord>{through}<PageWord id="copy.fd65f15ab953cf52.1">· six occurrences of each weekday.</PageWord></p><div data-design-block="copy.fb94283a94be9a02.1" className="sales-history-grid">{weekdays.map((name,weekday)=><label data-design-block="copy.023a575b45bc689e.1" key={name}>{name}<PageWord id="copy.72a634e4067617b2.1">· six-week total</PageWord><PageInput designId="copy.38497a100a9262a8.1" aria-label={name+' six-week net sales total'} type="number" min="0" max="9999999999.99" step="0.01" placeholder="Missing" value={history[String(weekday)]??''} onChange={e=>{setHistory(v=>({...v,[String(weekday)]:e.target.value}));setDirty(true);setMessage('')}}/><small><PageWord id="copy.96bf9c44bcbb8a14.1">Daily average: </PageWord>{history[String(weekday)]?.trim()?salesMoney(Number(history[String(weekday)])/6):<PageWord id="copy.46189fb8ee4d25e2.1">{"—"}</PageWord>}</small></label>)}</div>

 <details><summary>Advanced shift and pool settings</summary> <h2 data-design-block="copy.4fe515bc49955aae.2"><ScreenText id="SalesTargetsPage.61acfaebfea6432c">Schedule allocation</ScreenText></h2>{inputs.dining_day&&<p><strong>Dining hours (Central): </strong>{inputs.dining_day.closed?'Closed — no selling hours':time12(inputs.dining_day.open)+'–'+time12(inputs.dining_day.close)}</p>}<p data-design-block="copy.7989bfe05c00ff24.3"><ScreenText id="SalesTargetsPage.e10154948e563be3">Each pool is divided by selling hours within dining hours. Prep before opening and duties after dining closes do not count. Managers, hosts and other roles start excluded. Confirm the full shift and expected end times once on the Schedule page; selling hours are calculated automatically.</ScreenText></p>
 <div data-design-block="copy.e23dbdd540fa7a70.2" className="sales-target-fields">{[...new Set(shifts.map(s=>s.role))].map(role=><label data-design-block="copy.3051e07493d8cb25.1" key={role}>{role}<select value={inputs.settings.role_groups[role.trim().toLowerCase()]??(/\bbartender\b/i.test(role)?'bar':/\bserver\b/i.test(role)?'floor':'exclude')} onChange={e=>patch({settings:{...inputs.settings,role_groups:{...inputs.settings.role_groups,[role.trim().toLowerCase()]:e.target.value as TargetGroup}}})}><PageOption designId="copy.8639ae85347e2493.1" value="bar"><ScreenText plain id="SalesTargetsPage.2400a43d03dccfc6">Bar</ScreenText></PageOption><PageOption designId="copy.d49b052668c95548.1" value="floor"><ScreenText plain id="SalesTargetsPage.a522337dd74f7886">Floor</ScreenText></PageOption><PageOption designId="copy.1039a20e5ef0b221.1" value="exclude"><ScreenText plain id="SalesTargetsPage.de2b4bcfb25283d9">Exclude</ScreenText></PageOption></select></label>)}</div>
 {schedulePreview.shifts.map(s=><div data-design-block="copy.6e555bfcf1f15d83.1" className="sales-shift-row" key={s.id}><strong><TeamProfileName employeeKey={s.employee_key} locationId={location} name={s.name}/><PageWord id="copy.bda27f8217b7e637.1">· </PageWord>{s.role}{s.employee_key?.startsWith('unlinked:')&&<small> · No account linked</small>}</strong><label data-design-block="copy.e63e1b0127ac67c1.5"><ScreenText id="SalesTargetsPage.1c6f02f3deab79b4">Allocation</ScreenText><select value={shiftGroup(s,schedulePreview.inputs??inputs)} onChange={e=>{const group=e.target.value as TargetGroup;editedGroups.current[s.id]=group;patch({overrides:{...inputs.overrides,[s.id]:{...inputs.overrides[s.id],group}}})}}><PageOption designId="copy.0a2b47738f495d49.1" value="bar"><ScreenText plain id="SalesTargetsPage.492e3a0778b6e6f5">Bar</ScreenText></PageOption><PageOption designId="copy.fdcb0c0fdc961ec0.1" value="floor"><ScreenText plain id="SalesTargetsPage.9050adf5d55781c1">Floor</ScreenText></PageOption><PageOption designId="copy.ea9603ff63813f8b.1" value="exclude"><ScreenText plain id="SalesTargetsPage.ce6da94b2cb65c41">Exclude</ScreenText></PageOption></select></label><label data-design-block="copy.e63e1b0127ac67c1.6"><ScreenText id="SalesTargetsPage.e16dbdc559e88947">Scheduled / selling hours</ScreenText><output>{scheduledHours(s,schedulePreview.inputs??inputs)?.toFixed(2)??'Confirm on Schedule'} scheduled · {shiftHours(s,schedulePreview.inputs??inputs)?.toFixed(2)??'Unavailable'} selling</output></label></div>)}
</details>
 {schedulePreview.error&&<p role="alert">{schedulePreview.error}</p>}{schedulePreview.queued&&<p role="status">Target preview includes selected queued hours and individual target changes. They apply during final release.</p>}
 </fieldset>}{inputs&&<button data-design-block="copy.848a6c6d6bfaae9b.1" type="button" disabled={locked||!dirty} onClick={()=>void save()}>{saving?<PageWord id="copy.8929b53ed62f6992.1">{"Saving…"}</PageWord>:<PageWord id="copy.9cc1beba363322a7.1">{prepared.active?'Queue target settings for release':'Save sales target inputs'}</PageWord>}</button>}<p data-design-block="copy.7989bfe05c00ff24.6"><Link to="/preshift"><ScreenText id="SalesTargetsPage.4864400a9cf8ebc5">Open Pre-Shift →</ScreenText></Link></p></DesignSection>
}

