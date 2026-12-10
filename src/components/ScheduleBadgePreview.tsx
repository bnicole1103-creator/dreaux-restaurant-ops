import {useId,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

type Badge={badge_key:string;label:string;earned:number}

export function ScheduleBadgePreview({location,employee}:{location:string;employee:{id:string;name:string}}){
 const id=useId()
 const [open,setOpen]=useState(false)
 const [badges,setBadges]=useState<Badge[]>()
 const [failed,setFailed]=useState(false)
 const loading=useRef(false)

 async function show(){
  setOpen(true)
  if(badges||loading.current)return
  loading.current=true
  setFailed(false)
  try{
   const result=await supabase.rpc('schedule_employee_badges',{p_location_id:location,p_user_id:employee.id})
    .abortSignal(AbortSignal.timeout(10000))
   if(result.error)throw result.error
   setBadges(result.data)
  }catch{setFailed(true)}
  finally{loading.current=false}
 }

 return <div className="schedule-badge-preview" onPointerLeave={event=>{if(event.pointerType==='mouse'&&!event.currentTarget.contains(document.activeElement))setOpen(false)}}>
  <button type="button" aria-expanded={open} aria-controls={id} aria-label={employee.name+' earned badges'}
   onPointerEnter={event=>{if(event.pointerType==='mouse')void show()}} onFocus={()=>void show()}
   onBlur={()=>setOpen(false)} onClick={()=>void show()}
   onKeyDown={event=>{if(event.key==='Escape')setOpen(false)}}>{employee.name}</button>
  {open&&<div className="schedule-badge-popover" id={id} role="status">
   <strong>Badges earned</strong>
   {failed?<span>Badge preview unavailable.</span>:!badges?<span>Loading…</span>:badges.length===0?<span>No badges earned yet.</span>:
    <ul>{badges.slice(0,5).map(badge=><li key={badge.badge_key}>{badge.label} ×{badge.earned}</li>)}</ul>}
  </div>}
 </div>
}
