import {useAppAccess} from './AppAccess'
import {TaskDialog} from './TaskDialog'
import {QuestBadgeMark} from './QuestBadgeDesigner'
import {safeQuestBadge} from '../lib/questBadgeDesign'
import {useEffect,useRef,useState} from 'react'
import {Trophy} from 'lucide-react'
import {supabase} from '../lib/supabase'
import {serviceDateLabel} from '../lib/serviceDay'
import {shiftQuestMissions} from './CrewShiftQuest'
import './CrewShiftQuest.css'

type Total = {assigned:number;done:number}
type TeamProgress = {scheduled:number;missions:Record<string,Total|undefined>}

type Mission = (typeof shiftQuestMissions)[number]
type Staff = {user_id:string;name:string;done:boolean;awarded:boolean}
type MissionDetail = {badge:unknown;staff:Staff[]}

function MissionStaff({location,day,mission,onClose,onAward}:{location:string;day:string;mission:Mission;onClose:()=>void;onAward:()=>void}){
 const [detail,setDetail]=useState<MissionDetail|null>(null)
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const [retry,setRetry]=useState(0)
 const lock=useRef(false)
 const args={p_location_id:location,p_day:day,p_mission:mission.key}
 useEffect(()=>{
  const controller=new AbortController()
  setError('')
  void supabase.rpc('crew_mission_detail',args).abortSignal(controller.signal).then(result=>{
   if(controller.signal.aborted)return
   if(result.error)setError(result.error.message)
   else setDetail(result.data)
  })
  return()=>controller.abort()
 },[location,day,mission.key,retry])
 async function award(person:Staff){
  if(lock.current||person.awarded||!person.done)return
  lock.current=true;setBusy(true);setError('')
  try{
   const result=await supabase.rpc('crew_mission_detail',{...args,p_award_user:person.user_id})
   if(result.error)throw result.error
   setDetail(result.data);onAward()
  }catch(problem){setError(String((problem as Error).message??problem))}
  finally{lock.current=false;setBusy(false)}
 }
 return <TaskDialog title={mission.label+' · '+serviceDateLabel(day)} onClose={onClose} busy={busy}>
  {error&&<p role="alert">{error} <button type="button" disabled={busy} onClick={()=>setRetry(value=>value+1)}>Refresh mission</button></p>}
  {!detail&&!error&&<p role="status">Loading staff progress…</p>}
  {detail&&(detail.staff.length===0?<p>No staff assigned to this mission.</p>:<>
   <p><QuestBadgeMark design={detail.badge}/> {safeQuestBadge(detail.badge).title}</p>
   {[true,false].map(done=>{
    const staff=detail.staff.filter(person=>person.done===done)
    return <section key={String(done)}><h3>{done?'Completed':'Still to do'} · {staff.length}</h3>
     {staff.length>0?<ul className="crew-mission-staff">{staff.map(person=><li key={person.user_id}>
      <strong>{person.name}</strong>
      {person.awarded?<span role="status">Badge awarded</span>:done&&<button type="button" disabled={busy} aria-label={'Award badge to '+person.name} onClick={()=>void award(person)}>Award badge</button>}
     </li>)}</ul>:<p>{done?'Nobody has completed this mission yet.':'Everyone assigned has completed this mission.'}</p>}
    </section>
   })}
  </>)}
 </TaskDialog>
}

export function CrewQuestProgress({location,day,onAward}:{location:string;day:string;onAward:()=>void}){
 const access=useAppAccess()
 const canManage=access.manager&&(access.can('schedule','chat')||access.can('schedule','crew'))
 const [selected,setSelected]=useState<Mission|null>(null)
 const [progress,setProgress]=useState<TeamProgress|null>(null)
 const [error,setError]=useState(false)
 const [refresh,setRefresh]=useState(0)
 useEffect(()=>{
  let live=true
  let request:AbortController|undefined
  async function load(){
   if(request||document.visibilityState==='hidden')return
   request=new AbortController()
   const timeout=setTimeout(()=>request?.abort(),15000)
   try{
    const result=await supabase.rpc('crew_quest_progress',{p_location_id:location,p_day:day}).abortSignal(request.signal)
    if(result.error)throw result.error
    if(live){setProgress(result.data);setError(false)}
   }catch{
    if(live)setError(true)
   }finally{
    clearTimeout(timeout)
    request=undefined
   }
  }
  void load()
  const timer=setInterval(()=>void load(),30000)
  window.addEventListener('focus',load)
  window.addEventListener('crew-schedule-changed',load)
  window.addEventListener('prepare-day-released',load)
  return()=>{
   live=false
   request?.abort()
   clearInterval(timer)
   window.removeEventListener('focus',load)
   window.removeEventListener('crew-schedule-changed',load)
   window.removeEventListener('prepare-day-released',load)
  }
 },[location,day,refresh])
 const totals=Object.values(progress?.missions??{}).reduce<Total>((sum,row)=>({
  assigned:sum.assigned+(row?.assigned??0),done:sum.done+(row?.done??0),
 }),{assigned:0,done:0})
 return <section className="crew-quest crew-quest-compact" aria-label="Team mission progress">
  <header><div><h3>Team mission progress</h3><small>{serviceDateLabel(day)}{progress&&' · '+progress.scheduled+' scheduled'}</small></div>
   <button type="button" onClick={()=>setRefresh(value=>value+1)}>Refresh progress</button>
  </header>
  {error&&<p role="alert">Couldn’t refresh team progress. Try again.</p>}
  {progress?<><div className="crew-quest-progress">
   <Trophy aria-hidden="true" size={22}/>
   <strong>{totals.assigned?`${totals.done} / ${totals.assigned} assignments complete`:'No missions assigned'}</strong>
   {totals.assigned>0&&<progress aria-label="Team mission assignments completed" max={totals.assigned} value={totals.done}/>}
  </div>
  {progress.scheduled>0&&<ul className="crew-quest-milestones" aria-label="Team totals by mission">
   {shiftQuestMissions.map(mission=>{
    const {key,label,icon:Icon}=mission
    const row=progress.missions[key]
    const content=<><Icon size={17} aria-hidden="true"/><span>{label}</span>
     <small>{row?.assigned?`${row.done} / ${row.assigned} staff complete`:'Unassigned'}</small></>
    return <li key={key}>{canManage?<button type="button" className="crew-mission-detail-button"
     aria-haspopup="dialog" onClick={()=>setSelected(mission)}>{content}</button>:content}</li>
   })}
  </ul>}</>:!error&&<p role="status">Checking team progress…</p>}
  {selected&&canManage&&<MissionStaff location={location} day={day} mission={selected} onClose={()=>setSelected(null)}
   onAward={()=>{setRefresh(value=>value+1);onAward()}}/>}
 </section>
}
