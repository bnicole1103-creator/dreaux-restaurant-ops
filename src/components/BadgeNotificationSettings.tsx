import {BadgeGenmojiControl} from './BadgeGenmojiControl'
import {useEffect,useState} from 'react'
import {badgeNotificationStyle, celebrationStyles, missedStyles, missionNoticeSettings, defaultNoticeIcons, type NoticeIcons, type BadgeNotificationChoices} from '../lib/badgeNotificationStyles'
import {EarnedBadgeNotification,MissedMissionNotification,type CelebratedBadge} from './BadgeNotification'

export function BadgeNotificationSettings({location,previewAwards}:{location:string;previewAwards:CelebratedBadge[]}) {
  const [choices,setChoices]=useState<BadgeNotificationChoices>()
  const [saved,setSaved]=useState<Awaited<ReturnType<typeof badgeNotificationStyle>>>()
  const [iconState,setIconState]=useState({saved:defaultNoticeIcons,draft:defaultNoticeIcons,available:false})
  const [saving,setSaving]=useState(false)
  const [feedback,setFeedback]=useState<{text:string;error?:boolean}>()
  useEffect(()=>{
    let active=true
    void Promise.all([badgeNotificationStyle(location),missionNoticeSettings(location)]).then(([value,custom])=>{
      if(active){setChoices(value);setSaved(value);setIconState({saved:custom.icons,draft:custom.icons,available:custom.available})}
    }).catch(error=>{
      if(active)setFeedback({text:error.message||'Could not load notification settings.',error:true})
    })
    return()=>{active=false}
  },[location])

  async function save() {
    if(!choices||!saved||saving)return
    setSaving(true)
    setFeedback(undefined)
    try{
      const styles={
        celebration:choices.celebration===saved.celebration?undefined:choices.celebration,
        missed:choices.missed===saved.missed?undefined:choices.missed,
      }
      const patch:Partial<NoticeIcons>={}
      for(const key of ['celebration','missed'] as const){
        if(iconState.saved[key]!==iconState.draft[key])patch[key]=iconState.draft[key]
      }
      if(Object.keys(patch).length){
        const custom=await missionNoticeSettings(location,false,patch,styles)
        setIconState({saved:custom.icons,draft:custom.icons,available:custom.available})
        if(custom.styles){setSaved(custom.styles);setChoices(custom.styles)}
      }else{
        const value=await badgeNotificationStyle(location,false,styles)
        setSaved(value)
        setChoices(value)
      }
      setFeedback({text:'Team notification styles saved.'})
      window.dispatchEvent(new Event('badge-notification-style-saved'))
    }catch(error){setFeedback({text:(error as Error).message||'Could not save notification settings.',error:true})}
    finally{setSaving(false)}
  }

  return <details className="quest-badge-designer">
    <summary>Badge and mission notifications</summary>
    {feedback&&<p role={feedback.error?'alert':'status'}>{feedback.text}</p>}
    {choices?<form onSubmit={event=>{event.preventDefault();void save()}}>
      <fieldset disabled={saving}>
        <legend>Team notification styles</legend>
        <div className="quest-badge-designer-fields">
          <label>Badge celebration<select value={choices.celebration} onChange={event=>setChoices({...choices,celebration:event.target.value as BadgeNotificationChoices['celebration']})}>
            {Object.entries(celebrationStyles).map(([value,style])=><option key={value} value={value}>{style.icon} {style.label}</option>)}
          </select></label>
          <label>Missed missions<select value={choices.missed} onChange={event=>setChoices({...choices,missed:event.target.value as BadgeNotificationChoices['missed']})}>
            {Object.entries(missedStyles).map(([value,style])=><option key={value} value={value} disabled={value==='off'&&!saved?.can_turn_off}>{style.icon} {style.label}</option>)}
          </select></label>
        </div>
        {!saved?.can_turn_off&&<small>Only a GM or owner can turn off missed-mission notices.</small>}
        {iconState.available&&<div className="quest-badge-designer-fields">
          {(['celebration','missed'] as const).map(key=><section key={key}>
            <h3>{key==='celebration'?'Celebration icon':'Missed-mission icon'}</h3>
            <BadgeGenmojiControl context="notification" disabled={saving} active={!!iconState.draft[key]}
              onChange={image=>setIconState(current=>({...current,draft:{...current.draft,[key]:image??null}}))}/>
          </section>)}
        </div>}
        <h3>Preview</h3>
        <EarnedBadgeNotification style={choices.celebration} genmoji={iconState.draft.celebration} awards={previewAwards} preview/>
        {choices.missed!=='off'&&<MissedMissionNotification style={choices.missed} genmoji={iconState.draft.missed} detail="Daily quiz · Task lists" preview/>}
        <button type="submit">{saving?'Saving…':'Save notification styles'}</button>
      </fieldset>
    </form>:!feedback&&<p role="status">Loading notification styles…</p>}
  </details>
}
