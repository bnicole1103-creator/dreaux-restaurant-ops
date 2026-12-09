import {useEffect,useState} from 'react'
import {inquiryStudio} from '../lib/inquiryConnection'
import {serviceDay} from '../lib/serviceDay'
import {supabase} from '../lib/supabase'

type Activity = {
  id:number
  happened_at:string
  action:string
  detail:string|null
  actor_name:string
}

const activityTime=new Intl.DateTimeFormat('en-US',{
  timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',
})

export function FloorActivityLog({location}:{location:string}){
  const [day,setDay]=useState(serviceDay)
  const [mine,setMine]=useState(false)
  const [revision,setRevision]=useState(0)
  const [state,setState]=useState<{key:string;rows:Activity[];error:string}>()
  const key=JSON.stringify([location,day,mine,revision])

  useEffect(()=>{
    const controller=new AbortController()
    void supabase.rpc('floor_activity_log',{
      p_location_id:location,p_day:day,p_mine:mine,
    }).abortSignal(controller.signal).then(({data,error})=>{
      if(!controller.signal.aborted)setState({key,rows:data??[],error:error?.message??''})
    })
    return ()=>controller.abort()
  },[key,location,day,mine])

  const current=state?.key===key?state:null
  return <>
    <div className="form-grid">
      <label>Service date <input type="date" value={day} max={serviceDay()}
        onChange={event=>{if(event.target.value)setDay(event.target.value)}}/></label>
      <label><input type="checkbox" checked={mine} onChange={event=>setMine(event.target.checked)}/> My activity only</label>
    </div>
    <button type="button" onClick={()=>setRevision(value=>value+1)}>Refresh log</button>
    {!current?<p role="status">Loading activity…</p>:current.error?<p role="alert">{current.error}</p>:
      current.rows.length?<ol>{current.rows.map(row=><li key={row.id}>
        <strong>{row.action}</strong>{row.detail&&<> · {row.detail}</>}
        <div>{row.actor_name} · <time dateTime={row.happened_at}>{activityTime.format(new Date(row.happened_at))}</time></div>
      </li>)}</ol>:<p>No floor activity recorded for this service date.</p>}
    {current?.rows.length===200&&<p>Showing the latest 200 entries for this date.</p>}
  </>
}

export function FloorGuestForms({location,onAddReservation}:{location:string;onAddReservation:()=>void}){
  const [result,setResult]=useState<{key:string|null;error:string}>()
  useEffect(()=>{
    const controller=new AbortController()
    void supabase.rpc('floor_guest_form_links',{p_location_id:location}).abortSignal(controller.signal)
      .then(({data,error})=>{
        if(!controller.signal.aborted)setResult({key:data?.walkin??null,error:error?.message??''})
      })
    return ()=>controller.abort()
  },[location])

  return <ul>
    <li><button type="button" onClick={onAddReservation}>Add a reservation</button></li>
    <li><a href={inquiryStudio} target="_blank" rel="noreferrer">Open guest reservation request ↗</a></li>
    <li>{result?.key?<a href={'/walk-in/'+result.key} target="_blank" rel="noreferrer">Open guest walk-in check-in ↗</a>:
      result?.error?<span role="alert">{result.error}</span>:
      result?'Walk-in check-in is disabled.':<span role="status">Loading walk-in form…</span>}</li>
  </ul>
}
