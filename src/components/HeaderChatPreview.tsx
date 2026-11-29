import {moods} from '../lib/crewMoods'
import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase'
import {loadTenantData} from '../lib/tenant'
import {calendarToday} from '../lib/calendarDates'
import {bubbleStyle,nameStyle} from '../lib/chatWallStyle'
import './HeaderChatPreview.css'
type Thought={user_id:string;name:string;photo:string|null;mood:string|null;thought:string|null;wall_style?:unknown}
function thoughtLabel(person:Thought){
 const badge=moods.find(option=>option[0]===person.mood)
 return [badge&&badge.slice(1).join(' '),person.thought].filter(Boolean).join(' · ')
}
export function HeaderChatPreview({enabled}:{enabled:boolean}){
 const [peopleWithThoughts,setThoughts]=useState<Thought[]>([]),[day,setDay]=useState(calendarToday),[state,setState]=useState<'loading'|'ready'|'error'|'hidden'>('loading'),[retry,setRetry]=useState(0);const location=useRef('')
 useEffect(()=>{if(!enabled){setThoughts([]);setState('hidden');return}let live=true,running=false;let active:AbortController|null=null
 async function load(){if(running||document.visibilityState==='hidden')return;running=true;const date=calendarToday();let timer:ReturnType<typeof setTimeout>|undefined
 try{if(!location.current){const t=await loadTenantData();if(!live)return;location.current=t.locations[0]?.id??''}if(!location.current)throw Error('No location');const controller=new AbortController();active=controller;const r=await Promise.race([supabase.rpc('crew_room_load',{p_location_id:location.current,p_date:date,p_before:null}).abortSignal(controller.signal),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Chat unavailable'))},15000)})]);if(!live)return;if(r.error)throw r.error;if(!r.data?.can_chat){setThoughts([]);setState('hidden');return}if(!Array.isArray(r.data.crew))throw Error('Crew Wall unavailable');const thoughts=new Map<string,Thought>();for(const person of r.data.crew as Thought[]){if(person.user_id&&thoughtLabel(person))thoughts.set(person.user_id,person)}if(r.data.me&&r.data.my_mood&&!thoughts.has(r.data.me)){const mine:Thought={...r.data.my_mood,user_id:r.data.me,name:r.data.chat_full_name||'You',photo:r.data.my_photo,wall_style:r.data.my_wall_style};if(thoughtLabel(mine))thoughts.set(mine.user_id,mine)}setThoughts([...thoughts.values()]);setDay(date);setState('ready')
 }catch{if(live){setThoughts([]);setState('error')}}finally{if(timer)clearTimeout(timer);running=false;active=null}}
 void load();const timer=setInterval(()=>void load(),15000),refresh=()=>void load();window.addEventListener('focus',refresh);window.addEventListener('crew-chat-updated',refresh);document.addEventListener('visibilitychange',refresh);return()=>{live=false;active?.abort();clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('crew-chat-updated',refresh);document.removeEventListener('visibilitychange',refresh)}
 },[enabled,retry])
 if(!enabled||state==='hidden')return null
 const room='/schedule?date='+day+'#crew-chat'
 return <nav data-design-block="crew.chat.preview" data-layout-item="true" data-layout-label="Crew Wall" className="header-chat-strip" aria-label="Crew Wall thought preview"><Link className="header-chat-label" to={room}><span aria-hidden="true">💭</span> Crew Wall <span aria-hidden="true">↗</span></Link><div className="header-chat-speakers">{state==='loading'&&<span className="header-chat-empty" role="status">Loading crew thoughts…</span>}{state==='error'&&<button className="header-chat-retry" type="button" onClick={()=>setRetry(v=>v+1)}>Crew Wall unavailable · Retry</button>}{state==='ready'&&!peopleWithThoughts.length&&<Link className="header-chat-empty" to={room}>No thoughts shared yet</Link>}{peopleWithThoughts.map(p=><Link className="header-chat-speaker" key={p.user_id} to={'/schedule?date='+day+'&speaker='+encodeURIComponent(p.user_id)+'#crew-chat'} aria-label={'Open Crew Wall row for '+p.name+': '+thoughtLabel(p)} title={p.name+': '+thoughtLabel(p)}><span className="header-chat-photo" style={{borderColor:nameStyle(p.wall_style).color}}>{p.photo?<img src={p.photo} alt="" loading="lazy"/>:<span aria-hidden="true">{p.name.split(/\s+/).filter(Boolean).slice(0,2).map(s=>s[0]).join('')}</span>}</span><span className="header-chat-snippet" style={bubbleStyle(p.wall_style)}><strong>{p.name}</strong><span>{thoughtLabel(p)}</span></span></Link>)}</div></nav>
}
