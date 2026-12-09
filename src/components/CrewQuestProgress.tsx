import {useMissionRefresh} from './useMissionRefresh'
import {useAppAccess} from './AppAccess'
import {TaskDialog} from './TaskDialog'
import {QuestBadgeMark} from './QuestBadgeDesigner'
import {safeQuestBadge} from '../lib/questBadgeDesign'
import {useEffect,useRef,useState} from 'react'
import {Trophy} from 'lucide-react'
import {supabase} from '../lib/supabase'
import {serviceDateLabel,serviceDay} from '../lib/serviceDay'
import {shiftQuestMissions} from './CrewShiftQuest'
import './CrewShiftQuest.css'

type Total = {assigned:number;done:number}
type TeamProgress = {scheduled:number;missions:Record<string,Total|undefined>}

type Mission = (typeof shiftQuestMissions)[number]
type Staff = {user_id:string;name:string;done:boolean;awarded:boolean;unfinished_task_lists?:{id:string;title:string;items:string[]}[]|null}
type MissionDetail = {badge:unknown;staff:Staff[]}

function MissionStaff({location,day,mission,revision,onClose,onAward}:{location:string;day:string;mission:Mission;revision:number;onClose:()=>void;onAward:()=>void}){
 const [detail,setDetail]=useState<MissionDetail|null>(null)
 const [error,setError]=useState('')
 const [noticeFeedback,setNoticeFeedback]=useState('')
 const [noticeError,setNoticeError]=useState('')
 const [sent,setSent]=useState<Record<string,boolean>>({})
 const [sending,setSending]=useState(false)
 const [busy,setBusy]=useState(false)
 const [retry,setRetry]=useState(0)
 const lock=useRef(false)
 const args={p_location_id:location,p_day:day,p_mission:mission.key}
 useEffect(()=>{
  if(busy)return
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),15000)
  let active=true
  setError('')
  void Promise.resolve(supabase.rpc('crew_mission_detail',args).abortSignal(controller.signal)).then(result=>{
   if(!active)return
   if(result.error)setError(result.error.message)
   else setDetail(result.data)
  }).finally(()=>clearTimeout(timeout))
  return()=>{active=false;clearTimeout(timeout);controller.abort()}
 },[location,day,mission.key,retry,revision,busy])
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
 async function sendNotice(person:Staff){
  if(lock.current||person.done||sent[person.user_id])return
  if(!window.confirm('Send '+person.name+' a private missed-deadline notice for '+mission.label+' on '+serviceDateLabel(day)+'?'))return
  lock.current=true;setSending(true);setNoticeError('');setNoticeFeedback('')
  try{
   const {data,error}=await supabase.rpc('send_mission_deadline_notice',{...args,p_user_id:person.user_id})
   if(error)throw error
   setSent(current=>({...current,[person.user_id]:true}))
   setNoticeFeedback(data?'Notice sent to '+person.name+'.':'A notice was already sent to '+person.name+'.')
  }catch(problem){setNoticeError(String((problem as Error).message??problem))}
  finally{lock.current=false;setSending(false)}
 }
 const awardedCount=detail?.staff.filter(person=>person.awarded).length??0
 return <TaskDialog title={mission.label+' · '+serviceDateLabel(day)} onClose={onClose} busy={busy||sending}>
  {noticeFeedback&&<p role="status">{noticeFeedback}</p>}
  {noticeError&&<p role="alert">{noticeError}</p>}
  {error&&<p role="alert">{error} <button type="button" disabled={busy} onClick={()=>setRetry(value=>value+1)}>Refresh mission</button></p>}
  {!detail&&!error&&<p role="status">Loading staff progress…</p>}
  {detail&&(detail.staff.length===0?<p>No staff assigned to this mission.</p>:<>
   <p><QuestBadgeMark design={detail.badge}/> {safeQuestBadge(detail.badge).title}</p>
   <p>Badges awarded · {awardedCount}. Completion reflects the work currently recorded for this shift.</p>
   {[true,false].map(done=>{
    const staff=detail.staff.filter(person=>person.done===done)
    return <section key={String(done)}><h3>{done?'Completed':'Still to do'} · {staff.length}</h3>
     {staff.length>0?<ul className="crew-mission-staff">{staff.map(person=><li key={person.user_id}>
      {mission.key==='tasks'?<details className="crew-mission-task-details">
       <summary>{person.name}</summary>
       {person.unfinished_task_lists?.length?person.unfinished_task_lists.map(list=><div key={list.id}>
        <strong>{list.title}</strong>
        <ul>{list.items.map((item,index)=><li key={index}>{item}</li>)}</ul>
       </div>):<p>{person.unfinished_task_lists?'No unfinished checklist items.':'Checklist details are unavailable.'}</p>}
      </details>:<strong>{person.name}</strong>}
      {person.awarded?<span>{person.done?'Badge awarded':'Badge awarded · work still open'}</span>:done&&<button type="button" disabled={busy||sending} aria-label={'Award badge to '+person.name} onClick={()=>void award(person)}>Award badge</button>}
      {!done&&day<=serviceDay()&&(sent[person.user_id]?<span>Notice sent</span>:
        <button type="button" disabled={busy||sending} aria-label={'Send missed-deadline notice to '+person.name}
          onClick={()=>void sendNotice(person)}>Send missed-deadline notice</button>)}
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
 const revision=useMissionRefresh(location,day)+refresh
 useEffect(()=>{
  if(document.visibilityState==='hidden')return
  let live=true
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),15000)
  void Promise.resolve(supabase.rpc('crew_quest_progress',{p_location_id:location,p_day:day}).abortSignal(controller.signal)).then(result=>{
   if(!live)return
   if(result.error)setError(true)
   else{setProgress(result.data);setError(false)}
  }).finally(()=>clearTimeout(timeout))
  return()=>{live=false;clearTimeout(timeout);controller.abort()}
 },[location,day,revision])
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
  {selected&&canManage&&<MissionStaff key={location+day+selected.key} location={location} day={day} mission={selected} revision={revision} onClose={()=>setSelected(null)}
   onAward={()=>{setRefresh(value=>value+1);onAward()}}/>}
 </section>
}
