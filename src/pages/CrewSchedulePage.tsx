import {InlineMessage, galleryAssets} from '../components/InlineGenmoji'
import {CrewBadgeWall} from '../components/CrewBadgeWall'
import {shiftQuestBadgeMessage} from '../lib/shiftQuest'
import {CrewShiftQuest} from '../components/CrewShiftQuest'
import {CrewQuestProgress} from '../components/CrewQuestProgress'
import {moods} from '../lib/crewMoods'
import {CrewChatComposer} from '../components/CrewChatComposer'
import {CrewMessageMedia} from '../components/CrewMessageMedia'
import type {CrewMediaAsset} from '../lib/crewMedia'
import {PersonalDecor,PersonalSpaceEditor} from '../components/PersonalSpace'
import {personalSpaceStyle,safePersonalConfig} from '../lib/personalSpace'
import {TeamProfileName} from '../components/TeamProfileName'
import {CrewScheduleTools} from '../components/CrewScheduleTools'
import {ChatWallStyleEditor} from '../components/ChatWallStyleEditor'
import {chatWallBackground,defaultChatStyle,nameStyle,responseStyle,bubbleStyle,profileWallStyle,type ChatWallStyle} from '../lib/chatWallStyle'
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
type Chat={media?:CrewMediaAsset[];personal_space?:unknown;id:string;user_id:string;name:string;photo:string|null;body:string;created_at:string;can_remove:boolean;wall_style?:ChatWallStyle}
type RoomData={my_personal_space?:unknown;my_wall_style?:unknown;chat_name_ready?:boolean;chat_full_name?:string;me:string;can_crew:boolean;can_chat:boolean;crew:Crew[];messages:Chat[];has_older:boolean;synced_at:string|null;schedule_error:string|null;my_mood:{mood:string;thought:string}|null;my_photo:string|null}
async function rpc<T>(name:string,args:Record<string,unknown>):Promise<T>{
 const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined
 try{const r=await Promise.race([supabase.rpc(name,args).abortSignal(controller.signal),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{reject(Error('The server did not confirm the request. Please try again.'));controller.abort()},25000)})]);if(r.error)throw r.error;return r.data as T}finally{if(timer)clearTimeout(timer)}
}
function Avatar({photo,name}:{photo:string|null;name:string}){const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[photo]);return photo&&!failed?<img className="crew-avatar" src={photo} alt={name} onError={()=>setFailed(true)}/>:<span className="crew-avatar crew-initials" aria-label={name}>{name.trim().split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase()||'?'}</span>}
function WeekSchedule({location,date,refresh,disabled,onDate,expanded,onToggle}:{location:string;date:string;refresh:number;disabled:boolean;onDate:(day:string)=>void;expanded:boolean;onToggle:(open:boolean)=>void}){
 const days=weekDays(date),start=days[0],end=days[6]
 const [week,setWeek]=useState<Record<string,{crew:Crew[];synced:boolean;error:string|null}>>({}),[loading,setLoading]=useState(true)
 useEffect(()=>{let active=true;setLoading(true);void Promise.all(days.map(async day=>{try{const room=await rpc<RoomData>('crew_room_load',{p_location_id:location,p_date:day,p_before:null});return [day,{crew:room.crew,synced:!!room.synced_at,error:room.schedule_error}] as const}catch(e){return [day,{crew:[],synced:false,error:message(e)}] as const}})).then(rows=>{if(active){setWeek(Object.fromEntries(rows));setLoading(false)}});return()=>{active=false}},[location,start,refresh])
 return <section data-design-block="schedule.week" data-layout-item="true" data-layout-label="Weekly schedule" className="crew-week" aria-label="Weekly staff schedule"><div className="crew-week-heading"><div><p className="eyebrow">Weekly schedule</p><h2>{dateLabel(start,true)} – {dateLabel(end,true)}</h2></div><div className="crew-week-nav"><button type="button" aria-label="Previous week" disabled={disabled||addDays(start,-7)<addDays(calendarToday(),-366)} onClick={()=>onDate(addDays(date,-7))}>←</button><button type="button" aria-label="Next week" disabled={disabled||addDays(end,7)>addDays(calendarToday(),366)} onClick={()=>onDate(addDays(date,7))}>→</button></div></div><p className="crew-meta">All shifts shown in Central time. Choose a day to open its Crew Wall.{loading?' Updating the week…':''}</p><div className="crew-week-preview" aria-label="Weekly schedule preview">{days.map(day=>{
 const entry=week[day]
 const names=[...new Map(entry?.crew.map(shift=>[shift.user_id??shift.employee_key??shift.id,shift.name])).entries()]
 return <button key={day} type="button" disabled={disabled} aria-pressed={day===date} onClick={()=>onDate(day)}>
  <strong>{dateLabel(day,true)}</strong>
  {entry?.error?<small>Unavailable</small>:!entry?<small>Loading…</small>:names.length?<>
   {names.slice(0,4).map(([id,name])=><span className="crew-week-preview-name" key={id}>{name}</span>)}
   {names.length>4&&<small>+{names.length-4} more</small>}
  </>:<small>{entry.synced?'Off':'Not synced'}</small>}
 </button>
 })}</div><details className="crew-schedule-dropdown" open={expanded} onToggle={event=>onToggle(event.currentTarget.open)}>
 <summary>Full schedule</summary><div className="crew-week-days">{days.map(day=><button className="crew-week-day" type="button" key={day} aria-pressed={day===date} aria-label={'View '+dateLabel(day)} disabled={disabled} onClick={()=>onDate(day)}><span className="crew-week-date">{new Date(day+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'America/Chicago',weekday:'short',day:'numeric'})}{day===calendarToday()&&<small>Today</small>}</span>{week[day]?.error?<span className="crew-week-empty">Schedule unavailable</span>:week[day]?.crew.length?week[day].crew.map(shift=><span className="crew-week-shift" key={shift.id}><strong>{shift.name}</strong><small>{[shift.role,shift.station].filter(Boolean).join(' · ')}</small><small>{shiftClock(shift.start)} – {shift.close?'Close':shift.business_decline?'Business decline':shiftClock(shift.end)}</small></span>):<span className="crew-week-empty">{!week[day]?'Loading…':week[day].synced?'Off':'Not synced'}</span>}</button>)}</div></details></section>
}
async function smallPhoto(file:File){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)throw Error('Choose a JPG, PNG or WebP photo under 10 MB.')
 const url=URL.createObjectURL(file)
 try{const img=new Image();img.src=url;await img.decode();const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;const ctx=canvas.getContext('2d');if(!ctx)throw Error('Photo editing is unavailable on this device.');const size=Math.min(img.width,img.height);ctx.fillStyle='#fff';ctx.fillRect(0,0,256,256);ctx.drawImage(img,(img.width-size)/2,(img.height-size)/2,size,size,0,0,256,256);const data=canvas.toDataURL('image/jpeg',.8);if(data.length>180000)throw Error('This photo is too large. Choose a smaller photo.');return data}finally{URL.revokeObjectURL(url)}
}
export function CrewSchedulePage(){
 const [params,setParams]=useSearchParams(),day=params.get('date');const date=day&&validDay(day)?day:calendarToday()
 const [location,setLocation]=useState(''),[error,setError]=useState(''),[fullSchedule,setFullSchedule]=useState(false)
 useEffect(()=>{let live=true;void loadTenantData().then(t=>{if(!t.locations[0])throw Error('No active location.');if(live)setLocation(t.locations[0].id)}).catch(e=>{if(live)setError(message(e))});return()=>{live=false}},[])
 return <section data-design-block="schedule.layout" data-layout-group="schedule.layout" data-layout-label="Schedule sections" className="page crew-page"><p className="eyebrow">Your shift, together</p><h1>Schedule & crew</h1>{error&&<p role="alert">{error}</p>}{!location&&!error&&<p role="status">Loading your location…</p>}{location&&<CrewRoom key={location+date} location={location} date={date} fullSchedule={fullSchedule} onScheduleToggle={setFullSchedule} onDate={value=>setParams({date:value})}/>}</section>
}
function CrewRoom({location,date,onDate,fullSchedule,onScheduleToggle}:{location:string;date:string;onDate:(date:string)=>void;fullSchedule:boolean;onScheduleToggle:(open:boolean)=>void}){
 const [params]=useSearchParams()
 const route=useLocation(),navigate=useNavigate()
 const shareRequest=route.state?.shareShiftQuest===true
 const consumedShare=useRef('')
 const [badgeRefresh,setBadgeRefresh]=useState(0)
 const [data,setData]=useState<RoomData|null>(null),[error,setError]=useState(''),[actionError,setActionError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[syncing,setSyncing]=useState(false),[syncError,setSyncError]=useState(''),[notice,setNotice]=useState('')
 const [mood,setMood]=useState(''),[thought,setThought]=useState(''),[chatDirty,setChatDirty]=useState(false),[before,setBefore]=useState<string|null>(null),[removeId,setRemoveId]=useState('')
 const [scheduleDirty,setScheduleDirty]=useState(false),[scheduleBusy,setScheduleBusy]=useState(false),[coverageOpen,setCoverageOpen]=useState(false),[weekRefresh,setWeekRefresh]=useState(0)
 const [questDraft,setQuestDraft]=useState<{message:string}|null>(null)
 useEffect(()=>{
  if(!shareRequest||!data?.can_chat||consumedShare.current===route.key)return
  consumedShare.current=route.key
  setQuestDraft({message:shiftQuestBadgeMessage})
  navigate(route.pathname+route.search+route.hash,{replace:true,state:null})
 },[shareRequest,data?.can_chat,route,navigate])
 const [wallDraft,setWallDraft]=useState<ChatWallStyle>(defaultChatStyle)
 const moodEdited=useRef(false),lock=useRef(false),live=useRef(true),seq=useRef(0)
 const load=useCallback(async()=>{const ticket=++seq.current;try{const next=await rpc<RoomData>('crew_room_load',{p_location_id:location,p_date:date,p_before:before});if(!live.current||ticket!==seq.current)return;setData(next);setError('');if(!moodEdited.current){setMood(next.my_mood?.mood??'');setThought(next.my_mood?.thought??'')}}catch(e){if(live.current&&ticket===seq.current)setError(message(e))}finally{if(live.current&&ticket===seq.current)setLoading(false)}},[location,date,before])
 useEffect(()=>{live.current=true;void load();const refresh=()=>{if(document.visibilityState==='visible')void load()};const timer=setInterval(refresh,8000);window.addEventListener('focus',refresh);return()=>{live.current=false;seq.current++;clearInterval(timer);window.removeEventListener('focus',refresh)}},[load])
 const sync=useCallback(async()=>{setSyncing(true);setSyncError('');try{const r=await supabase.functions.invoke('crew-schedule',{body:{location_id:location,from:weekDays(date)[0],to:weekDays(date)[6]}});if(r.error)throw Error('Could not refresh 7shifts. Showing the last saved schedule.');if(r.data?.error)throw Error(r.data.error)}catch(e){if(live.current)setSyncError(message(e))}finally{if(live.current){setSyncing(false);setWeekRefresh(v=>v+1);await load()}}},[location,date,load])
 // Sync once after crew access is known; regular room polling does not hit 7shifts.
 const synced=useRef(false)
 useEffect(()=>{if(data?.can_crew&&!synced.current){synced.current=true;void sync()}},[data?.can_crew,sync])
 async function mutate(work:()=>Promise<unknown>,success:string){if(lock.current)return;lock.current=true;setBusy(true);setNotice('');setActionError('');try{await work();if(live.current){setNotice(success);await load()}}catch(e){if(live.current)setActionError(message(e))}finally{lock.current=false;if(live.current)setBusy(false)}}
 const people=(()=>{const all=new Map<string,Crew>();for(const person of data?.crew??[])all.set(person.user_id??person.employee_key??person.id,person);if(data?.can_chat){for(const post of data.messages)if(!all.has(post.user_id))all.set(post.user_id,{id:'chat:'+post.user_id,user_id:post.user_id,name:post.name,photo:post.photo,mood:null,thought:null,assigned:false,role:'',station:'',start:'',end:'',close:false,business_decline:false,employee_key:undefined});if(!all.has(data.me))all.set(data.me,{id:'chat:'+data.me,user_id:data.me,name:data.chat_full_name??'My profile',photo:data.my_photo,mood:data.my_mood?.mood??null,thought:data.my_mood?.thought??null,assigned:false,role:'',station:'',start:'',end:'',close:false,business_decline:false,employee_key:undefined})}return [...all.values()]})()
 const focusedSpeaker=useRef('')
 useEffect(()=>{const speaker=params.get('speaker');if(!speaker||!data||loading)return;const key=date+':'+speaker;if(focusedSpeaker.current===key)return;const row=[...document.querySelectorAll<HTMLElement>('[data-crew-speaker]')].find(n=>n.dataset.crewSpeaker===speaker);if(row){focusedSpeaker.current=key;row.scrollIntoView({block:'center'});row.focus({preventScroll:true})}},[data,loading,date,params])
 function changeDay(value:string){if(!validDay(value)||busy||scheduleBusy)return;if((chatDirty||moodEdited.current||scheduleDirty)&&!window.confirm('Leave this day and discard your unsaved message, thoughts or schedule changes?'))return;onDate(value)}
 return <>
 {data?.can_crew&&<WeekSchedule location={location} date={date} refresh={weekRefresh}
  disabled={busy||scheduleBusy} onDate={changeDay} expanded={fullSchedule} onToggle={onScheduleToggle}/>}
 {data&&(data.can_crew||data.can_chat)&&<CrewQuestProgress key={location+date} location={location} day={date} onAward={()=>setBadgeRefresh(value=>value+1)}/>}
 <div className="crew-day-controls"><button type="button" aria-label="Previous day" disabled={busy||scheduleBusy} onClick={()=>changeDay(addDays(date,-1))}>←</button><label>Shift date<input type="date" value={date} min={addDays(calendarToday(),-366)} max={addDays(calendarToday(),366)} disabled={busy||scheduleBusy} onChange={e=>changeDay(e.target.value)}/></label><button type="button" aria-label="Next day" disabled={busy||scheduleBusy} onClick={()=>changeDay(addDays(date,1))}>→</button><button type="button" disabled={busy||scheduleBusy} onClick={()=>changeDay(calendarToday())}>Today</button></div>
 <h2>{dateLabel(date)}</h2><p className="crew-intro">Your crew, your shift, your conversation.</p>
 {loading&&<p role="status">Loading the crew room…</p>}{error&&<p className="crew-alert" role="alert">{error} <button type="button" onClick={()=>void load()}>Retry</button></p>}{actionError&&<p className="crew-alert" role="alert">{actionError}</p>}{notice&&<p role="status">{notice}</p>}
 {data?.can_crew&&<>
 <div className="crew-coverage-launch"><button type="button" disabled={busy} onClick={()=>{if(coverageOpen&&scheduleDirty&&!window.confirm('Discard unsaved schedule edits?'))return;setCoverageOpen(v=>!v)}}>{coverageOpen?'Hide schedule hours':'Confirm schedule hours / manage coverage'}</button><span className="crew-meta">Edit the day or request approved coverage.</span></div>
 {coverageOpen&&<CrewScheduleTools location={location} date={date} disabled={busy} onChanged={()=>{void load();setWeekRefresh(v=>v+1)}} onDirty={setScheduleDirty} onBusy={setScheduleBusy}/>}
 </>}
 {data&&(data.can_crew||data.can_chat)&&<section data-design-block="schedule.crew.chat" data-layout-item="true" data-layout-label="Crew chat and daily crew" className="crew-wall" id="crew-chat" aria-label="Staff chat and daily crew"><div className="crew-heading"><h2>Staff chat <span className="crew-room-count">{people.length} in the crew</span></h2>{data.can_crew&&<button type="button" disabled={syncing||busy} onClick={()=>void sync()}>{syncing?'Refreshing…':'Refresh 7shifts'}</button>}</div>
 {(syncError||data.schedule_error)&&<p role="alert">{syncError||data.schedule_error}</p>}<p className="crew-meta"><span className="crew-room-dot" aria-hidden="true"/> Shift room · {dateLabel(date,true)} · Updates every 8 seconds</p>
 {data.can_chat&&date===serviceDay()&&data.me&&<details><summary>My challenge and badge</summary><CrewShiftQuest compact key={data.me} location={location} user={data.me} badge={safePersonalConfig(data.my_personal_space).questBadge}
  canShare={data.can_chat&&data.chat_name_ready!==false&&!busy} onShare={message=>setQuestDraft({message})}/></details>}
 <Link to="/my-badges">My Badges</Link>
 {data.can_chat&&<CrewBadgeWall key={location+date} location={location} date={date} revision={badgeRefresh}/>}
 {data.can_chat&&<div className="crew-chat-pages">{before&&<button type="button" onClick={()=>setBefore(null)}>Back to latest</button>}{data.has_older&&<button type="button" onClick={()=>setBefore(data.messages[0]?.id??null)}>Older messages</button>}</div>}
 <div className="crew-list" aria-label="Crew chat rows">{people.map(person=>{const badge=moods.find(m=>m[0]===person.mood);const shifts=data.crew.filter(s=>person.user_id?s.user_id===person.user_id:(s.employee_key??s.id)===(person.employee_key??person.id));const mine=person.user_id===data.me;const posts=data.messages.filter(m=>m.user_id===person.user_id);const decor=person.personal_space??posts[posts.length-1]?.personal_space??(mine?data.my_personal_space:undefined);const style=person.wall_style??posts[posts.length-1]?.wall_style??(mine?data.my_wall_style:undefined);return <article className={'crew-card crew-person-row personal-row'+(params.get('speaker')===person.user_id?' crew-speaker-selected':'')} data-crew-speaker={person.user_id??undefined} tabIndex={-1} style={decor?personalSpaceStyle(decor):undefined} key={person.user_id??person.employee_key??person.id}><Avatar photo={person.photo} name={person.name}/><div className="crew-person-details crew-person-personal" style={data.can_chat?profileWallStyle(style):undefined}><PersonalDecor config={decor}/><h3><TeamProfileName locationId={location} userId={person.user_id} employeeKey={person.employee_key} name={person.name}><span style={data.can_chat?nameStyle(style):undefined}>{person.name}</span></TeamProfileName>{mine?' · You':''}</h3><div className="crew-bubble">{badge?<span>{badge[1]} {badge[2]}</span>:!person.thought&&<span>No mood or thought shared yet</span>}{person.thought&&<p>{person.thought}</p>}</div>{shifts.map(s=><div className="crew-shift" key={s.id}><strong>{s.role}{s.station?' · '+s.station:''}</strong><span>{shiftClock(s.start)} – {s.close?'Close':s.business_decline?'Business decline':shiftClock(s.end)}</span></div>)}{!shifts.length&&<small>Not scheduled today · joining the chat</small>}{!person.user_id&&<small>App profile not linked yet</small>}</div><div className="crew-person-note crew-row-chat crew-chat" style={data.can_chat?chatWallBackground(style):undefined}>
 {data.can_chat&&<div className="crew-row-messages" aria-label={'Messages from '+person.name}>{!posts.length&&<p className="crew-meta">Start the conversation.</p>}{posts.map(m=><article className={'crew-message'+(mine?' crew-message-mine':'')} key={m.id}><div className="crew-message-body" style={bubbleStyle(m.wall_style)}><header><time dateTime={m.created_at}>{new Date(m.created_at).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',hour12:true})}</time></header>{(m.body!=='Shared photos or videos.'||!m.media?.length)&&<p style={responseStyle(m.wall_style)}><InlineMessage body={m.body} assets={m.media??[]} bucket="crew-chat-media"/></p>}{galleryAssets(m.media??[]).length>0&&<CrewMessageMedia assets={galleryAssets(m.media??[])}/>}{m.can_remove&&(removeId===m.id?<div><span>Remove this message? </span><button type="button" disabled={busy} onClick={()=>void mutate(async()=>{await rpc('crew_message_remove',{p_location_id:location,p_id:m.id});setRemoveId('');setBadgeRefresh(value=>value+1)},'Message removed.')}>Remove</button><button type="button" onClick={()=>setRemoveId('')}>Cancel</button></div>:<button className="crew-remove" type="button" disabled={busy} onClick={()=>setRemoveId(m.id)}>Remove message</button>)}</div></article>)}</div>}
 {mine&&data.can_chat&&<><PersonalSpaceEditor location={location} onSaved={()=>void load()}/><ChatWallStyleEditor location={location} disabled={busy} onDraft={setWallDraft} onSaved={()=>void load()}/>{data.chat_name_ready===false&&<p className="wall-name-note" role="alert">Your team profile needs your first and last name before you can post. Ask management to update it.</p>}<CrewChatComposer location={location} date={date} style={wallDraft} disabled={busy} nameReady={data.chat_name_ready!==false} questDraft={questDraft} onDirty={setChatDirty} onBusy={setBusy} onSent={()=>{setBefore(null);setBadgeRefresh(value=>value+1);setQuestDraft(null);setNotice('Message sent.');void load()}}/></>}
 {!data.can_chat&&<p className="crew-meta">Chat access is not enabled for this account.</p>}
 </div></article>})}</div>{!people.length&&<p>No crew or messages for this day yet.</p>}</section>}
 {data?.can_crew&&<details className="crew-my-status" open><summary>My photo & thoughts</summary><fieldset disabled={busy}><div className="crew-my-photo"><Avatar photo={data.my_photo} name="You"/><label>Change my photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const file=e.target.files?.[0];if(file)void mutate(async()=>rpc('crew_photo_save',{p_location_id:location,p_photo:await smallPhoto(file)}),'Profile photo saved.');e.target.value=''}}/></label><button type="button" onClick={()=>void mutate(()=>rpc('crew_photo_save',{p_location_id:location,p_photo:null}),'Using your existing profile photo.')}>Use existing photo</button></div><p className="crew-meta">This photo appears on your crew cards and messages. Your thoughts are shared for the selected date.</p><form onSubmit={e=>{e.preventDefault();void mutate(async()=>{await rpc('crew_mood_save',{p_location_id:location,p_date:date,p_mood:mood||null,p_thought:thought});moodEdited.current=false;window.dispatchEvent(new Event('crew-chat-updated'))},'Mood and thoughts saved.')}}><p>Share a mood, a thought, or both.</p><label>Mood (optional)<select value={mood} onChange={e=>{setMood(e.target.value);moodEdited.current=true}}><option value="">No mood</option>{moods.map(m=><option key={m[0]} value={m[0]}>{m[1]} {m[2]}</option>)}</select></label><label>My thoughts (optional)<input maxLength={120} placeholder="What’s on your mind for this shift?" value={thought} onChange={e=>{setThought(e.target.value);moodEdited.current=true}}/></label><small>{thought.length}/120</small><label>Quick thoughts<select value="" onChange={e=>{
 const suggestion=e.target.value
 if(!suggestion)return
 setThought(suggestion)
 moodEdited.current=true
 }}><option value="">Choose a thought to edit or save</option>{quickThoughts.map(suggestion=><option key={suggestion}>{suggestion}</option>)}</select></label><button type="submit">{busy?'Saving…':'Save mood / thought'}</button></form></fieldset></details>}
 </>
}
