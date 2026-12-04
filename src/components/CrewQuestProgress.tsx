import {useEffect,useState} from 'react'
import {Trophy} from 'lucide-react'
import {supabase} from '../lib/supabase'
import {serviceDateLabel} from '../lib/serviceDay'
import {shiftQuestMissions} from './CrewShiftQuest'
import './CrewShiftQuest.css'

type Total = {assigned:number;done:number}
type TeamProgress = {scheduled:number;missions:Record<string,Total|undefined>}

export function CrewQuestProgress({location,day}:{location:string;day:string}){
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
   {shiftQuestMissions.map(({key,label,icon:Icon})=>{
    const row=progress.missions[key]
    return <li key={key}><Icon size={17} aria-hidden="true"/><span>{label}</span>
     <small>{row?.assigned?`${row.done} / ${row.assigned} staff complete`:'Unassigned'}</small>
    </li>
   })}
  </ul>}</>:!error&&<p role="status">Checking team progress…</p>}
 </section>
}
