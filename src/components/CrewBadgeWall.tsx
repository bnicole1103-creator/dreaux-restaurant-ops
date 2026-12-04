import { useEffect, useState } from 'react'
import {QuestBadgeMark} from './QuestBadgeDesigner'
import {safeQuestBadge} from '../lib/questBadgeDesign'
import { supabase } from '../lib/supabase'

type Badge = { user_id: string; name: string; shared_at: string; mission?:string; design?:unknown }

export function CrewBadgeWall({location,date,revision}: {location:string;date:string;revision:number}) {
  const [badges,setBadges] = useState<Badge[] | null>(null)
  const [error,setError] = useState(false)
  const [retry,setRetry] = useState(0)

  useEffect(() => {
    let active = true
    let controller: AbortController | null = null
    async function refresh() {
      if (controller) return
      const current = controller = new AbortController()
      const timeout = setTimeout(() => current.abort(), 15000)
      try {
        const {data,error} = await supabase.rpc('crew_badge_wall',{
          p_location_id:location,p_date:date,
        }).abortSignal(current.signal)
        if (error || !Array.isArray(data)) throw Error('Badge wall unavailable.')
        if (active) { setBadges(data); setError(false) }
      } catch {
        if (active) setError(true)
      } finally {
        clearTimeout(timeout)
        controller = null
      }
    }
    const refreshVisible = () => { if (document.visibilityState==='visible') void refresh() }
    void refresh()
    const timer = setInterval(refreshVisible,30000)
    window.addEventListener('focus',refreshVisible)
    return () => {
      active = false
      controller?.abort()
      clearInterval(timer)
      window.removeEventListener('focus',refreshVisible)
    }
  },[location,date,revision,retry])

  return <section className="crew-badge-wall" aria-label="Badge Wall">
    <h3>Badge Wall</h3>
    {error?<p role="alert">Couldn’t load badges. <button type="button" onClick={()=>setRetry(v=>v+1)}>Retry</button></p>
      :badges===null?<p role="status">Loading badges…</p>
      :badges.length===0?<p>No Shift Challenge badges for this day yet.</p>
      :<ul>{badges.map(badge=><li key={badge.user_id+':'+(badge.mission??'shared')}><QuestBadgeMark design={badge.design}/>
        <div><strong>{badge.name}</strong><small>{safeQuestBadge(badge.design).title} · {badge.mission?'Awarded by management':'Shared in chat'}</small></div>
      </li>)}</ul>}
  </section>
}
