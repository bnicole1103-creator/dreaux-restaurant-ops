import {BadgeGenmojiControl} from './BadgeGenmojiControl'
import {useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {defaultQuestBadge,questBadgeColors,questBadgeIcons,questIconGroups,questBadgeShapes,safeQuestBadge,type QuestBadgeDesign} from '../lib/questBadgeDesign'
import './QuestBadgeDesigner.css'

export function QuestBadgeMark({design}:{design:unknown}){
 const badge=safeQuestBadge(design)
 const [background,color]=questBadgeColors[badge.color]
 return <span className="quest-badge-mark" data-shape={badge.shape} style={{backgroundColor:background,color}} aria-hidden="true">
  {badge.genmoji?<img src={badge.genmoji} alt=""/>:questBadgeIcons[badge.icon][0]}
 </span>
}

export function QuestBadgeDesigner({location,current,embedded=false}:{location:string;current?:QuestBadgeDesign;embedded?:boolean}){
 const [draft,setDraft]=useState<QuestBadgeDesign|null>(null)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const lock=useRef(false)
 const design=draft??safeQuestBadge(current)
 function change(patch:Partial<QuestBadgeDesign>){
  setDraft({...design,...patch});setNotice('');setError('')
 }
 async function save(){
  if(lock.current||!design.title.trim())return
  lock.current=true;setBusy(true);setNotice('');setError('')
  const signal=AbortSignal.timeout(20000)
  try{
   const args={p_location_id:location}
   const stored=await supabase.rpc('personal_space_load',args).abortSignal(signal)
   if(stored.error)throw stored.error
   const result=await supabase.rpc('personal_space_save',{
    ...args,p_config:{...stored.data.config,questBadge:safeQuestBadge(design)},p_version:stored.data.version,
   }).abortSignal(signal)
   if(result.error)throw result.error
   setNotice('Badge design saved.')
   window.dispatchEvent(new CustomEvent('personal-space-saved',{detail:{location}}))
  }catch(error){setError(String((error as {message?:string})?.message??error))}
  finally{lock.current=false;setBusy(false)}
 }
 const controls=<>
  <fieldset disabled={busy}>
   <div className="quest-badge-designer-fields">
    <label>Badge name<input value={design.title} maxLength={40} onChange={e=>change({title:e.target.value})}/></label>
    <label>Icon<select value={design.icon} onChange={e=>change({icon:e.target.value as QuestBadgeDesign['icon'],genmoji:undefined})}>
     {Object.entries(questIconGroups).map(([group,icons])=><optgroup key={group} label={group}>{icons.map(key=><option key={key} value={key}>{questBadgeIcons[key].join(' ')}</option>)}</optgroup>)}
    </select></label>
    <label>Color<select value={design.color} onChange={e=>change({color:e.target.value as QuestBadgeDesign['color']})}>
     {Object.entries(questBadgeColors).map(([key,[,,label]])=><option key={key} value={key}>{label}</option>)}
    </select></label>
    <label>Shape<select value={design.shape} onChange={e=>change({shape:e.target.value as QuestBadgeDesign['shape']})}>
     {Object.entries(questBadgeShapes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select></label>
   </div>
   <BadgeGenmojiControl disabled={busy} active={!!design.genmoji} onChange={genmoji=>change({genmoji})}/>
   <p className="quest-badge-preview"><QuestBadgeMark design={design}/><strong>{design.title.trim()||'Badge preview'}</strong></p>
   <div className="quest-badge-actions">
    <button type="button" disabled={!draft||!design.title.trim()||JSON.stringify(safeQuestBadge(design))===JSON.stringify(safeQuestBadge(current))} onClick={()=>void save()}>{busy?'Saving…':'Save badge design'}</button>
    <button type="button" onClick={()=>change(defaultQuestBadge)}>Use default badge</button>
   </div>
  </fieldset>
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
 </>
 return embedded?<section className="quest-badge-designer">{controls}</section>:<details className="quest-badge-designer"><summary>Design my Shift Challenge badge</summary>{controls}</details>
}
