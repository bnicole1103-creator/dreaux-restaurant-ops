import {useEffect, useRef, useState} from 'react'
import {Link, useLocation, useNavigate} from 'react-router-dom'
import {supabase} from '../lib/supabase'
import {addDays, dateLabel, shiftClock, validDay} from '../lib/calendarDates'
import {serviceDay} from '../lib/serviceDay'
import {shiftQuestBadgeMessage} from '../lib/shiftQuest'
import {bubbleStyle, chatWallBackground, defaultChatStyle, nameStyle, responseStyle} from '../lib/chatWallStyle'
import type {CrewMediaAsset} from '../lib/crewMedia'
import {appFonts, type FontName} from '../lib/appearance'
import {postColors, postStyle, type PostColor} from '../lib/postStyle'
import type {CalendarLook} from '../lib/calendarLook'
import type {MediaAsset} from '../lib/preshiftMedia'
import {useAppAccess} from './AppAccess'
import {CrewChatComposer} from './CrewChatComposer'
import {ChatWallStyleEditor} from './ChatWallStyleEditor'
import {CrewMessageMedia} from './CrewMessageMedia'
import {galleryAssets, InlineMessage} from './InlineGenmoji'
import {HomePreshiftRead} from './PreshiftActivity'
import {PreshiftMinuteRule} from './PreshiftMinuteRule'
import {PostMedia} from './PostMedia'
import {StaffFeedComposer} from './StaffFeedComposer'
import './HomeCrewFeed.css'

type CrewMessage = {id:string; name:string; photo:string|null; body:string; created_at:string; can_remove:boolean; wall_style?:unknown; media?:CrewMediaAsset[]}
type CrewRoom = {can_chat:boolean; chat_name_ready?:boolean; messages:CrewMessage[]; has_older:boolean}
type TeamPost = {id:string; title:string; author:string; body:string; shift_date:string; created_at:string; version:number; pinned:boolean; media?:MediaAsset[];
 presentation?:{title?:PostColor;text?:PostColor;accent?:PostColor;titleFont?:FontName;textFont?:FontName;design?:CalendarLook}}

function useLiveSource<T>(enabled:boolean, rpc:string, location:string, day?:string, before?:string|null, archived=false) {
 const [data,setData]=useState<T>()
 const [error,setError]=useState('')
 const [revision,refresh]=useState(0)
 useEffect(()=>{
  setError('')
  if(!enabled){setData(undefined);return}
  let live=true
  let pending:AbortController|undefined
  let refreshQueued=false
  async function load(){
   if(document.visibilityState==='hidden')return
   if(pending){refreshQueued=true;return}
   const controller=new AbortController()
   pending=controller
   const timer=setTimeout(()=>controller.abort(),15000)
   try{
    const args=day?{p_date:day,p_before:before??null}:{p_limit:30}
    const r=await supabase.rpc(rpc,{p_location_id:location,...args}).abortSignal(controller.signal)
    if(r.error)throw r.error
    if(live){setData(r.data as T);setError('')}
   }catch(e){if(live)setError(String((e as Error).message??e))}
   finally{
    clearTimeout(timer)
    pending=undefined
    if(live&&refreshQueued){refreshQueued=false;void load()}
   }
  }
  const trigger=()=>void load()
  const retry=()=>{if(live)trigger()}
  void load()
  const timer=archived?undefined:setInterval(trigger,day?8000:15000)
  window.addEventListener('focus',trigger)
  document.addEventListener('visibilitychange',trigger)
  window.addEventListener(day?'crew-chat-updated':'team-posts-updated',retry)
  return()=>{
   live=false
   pending?.abort()
   clearInterval(timer)
   window.removeEventListener('focus',trigger)
   document.removeEventListener('visibilitychange',trigger)
   window.removeEventListener(day?'crew-chat-updated':'team-posts-updated',retry)
  }
 },[enabled,rpc,location,day,before,revision,archived])
 return {data,error,refresh:()=>refresh(value=>value+1)}
}

function HomeFeedPost({location,post}:{location:string;post:TeamPost}){
 const [open,setOpen]=useState(false)
 const look=post.presentation
 return <details className="home-live-post" style={postStyle(look)} onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>
   <span>{post.pinned?'Pinned post':'Team post'} · {dateLabel(post.shift_date,true)}</span>
   <strong style={{color:postColors[look?.title??'brown']?.ink,fontFamily:appFonts[look?.titleFont??'system']?.css}}>{post.title}</strong>
   <small>{post.author}</small>
  </summary>
  {open&&<>
   <div className="home-post-body" style={{color:postColors[look?.text??'brown']?.ink,fontFamily:appFonts[look?.textFont??'system']?.css}}><InlineMessage body={post.body} assets={post.media??[]} bucket="preshift-media"/></div>
   <PostMedia assets={galleryAssets(post.media??[])}/>
   <PreshiftMinuteRule location={location} postId={post.id}/>
   <HomePreshiftRead location={location} postId={post.id} version={post.version}/>
   <Link to={'/preshift/feed?post='+encodeURIComponent(post.id)}>View in Posts</Link>
  </>}
 </details>
}

export function HomeCrewFeed({location}:{location:string}){
 const access=useAppAccess()
 const route=useLocation(),navigate=useNavigate()
 const params=new URLSearchParams(route.search)
 const today=serviceDay()
 const requested=params.get('chat-date')
 const filterDate=requested&&validDay(requested)&&requested>=addDays(today,-366)&&requested<=addDays(today,366)?requested:null
 const date=filterDate??today
 return <LiveFeed key={location+date} location={location} date={date} includeYesterday={!filterDate}
  chatAllowed={access.can('schedule','chat')} postsAllowed={access.can('home','posts')&&access.can('posts','feed')}
  changeDate={next=>{
   if(next===today)params.delete('chat-date');else params.set('chat-date',next)
   navigate({pathname:'/',search:params.toString(),hash:'#crew-feed'},{replace:true})
  }}/>
}

function LiveFeed({location,date,chatAllowed,postsAllowed,changeDate,includeYesterday}:{
 location:string;date:string;includeYesterday:boolean;chatAllowed:boolean;postsAllowed:boolean;changeDate:(date:string)=>void
}){
 const route=useLocation(),navigate=useNavigate()
 const [before,setBefore]=useState<string|null>(null)
 const [visibleCount,setVisibleCount]=useState(10)
 const [style,setStyle]=useState(defaultChatStyle)
 const [dirty,setDirty]=useState(false)
 const [busy,setBusy]=useState(false)
 const [removeId,setRemoveId]=useState('')
 const [actionError,setActionError]=useState('')
 const [feedback,setFeedback]=useState('')
 const [questDraft,setQuestDraft]=useState<{message:string}|null>(null)
 const lock=useRef(false)
 const chat=useLiveSource<CrewRoom>(chatAllowed,'crew_room_load',location,date,before)
 const yesterday=useLiveSource<CrewRoom>(chatAllowed&&includeYesterday,'crew_room_load',location,addDays(date,-1),null,true)
 const posts=useLiveSource<{posts:TeamPost[]}>(postsAllowed,'preshift_feed',location)
 const room=chatAllowed?chat.data:undefined
 const messages=room?.can_chat?room.messages:[]
 const prior=chatAllowed&&includeYesterday&&!before&&yesterday.data?.can_chat?yesterday.data.messages:[]
 const combined=[...messages,...prior]
 const visiblePosts=postsAllowed?(posts.data?.posts??[]).filter(post=>includeYesterday||post.shift_date===date):[]
 const entries=[
  ...combined.map(message=>({kind:'chat' as const,at:message.created_at,id:message.id,pinned:false,message})),
  ...visiblePosts.map(post=>({kind:'post' as const,at:post.created_at,id:post.id,pinned:post.pinned&&post.shift_date>=addDays(date,-1),post})),
 ].sort((a,b)=>Number(b.pinned)-Number(a.pinned)||Date.parse(b.at)-Date.parse(a.at)||b.id.localeCompare(a.id))

 useEffect(()=>{
  if((chatAllowed||postsAllowed)&&route.hash==='#crew-feed')document.getElementById('crew-feed')?.scrollIntoView({block:'start'})
 },[route.hash,route.search,chatAllowed,postsAllowed])
 useEffect(()=>{
  if(!route.state?.shareShiftQuest||!room?.can_chat)return
  setQuestDraft({message:shiftQuestBadgeMessage})
  navigate(route.pathname+route.search+route.hash,{replace:true,state:null})
 },[room?.can_chat,route,navigate])

 async function remove(id:string){
  if(lock.current||busy)return
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),15000)
  lock.current=true
  setBusy(true)
  setActionError('')
  setFeedback('')
  try{
   const result=await supabase.rpc('crew_message_remove',{p_location_id:location,p_id:id}).abortSignal(controller.signal)
   if(result.error)throw result.error
   setRemoveId('')
   setFeedback('Message removed.')
   window.dispatchEvent(new Event('crew-chat-updated'))
  }catch(e){setActionError(String((e as Error).message??e))}
  finally{clearTimeout(timer);lock.current=false;setBusy(false)}
 }
 if(!chatAllowed&&!postsAllowed)return null
 return <section id="crew-feed" className="home-live-feed" aria-labelledby="crew-feed-title">
  <header>
   <h2 id="crew-feed-title">Crew Wall</h2>
   <div className="home-live-feed-controls">
    {chatAllowed&&<Link to={'/schedule?date='+date+'#crew-chat'}>Mood Wall</Link>}
    {postsAllowed&&<Link to="/preshift/feed">All posts</Link>}
   </div>
  </header>
  {room?.can_chat&&<>
   <div className="home-live-feed-controls">
    <label>{includeYesterday?'Chat date (today + yesterday)':'Chat date'} <input type="date" value={date} min={addDays(serviceDay(),-366)} max={addDays(serviceDay(),366)}
     disabled={busy} onChange={event=>{
      const next=event.target.value
      if(validDay(next)&&event.target.validity.valid&&(!dirty||window.confirm('Discard your unsent message and switch days?')))changeDate(next)
     }}/></label>
    <button type="button" disabled={busy} onClick={()=>{
     if(!dirty||window.confirm('Discard your unsent message and switch days?'))changeDate(date===serviceDay()?addDays(date,-1):serviceDay())
    }}>{date===serviceDay()?'Yesterday’s messages':'Today’s feed'}</button>
    {before&&<button type="button" onClick={()=>setBefore(null)}>Latest messages</button>}
    {room.has_older&&messages[0]&&<button type="button" onClick={()=>setBefore(messages[0].id)}>Older messages</button>}
   </div>
   <div className="home-live-composer" style={chatWallBackground(style)}>
    {room.chat_name_ready===false&&<p role="alert">Ask management to add your first and last name to your team profile before posting.</p>}
    <CrewChatComposer location={location} date={date} style={style} disabled={busy} nameReady={room.chat_name_ready!==false}
     questDraft={questDraft} onDirty={setDirty} onBusy={setBusy} onSent={()=>{
      setBefore(null)
      setQuestDraft(null)
      setFeedback('Message sent.')
     }}/>
    <ChatWallStyleEditor location={location} disabled={busy} onDraft={setStyle} onSaved={()=>window.dispatchEvent(new Event('crew-chat-updated'))}/>
   </div>
  </>}
  {postsAllowed&&<StaffFeedComposer location={location} onPublished={()=>{
   setFeedback('Post published.')
   window.dispatchEvent(new Event('team-posts-updated'))
  }}/>}
  {feedback&&<p role="status">{feedback}</p>}
  {actionError&&<p role="alert">{actionError}</p>}
  {chatAllowed&&chat.error&&<p role="alert">Crew messages: {chat.error} <button type="button" onClick={chat.refresh}>Retry messages</button></p>}
  {chatAllowed&&includeYesterday&&!before&&yesterday.error&&<p role="alert">Yesterday’s messages could not load. <button type="button" onClick={yesterday.refresh}>Retry yesterday</button></p>}
  {postsAllowed&&posts.error&&<p role="alert">Team posts: {posts.error} <button type="button" onClick={posts.refresh}>Retry posts</button></p>}
  {!entries.length&&((chatAllowed&&!room&&!chat.error)||(includeYesterday&&chatAllowed&&!yesterday.data&&!yesterday.error)||(postsAllowed&&!posts.data&&!posts.error)
   ?<p role="status">Loading the feed…</p>:<p>No messages or posts to show yet.</p>)}
  <div className="home-live-entries">{entries.slice(0,visibleCount).map(entry=>{
   if(entry.kind==='post')return <HomeFeedPost key={'post:'+entry.id} location={location} post={entry.post}/>
   const msg=entry.message,media=galleryAssets(msg.media??[])
   return <article className="home-live-message" key={'chat:'+entry.id} style={bubbleStyle(msg.wall_style)}>
    <header>
     {msg.photo&&<img src={msg.photo} alt="" loading="lazy"/>}
     <strong style={nameStyle(msg.wall_style)}>{msg.name}</strong>
     <time dateTime={msg.created_at}>{serviceDay(new Date(msg.created_at))!==date&&dateLabel(serviceDay(new Date(msg.created_at)),true)+' · '}{shiftClock(msg.created_at)}</time>
    </header>
    {(msg.body!=='Shared photos or videos.'||!msg.media?.length)&&
     <div className="home-live-message-text" style={responseStyle(msg.wall_style)}><InlineMessage body={msg.body} assets={msg.media??[]} bucket="crew-chat-media"/></div>}
    {media.length>0&&<CrewMessageMedia assets={media}/>}
    {msg.can_remove&&(removeId===msg.id?<div className="home-live-feed-controls">
     <button type="button" disabled={busy} onClick={()=>void remove(msg.id)}>Confirm removal</button>
     <button type="button" disabled={busy} onClick={()=>setRemoveId('')}>Cancel</button>
    </div>:<button type="button" disabled={busy} onClick={()=>setRemoveId(msg.id)}>Remove message</button>)}
   </article>
  })}</div>
  {entries.length>visibleCount&&<button type="button" className="home-live-more" onClick={()=>setVisibleCount(count=>count+10)}>Show more feed items</button>}
 </section>
}
