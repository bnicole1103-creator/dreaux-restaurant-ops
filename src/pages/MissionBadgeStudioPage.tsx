import {BadgeGenmojiControl} from '../components/BadgeGenmojiControl'
import {Link} from 'react-router-dom'
import {BadgeNotificationSettings} from '../components/BadgeNotificationSettings'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {QuestBadgeMark} from '../components/QuestBadgeDesigner'
import {loadTenantData} from '../lib/tenant'
import {loadLocationTeam,type TeamMember} from '../lib/team'
import {builtInBadgeMissions,missionBadgeStudio,type MissionBadgeData} from '../lib/missionBadges'
import {defaultQuestBadge,questBadgeColors,questBadgeIcons,questBadgeShapes,questIconGroups,type QuestBadgeDesign} from '../lib/questBadgeDesign'

export function MissionBadgeStudioPage(){
 const [location,setLocation]=useState(''),[data,setData]=useState<MissionBadgeData|null>(null),[team,setTeam]=useState<TeamMember[]>([])
 const [key,setKey]=useState(''),[name,setName]=useState(''),[instructions,setInstructions]=useState('')
 const [design,setDesign]=useState(defaultQuestBadge)
 const [awardKey,setAwardKey]=useState(''),[employee,setEmployee]=useState(''),[reason,setReason]=useState('')
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const lock=useRef(false)
 useEffect(()=>{
  let live=true
  void loadTenantData().then(async tenant=>{
   const id=tenant.locations[0]?.id
   if(!id)throw Error('No active location.')
   const [studio,members]=await Promise.all([missionBadgeStudio(id),loadLocationTeam(id)])
   if(live){setLocation(id);setData(studio);setTeam(members)}
  }).catch(e=>{if(live)setError(String(e.message??e))})
  return()=>{live=false}
 },[])
 function select(value:string){
  const mission=data?.missions.find(row=>row.mission_key===value)
  const label=mission?.label??builtInBadgeMissions[value as keyof typeof builtInBadgeMissions]??''
  setKey(value);setName(label);setInstructions(mission?.instructions??'')
  setDesign(mission?.badge??{...defaultQuestBadge,title:label||'Mission badge'})
 }
 function changeDesign(patch:Partial<QuestBadgeDesign>){setDesign(previous=>({...previous,...patch}))}
 async function submit(event:FormEvent,action:'save'|'award'){
  event.preventDefault()
  if(lock.current||!location)return
  lock.current=true;setBusy(true);setError('');setNotice('')
  try{
   const result=await missionBadgeStudio(location,action,action==='save'
    ?{mission_key:key||null,label:name,instructions,badge:design}
    :{mission_key:awardKey,employee_id:employee,reason})
   setData(result)
   if(action==='award')setReason('')
   else if(!key)select('')
   setNotice(action==='save'?'Mission badge saved.':'Badge awarded.')
  }catch(e){setError(String((e as {message?:string}).message??e))}
  finally{lock.current=false;setBusy(false)}
 }
 return <main className="page">
  <Link className="workspace-back" to="/settings">← Settings</Link>
  <h1>Mission Badges</h1>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {!data&&!error&&<p role="status">Loading badge studio…</p>}
  {data&&<>
   <BadgeNotificationSettings key={location} location={location} previewAwards={[
    {key:'design',label:design.title||'Mission badge',count:1,design},
    {key:'sample',label:'Teamwork',count:1,design:{...defaultQuestBadge,icon:'hands',title:'Teamwork'}},
   ]}/>
   <form onSubmit={event=>void submit(event,'save')}><fieldset disabled={busy}>
    <legend>Design a badge</legend>
    <div className="quest-badge-designer-fields">
     <label>Mission<select value={key} onChange={event=>select(event.target.value)}>
      <option value="">New custom mission</option>
      {Object.entries(builtInBadgeMissions).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      {data.missions.filter(row=>row.mission_key.startsWith('custom:')).map(row=><option key={row.mission_key} value={row.mission_key}>{row.label}</option>)}
     </select></label>
     <label>Mission name<input required maxLength={80} value={name} onChange={event=>setName(event.target.value)}/></label>
     <label>Badge name<input required maxLength={40} value={design.title} onChange={event=>changeDesign({title:event.target.value})}/></label>
     <label>Icon<select value={design.icon} onChange={event=>changeDesign({icon:event.target.value as QuestBadgeDesign['icon'],genmoji:undefined})}>
      {Object.entries(questIconGroups).map(([group,icons])=><optgroup key={group} label={group}>{icons.map(icon=><option key={icon} value={icon}>{questBadgeIcons[icon].join(' ')}</option>)}</optgroup>)}
     </select></label>
     <label>Color<select value={design.color} onChange={event=>changeDesign({color:event.target.value as QuestBadgeDesign['color']})}>
      {Object.entries(questBadgeColors).map(([id,[,,label]])=><option key={id} value={id}>{label}</option>)}
     </select></label>
     <label>Shape<select value={design.shape} onChange={event=>changeDesign({shape:event.target.value as QuestBadgeDesign['shape']})}>
      {Object.entries(questBadgeShapes).map(([id,label])=><option key={id} value={id}>{label}</option>)}
     </select></label>
    </div>
    <BadgeGenmojiControl key={key} disabled={busy} active={!!design.genmoji} onChange={genmoji=>changeDesign({genmoji})}/>
    <label>Completion criteria<textarea required={!key||key.startsWith('custom:')} maxLength={500} value={instructions} onChange={event=>setInstructions(event.target.value)}/></label>
    <p className="quest-badge-preview"><QuestBadgeMark design={design}/><strong>{design.title}</strong></p>
    <button type="submit">Save mission badge</button>
   </fieldset></form>
   <form onSubmit={event=>void submit(event,'award')}><fieldset disabled={busy}>
    <legend>Award a badge</legend>
    <p>Review the custom mission or the employee’s contribution before awarding the badge.</p>
    <div className="quest-badge-designer-fields">
     <label>Employee<select required value={employee} onChange={event=>setEmployee(event.target.value)}>
      <option value="">Choose an employee</option>{team.map(person=><option key={person.user_id} value={person.user_id}>{person.profile?.full_name||person.profile?.preferred_name||person.role}</option>)}
     </select></label>
     <label>Badge<select required value={awardKey} onChange={event=>setAwardKey(event.target.value)}>
      <option value="">Choose a saved badge</option>{data.missions.map(row=><option key={row.mission_key} value={row.mission_key}>{row.badge.title} · {row.label}</option>)}
     </select></label>
     <label>Reason<input required maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>
    </div>
    <button type="submit">Award badge</button>
   </fieldset></form>
  </>}
 </main>
}
