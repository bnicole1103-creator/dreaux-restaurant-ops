import {useEffect,useState} from 'react'
import {badgeNotificationStyle, celebrationStyles, missedStyles, type BadgeNotificationChoices} from '../lib/badgeNotificationStyles'
import {EarnedBadgeNotification,MissedMissionNotification,type CelebratedBadge} from './BadgeNotification'

export function BadgeNotificationSettings({location,previewAwards}:{location:string;previewAwards:CelebratedBadge[]}) {
  const [choices,setChoices]=useState<BadgeNotificationChoices>()
  const [saved,setSaved]=useState<Awaited<ReturnType<typeof badgeNotificationStyle>>>()
  const [saving,setSaving]=useState(false)
  const [feedback,setFeedback]=useState<{text:string;error?:boolean}>()
  useEffect(()=>{
    let active=true
    void badgeNotificationStyle(location).then(value=>{
      if(active){setChoices(value);setSaved(value)}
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
      const value=await badgeNotificationStyle(location,false,{
        celebration:choices.celebration===saved.celebration?undefined:choices.celebration,
        missed:choices.missed===saved.missed?undefined:choices.missed,
      })
      setSaved(value)
      setChoices(value)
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
        <h3>Preview</h3>
        <EarnedBadgeNotification style={choices.celebration} awards={previewAwards} preview/>
        {choices.missed!=='off'&&<MissedMissionNotification style={choices.missed} detail="Daily quiz · Task lists" preview/>}
        <button type="submit">{saving?'Saving…':'Save notification styles'}</button>
      </fieldset>
    </form>:!feedback&&<p role="status">Loading notification styles…</p>}
  </details>
}
