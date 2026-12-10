import {OfficialScheduleEditor} from '../components/OfficialScheduleEditor'
import {officialScheduleEnabled,refreshImportedSchedule} from '../lib/officialSchedule'
import {useAppAccess} from '../components/AppAccess'
import {CrewBadgeWall} from '../components/CrewBadgeWall'
import {CrewShiftQuest} from '../components/CrewShiftQuest'
import {CrewQuestProgress} from '../components/CrewQuestProgress'
import {moods} from '../lib/crewMoods'
import {PersonalDecor} from '../components/PersonalSpace'
import {personalSpaceStyle,safePersonalConfig} from '../lib/personalSpace'
import {TeamProfileName} from '../components/TeamProfileName'
import {CrewScheduleTools} from '../components/CrewScheduleTools'
import {nameStyle,profileWallStyle} from '../lib/chatWallStyle'
import {useCallback,useEffect,useRef,useState} from 'react'
import {Link,useSearchParams,useLocation,useNavigate} from 'react-router-dom'
import {supabase} from '../lib/supabase'
import {loadTenantData} from '../lib/tenant'
import {calendarToday,validDay,addDays,dateLabel,shiftClock,weekDays} from '../lib/calendarDates'
import {serviceDay} from '../lib/serviceDay'
import type {CalendarShift} from '../components/CalendarData'
import './CrewSchedulePage.css'
const message=(e:unknown)=>String((e as {message?:string})?.message??e)
const quickThoughts = [
 '☕ Coffee first, then we got this.',
 '🍋 Ready to shake things up.',
 '🎯 Let’s hit that goal together.',
 '🍽️ Smooth service, good vibes.',
 '🙌 Who deserves a shout-out today?',
 '🎷 Bringing the Bywater energy.',
 '✨ Small wins count. What’s yours?',
 '💪 I can help wherever you need me.',
] as const

type Crew=CalendarShift&{user_id:string|null;photo:string|null;mood:string|null;thought:string|null;wall_style?:unknown;personal_space?:unknown}
type RoomData={my_personal_space?:unknown;my_wall_style?:unknown;chat_name_ready?:boolean;chat_full_name?:string;me:string;can_crew:boolean;can_chat:boolean;crew:Crew[];synced_at:string|null;schedule_error:string|null;my_mood:{mood:string|null;thought:string}|null;my_photo:string|null}
async function rpc<T>(name:string,args:Record<string,unknown>):Promise<T>{
 const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined
 try{const r=await Promise.race([supabase.rpc(name,args).abortSignal(controller.signal),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{reject(Error('The server did not confirm the request. Please try again.'));controller.abort()},25000)})]);if(r.error)throw r.error;return r.data as T}finally{if(timer)clearTimeout(timer)}
}
function Avatar({photo,name}:{photo:string|null;name:string}){const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[photo]);return photo&&!failed?<img className="crew-avatar" src={photo} alt={name} onError={()=>setFailed(true)}/>:<span className="crew-avatar crew-initials" aria-label={name}>{name.trim().split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase()||'?'}</span>}
function WeekSchedule({location,date,refresh,disabled,official,onDate}:{location:string;date:string;refresh:number;disabled:boolean;official:boolean;onDate:(day:string)=>void}){
 const days=weekDays(date),start=days[0],end=days[6]
 type WeekPreview=Record<string,{crew:CalendarShift[];synced:boolean;error:string|null}>
 const [week,setWeek]=useState<WeekPreview>({})
 const [loading,setLoading]=useState(true)
 useEffect(()=>{
  let active=true
  setLoading(true)
  setWeek({})
  void rpc<WeekPreview>('staff_week_schedule',{p_location_id:location,p_week_start:start})
   .then(rows=>{if(active)setWeek(rows)})
   .catch(error=>{
    if(active)setWeek(Object.fromEntries(weekDays(start).map(day=>[day,{crew:[],synced:false,error:message(error)}])))
   }).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false}
 },[location,start,refresh])
 return <section data-design-block="schedule.week" data-layout-item="true" data-layout-label="Weekly schedule" className="crew-week" aria-label="Weekly staff schedule"><div className="crew-week-heading"><div><p className="eyebrow">Weekly schedule</p><h2>{dateLabel(start,true)} – {dateLabel(end,true)}</h2></div><div className="crew-week-nav"><button type="button" aria-label="Previous week" disabled={disabled||addDays(start,-7)<addDays(calendarToday(),-366)} onClick={()=>onDate(addDays(date,-7))}>←</button><button type="button" aria-label="Next week" disabled={disabled||addDays(end,7)>addDays(calendarToday(),366)} onClick={()=>onDate(addDays(date,7))}>→</button></div></div><p className="crew-meta">All shifts shown in Central time. Choose a day to open its Mood Wall.{loading?' Updating the week…':''}</p><div className="crew-week-preview" aria-label="Weekly schedule preview">{days.map(day=>{
 const entry=week[day]
 const shifts=entry?.crew??[]
 const describe=(shift:CalendarShift,full=false)=><li key={shift.id} className="crew-week-preview-shift">
  <span>{shift.name}</span>
  <small>{shiftClock(shift.start)} – {shift.close?'Close':shift.business_decline?'Business decline':shiftClock(shift.end)}</small>
  {full&&(shift.role||shift.station)&&<small>{[shift.role,shift.station].filter(Boolean).join(' · ')}</small>}
 </li>
 return <article key={day} className="crew-week-preview-day" data-selected={day===date}>
  <button type="button" disabled={disabled} aria-pressed={day===date} onClick={()=>onDate(day)}>
   {dateLabel(day,true)}
  </button>
  {entry?.error?<small>Unavailable</small>:!entry?<small>Loading…</small>:shifts.length?<>
   <ul>{shifts.slice(0,4).map(shift=>describe(shift))}</ul>
   {shifts.length>4&&<details className="crew-day-shifts">
    <summary aria-label={'+ '+(shifts.length-4)+' more shifts for '+dateLabel(day,true)}>+{shifts.length-4} more {shifts.length===5?'shift':'shifts'}</summary>
    <ul>{shifts.slice(4).map(shift=>describe(shift,true))}</ul>
   </details>}
  </>:<small>{entry.synced?'Off':official?'Not published':'Not synced'}</small>}
 </article>
 })}</div></section>
}
async function smallPhoto(file:File){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)throw Error('Choose a JPG, PNG or WebP photo under 10 MB.')
 const url=URL.createObjectURL(file)
 try{const img=new Image();img.src=url;await img.decode();const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;const ctx=canvas.getContext('2d');if(!ctx)throw Error('Photo editing is unavailable on this device.');const size=Math.min(img.width,img.height);ctx.fillStyle='#fff';ctx.fillRect(0,0,256,256);ctx.drawImage(img,(img.width-size)/2,(img.height-size)/2,size,size,0,0,256,256);const data=canvas.toDataURL('image/jpeg',.8);if(data.length>180000)throw Error('This photo is too large. Choose a smaller photo.');return data}finally{URL.revokeObjectURL(url)}
}
export function CrewSchedulePage(){
 const [params,setParams]=useSearchParams(),day=params.get('date');const date=day&&validDay(day)?day:calendarToday()
 const [location,setLocation]=useState(''),[error,setError]=useState('')
 useEffect(()=>{let live=true;void loadTenantData().then(t=>{if(!t.locations[0])throw Error('No active location.');if(live)setLocation(t.locations[0].id)}).catch(e=>{if(live)setError(message(e))});return()=>{live=false}},[])
 return <section data-design-block="schedule.layout" data-layout-group="schedule.layout" data-layout-label="Schedule sections" className="page crew-page"><p className="eyebrow">Your shift, together</p><h1>Schedule & crew</h1>{error&&<p role="alert">{error}</p>}{!location&&!error&&<p role="status">Loading your location…</p>}{location&&<CrewRoom key={location+date} location={location} date={date} onDate={value=>setParams({date:value})}/>}</section>
}
function CrewRoom({location,date,onDate}:{location:string;date:string;onDate:(date:string)=>void}){
 const [params]=useSearchParams()
 const route=useLocation(),navigate=useNavigate()
 useEffect(()=>{
  if(route.state?.shareShiftQuest)navigate('/?chat-date='+date+'#crew-feed',{replace:true,state:{shareShiftQuest:true}})
 },[date,route.state,navigate])
 const access=useAppAccess()
 const [official,setOfficial]=useState<boolean|null>(null)
 const [weekEditor,setWeekEditor]=useState(false)
 useEffect(()=>{
  let active=true
  const check=()=>void officialScheduleEnabled(location).then(value=>{if(active)setOfficial(value)}).catch(()=>{})
  check()
  window.addEventListener('focus',check)
  window.addEventListener('crew-schedule-changed',check)
  return()=>{active=false;window.removeEventListener('focus',check);window.removeEventListener('crew-schedule-changed',check)}
 },[location])
 const [badgeRefresh,setBadgeRefresh]=useState(0)
 const [data,setData]=useState<RoomData|null>(null),[error,setError]=useState(''),[actionError,setActionError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[syncing,setSyncing]=useState(false),[syncError,setSyncError]=useState(''),[notice,setNotice]=useState('')
 const [mood,setMood]=useState(''),[thought,setThought]=useState('')
 const [scheduleDirty,setScheduleDirty]=useState(false),[scheduleBusy,setScheduleBusy]=useState(false),[coverageOpen,setCoverageOpen]=useState(false),[weekRefresh,setWeekRefresh]=useState(0)
 const moodEdited=useRef(false),lock=useRef(false),live=useRef(true),seq=useRef(0)
 const load=useCallback(async()=>{const ticket=++seq.current;try{const next=await rpc<RoomData>('crew_room_load',{p_location_id:location,p_date:date,p_before:0});if(!live.current||ticket!==seq.current)return;setData(next);setError('');if(!moodEdited.current){setMood(next.my_mood?.mood??'');setThought(next.my_mood?.thought??'')}}catch(e){if(live.current&&ticket===seq.current)setError(message(e))}finally{if(live.current&&ticket===seq.current)setLoading(false)}},[location,date])
 useEffect(()=>{live.current=true;void load();const refresh=()=>{if(document.visibilityState==='visible')void load()};const timer=setInterval(refresh,8000);window.addEventListener('focus',refresh);return()=>{live.current=false;seq.current++;clearInterval(timer);window.removeEventListener('focus',refresh)}},[load])
 const sync=useCallback(async()=>{setSyncing(true);setSyncError('');try{const r=await refreshImportedSchedule('crew-schedule',{location_id:location,from:weekDays(date)[0],to:weekDays(date)[6]});if(r?.error)throw Error('Could not refresh 7shifts. Showing the last saved schedule.');if(r?.data?.error)throw Error(r.data.error)}catch(e){if(live.current)setSyncError(message(e))}finally{if(live.current){setSyncing(false);setWeekRefresh(v=>v+1);await load()}}},[location,date,load])
 // Sync once after crew access is known; regular room polling does not hit 7shifts.
 const synced=useRef(false)
 useEffect(()=>{if(data?.can_crew&&official===false&&!synced.current){synced.current=true;void sync()}},[data?.can_crew,official,sync])
 async function mutate(work:()=>Promise<unknown>,success:string){if(lock.current)return;lock.current=true;setBusy(true);setNotice('');setActionError('');try{await work();if(live.current){setNotice(success);await load()}}catch(e){if(live.current)setActionError(message(e))}finally{lock.current=false;if(live.current)setBusy(false)}}
 const people=(()=>{
  const all=new Map<string,Crew>()
  for(const person of data?.crew??[])all.set(person.user_id??person.employee_key??person.id,person)
  if(data?.can_chat&&!all.has(data.me)){
   all.set(data.me,{id:'thought:'+data.me,user_id:data.me,name:data.chat_full_name??'My profile',
    photo:data.my_photo,mood:data.my_mood?.mood??null,thought:data.my_mood?.thought??null,assigned:false,
    role:'',station:'',start:'',end:'',close:false,business_decline:false})
  }
  return [...all.values()]
 })()
 const focusedSpeaker=useRef('')
 useEffect(()=>{const speaker=params.get('speaker');if(!speaker||!data||loading)return;const key=date+':'+speaker;if(focusedSpeaker.current===key)return;const row=[...document.querySelectorAll<HTMLElement>('[data-crew-speaker]')].find(n=>n.dataset.crewSpeaker===speaker);if(row){focusedSpeaker.current=key;row.scrollIntoView({block:'center'});row.focus({preventScroll:true})}},[data,loading,date,params])
 function changeDay(value:string){if(!validDay(value)||busy||scheduleBusy)return;if((moodEdited.current||scheduleDirty)&&!window.confirm('Leave this day and discard your unsaved thoughts or schedule changes?'))return;onDate(value)}
 return <>
 {data?.can_crew&&<>
  {official&&<p><strong>Official staff schedule</strong></p>}
  {access.manager&&access.can('schedule','manage')&&<button type="button" disabled={scheduleBusy||scheduleDirty}
   onClick={()=>setWeekEditor(true)}>Build weekly schedule</button>}
 </>}
 {weekEditor&&<OfficialScheduleEditor key={location+date} location={location} date={date}
  onClose={()=>setWeekEditor(false)} onPublished={()=>{
   setWeekEditor(false);setOfficial(true);setNotice('Schedule published. Staff can see it now.')
   setWeekRefresh(value=>value+1);void load()
  }}/>}
 {data?.can_crew&&<WeekSchedule location={location} date={date} refresh={weekRefresh} official={official===true}
  disabled={busy||scheduleBusy} onDate={changeDay}/>}
 {data&&(data.can_crew||data.can_chat)&&<CrewQuestProgress key={location+date} location={location} day={date} onAward={()=>setBadgeRefresh(value=>value+1)}/>}
 <div className="crew-day-controls"><button type="button" aria-label="Previous day" disabled={busy||scheduleBusy} onClick={()=>changeDay(addDays(date,-1))}>←</button><label>Shift date<input type="date" value={date} min={addDays(calendarToday(),-366)} max={addDays(calendarToday(),366)} disabled={busy||scheduleBusy} onChange={e=>changeDay(e.target.value)}/></label><button type="button" aria-label="Next day" disabled={busy||scheduleBusy} onClick={()=>changeDay(addDays(date,1))}>→</button><button type="button" disabled={busy||scheduleBusy} onClick={()=>changeDay(calendarToday())}>Today</button></div>
 <h2>{dateLabel(date)}</h2><p className="crew-intro">Your shifts and crew thoughts.</p>
 {loading&&<p role="status">Loading the crew room…</p>}{error&&<p className="crew-alert" role="alert">{error} <button type="button" onClick={()=>void load()}>Retry</button></p>}{actionError&&<p className="crew-alert" role="alert">{actionError}</p>}{notice&&<p role="status">{notice}</p>}
 {data?.can_crew&&<>
 <div className="crew-coverage-launch"><button type="button" disabled={busy} onClick={()=>{if(coverageOpen&&scheduleDirty&&!window.confirm('Discard unsaved schedule edits?'))return;setCoverageOpen(v=>!v)}}>{coverageOpen?'Hide schedule hours':'Confirm schedule hours / manage coverage'}</button><span className="crew-meta">Edit the day or request approved coverage.</span></div>
 {coverageOpen&&<CrewScheduleTools location={location} date={date} disabled={busy} onChanged={()=>{void load();setWeekRefresh(v=>v+1)}} onDirty={setScheduleDirty} onBusy={setScheduleBusy}/>}
 </>}
 {data&&(data.can_crew||data.can_chat)&&<section data-design-block="schedule.crew.chat" data-layout-item="true" data-layout-label="Mood Wall" className="crew-wall crew-thought-wall" id="crew-chat" aria-label="Mood Wall">
  <div className="crew-heading"><h2>Mood Wall <span className="crew-room-count">{people.length} in the crew</span></h2>
   {data.can_crew&&official===false&&<button type="button" disabled={syncing||busy} onClick={()=>void sync()}>{syncing?'Refreshing…':'Refresh 7shifts'}</button>}
  </div>
  {!official&&(syncError||data.schedule_error)&&<p role="alert">{syncError||data.schedule_error}</p>}
  <p className="crew-meta">{dateLabel(date,true)}{data.can_chat&&<> · <Link to={'/?chat-date='+date+'#crew-feed'}>Open Crew Wall on Home</Link></>}</p>
  {data.can_chat&&date===serviceDay()&&data.me&&<details><summary>My challenge and badge</summary><CrewShiftQuest compact key={data.me} location={location} user={data.me} badge={safePersonalConfig(data.my_personal_space).questBadge}
   canShare={data.chat_name_ready!==false&&!busy} onShare={()=>navigate('/#crew-feed',{state:{shareShiftQuest:true}})}/></details>}
  <Link to="/my-badges">My Badges</Link>
  {data.can_chat&&<CrewBadgeWall key={location+date} location={location} date={date} revision={badgeRefresh}/>}
  <div className="crew-list" aria-label="Mood Wall thought bubbles">{people.map(person=>{
   const badge=moods.find(m=>m[0]===person.mood)
   const shifts=data.crew.filter(s=>person.user_id?s.user_id===person.user_id:(s.employee_key??s.id)===(person.employee_key??person.id))
   const mine=person.user_id===data.me
   const decor=person.personal_space??(mine?data.my_personal_space:undefined)
   const style=person.wall_style??(mine?data.my_wall_style:undefined)
   return <article className={'crew-card crew-person-row personal-row'+(params.get('speaker')===person.user_id?' crew-speaker-selected':'')}
    data-crew-speaker={person.user_id??undefined} tabIndex={-1} style={decor?personalSpaceStyle(decor):undefined}
    key={person.user_id??person.employee_key??person.id}>
    <Avatar photo={person.photo} name={person.name}/>
    <div className="crew-person-details crew-person-personal" style={data.can_chat?profileWallStyle(style):undefined}>
     <PersonalDecor config={decor}/>
     <h3><TeamProfileName locationId={location} userId={person.user_id} employeeKey={person.employee_key} name={person.name}><span style={data.can_chat?nameStyle(style):undefined}>{person.name}</span></TeamProfileName>{mine?' · You':''}</h3>
     <div className="crew-bubble">{badge?<span>{badge[1]} {badge[2]}</span>:!person.thought&&<span>No mood or thought shared yet</span>}{person.thought&&<p>{person.thought}</p>}</div>
     {shifts.map(s=><div className="crew-shift" key={s.id}><strong>{s.role}{s.station?' · '+s.station:''}</strong><span>{shiftClock(s.start)} – {s.close?'Close':s.business_decline?'Business decline':shiftClock(s.end)}</span></div>)}
     {!shifts.length&&<small>Not scheduled this day</small>}
     {!person.user_id&&<small>App profile not linked yet</small>}
    </div>
   </article>
  })}</div>
  {!people.length&&<p className="crew-meta">No crew scheduled for this day.</p>}
 </section>}
 {data?.can_crew&&<details className="crew-my-status" open><summary>My photo & thoughts</summary><fieldset disabled={busy}><div className="crew-my-photo"><Avatar photo={data.my_photo} name="You"/><label>Change my photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const file=e.target.files?.[0];if(file)void mutate(async()=>rpc('crew_photo_save',{p_location_id:location,p_photo:await smallPhoto(file)}),'Profile photo saved.');e.target.value=''}}/></label><button type="button" onClick={()=>void mutate(()=>rpc('crew_photo_save',{p_location_id:location,p_photo:null}),'Using your existing profile photo.')}>Use existing photo</button></div><p className="crew-meta">This photo appears on your crew cards and messages. Your thoughts are shared for the selected date.</p><form onSubmit={e=>{e.preventDefault();void mutate(async()=>{await rpc('crew_mood_save',{p_location_id:location,p_date:date,p_mood:mood||null,p_thought:thought});moodEdited.current=false;window.dispatchEvent(new Event('crew-chat-updated'))},'Mood and thoughts saved.')}}><p>Share a mood, a thought, or both.</p><label>Mood (optional)<select value={mood} onChange={e=>{setMood(e.target.value);moodEdited.current=true}}><option value="">No mood</option>{moods.map(m=><option key={m[0]} value={m[0]}>{m[1]} {m[2]}</option>)}</select></label><label>My thoughts (optional)<input maxLength={120} placeholder="What’s on your mind for this shift?" value={thought} onChange={e=>{setThought(e.target.value);moodEdited.current=true}}/></label><small>{thought.length}/120</small><label>Quick thoughts<select value="" onChange={e=>{
 const suggestion=e.target.value
 if(!suggestion)return
 setThought(suggestion)
 moodEdited.current=true
 }}><option value="">Choose a thought to edit or save</option>{quickThoughts.map(suggestion=><option key={suggestion}>{suggestion}</option>)}</select></label><button type="submit">{busy?'Saving…':'Save mood / thought'}</button></form></fieldset></details>}
 </>
}
