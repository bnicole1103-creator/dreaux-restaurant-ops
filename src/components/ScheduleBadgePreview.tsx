import {useId,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

type Badge={badge_key:string;label:string;earned:number}
type Performance={badges:Badge[];missed_notices:Record<string,number>;manager_reviews?:{count:number;total:number|null;possible:number}}
const noticeTypes=[
 ['preshift','Pre-shift'],['quiz','Quiz'],['tasks','Task list'],['sales','Sales target'],['challenge','Challenge'],
] as const

export function ScheduleBadgePreview({location,employee}:{location:string;employee:{id:string;name:string}}){
 const id=useId()
 const [open,setOpen]=useState(false)
 const [performance,setPerformance]=useState<Performance>()
 const [failed,setFailed]=useState(false)
 const loading=useRef(false)

 async function show(){
  setOpen(true)
  if(performance||loading.current)return
  loading.current=true
  setFailed(false)
  try{
   const result=await supabase.rpc('schedule_employee_performance',{p_location_id:location,p_user_id:employee.id})
    .abortSignal(AbortSignal.timeout(10000))
   if(result.error)throw result.error
   setPerformance(result.data)
  }catch{setFailed(true)}
  finally{loading.current=false}
 }

 return <div className="schedule-badge-preview" onPointerLeave={event=>{if(event.pointerType==='mouse'&&!event.currentTarget.contains(document.activeElement))setOpen(false)}}>
  <button type="button" aria-expanded={open} aria-controls={id} aria-label={employee.name+' performance preview'}
   onPointerEnter={event=>{if(event.pointerType==='mouse')void show()}} onFocus={()=>void show()}
   onBlur={()=>setOpen(false)} onClick={()=>void show()}
   onKeyDown={event=>{if(event.key==='Escape')setOpen(false)}}>{employee.name}</button>
  {open&&<div className="schedule-badge-popover" id={id} role="status">
   {failed?<span>Performance preview unavailable.</span>:!performance?<span>Loading…</span>:<>
    <strong>Manager review total</strong>
    <span>{performance.manager_reviews?.count
     ?performance.manager_reviews.total+' / '+performance.manager_reviews.possible+' · '+performance.manager_reviews.count+' '+(performance.manager_reviews.count===1?'review':'reviews')
     :'No manager reviews yet'}</span>
    <strong>Badges earned</strong>
    {performance.badges.length===0?<span>No badges earned yet.</span>:
     <ul>{performance.badges.slice(0,5).map(badge=><li key={badge.badge_key}>{badge.label} ×{badge.earned}</li>)}</ul>}
    <strong>Missed-mission notices sent</strong>
    <ul>{noticeTypes.map(([key,label])=><li key={key}>{label} · {performance.missed_notices[key]??0}</li>)}</ul>
   </>}

  </div>}
 </div>
}
