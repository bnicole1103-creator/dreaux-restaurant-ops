import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { earnedBadgeLabel, loadBadgeCollection, type BadgeCollection } from '../lib/badgeCollection'
import { loadTenantData } from '../lib/tenant'
import { badgeNotificationStyle, type BadgeNotificationChoices } from '../lib/badgeNotificationStyles'
import { serviceDay } from '../lib/serviceDay'
import { EarnedBadgeNotification, MissedMissionNotification, type CelebratedBadge } from './BadgeNotification'
import { QuestBadgeMark } from './QuestBadgeDesigner'
import './ProfileBadges.css'

type State = { location: string; collection?: BadgeCollection; failed?: boolean }
const BadgeContext = createContext<State | undefined>(undefined)

export function ProfileBadgesProvider({ user, children }: { user: string; children: ReactNode }) {
  const [state, setState] = useState<State>()
  const [celebration, setCelebration] = useState<CelebratedBadge[]>([])

  const [choices,setChoices] = useState<BadgeNotificationChoices>({ celebration:'confetti', missed:'sad' })
  const [recap,setRecap] = useState<{key:string; missions:string[]}>()
  const dismissedRecap = useRef('')

  useEffect(() => {
    let active = true
    let loading = false
    let location = ''
    let seen: Record<string, number> = {}
    async function refresh() {
      if (loading || document.visibilityState !== 'visible') return
      loading = true
      try {
        const nextLocation = (await loadTenantData()).locations[0]?.id
        if (!active || !nextLocation) return
        const storageKey = 'earned-badges-seen:' + user + ':' + nextLocation
        if (location !== nextLocation) {
          location = nextLocation
          try { seen = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {} }
          catch { seen = {} }
        }
        const previousDay = new Date(serviceDay()+'T12:00:00Z')
        previousDay.setUTCDate(previousDay.getUTCDate()-1)
        const recapKey = 'missed-missions-seen:'+user+':'+location+':'+previousDay.toISOString().slice(0,10)
        let includeRecap = dismissedRecap.current!==recapKey
        try { includeRecap = includeRecap && !localStorage.getItem(recapKey) } catch { /* Use this visit’s dismissal. */ }
        const styleRequest = badgeNotificationStyle(location,includeRecap).then(value=>{
          if(!active)return
          setChoices(value)
          const key = 'missed-missions-seen:'+user+':'+nextLocation+':'+value.recap_day
          if(value.missed!=='off'&&value.missed_missions.length&&dismissedRecap.current!==key){
            setRecap({key,missions:value.missed_missions})
          }else setRecap(undefined)
        }).catch(()=>{ /* Keep the built-in celebration if style settings are unavailable. */ })
        const collection = await loadBadgeCollection(location)
        await styleRequest
        if (!active) return
        setState({ location, collection })
        const newlyEarned = collection.badges.flatMap(badge => {
          const previous = seen[badge.badge_key] ?? 0
          if (badge.earned <= previous) return []
          seen[badge.badge_key] = badge.earned
          return [{ key:badge.badge_key, label:earnedBadgeLabel(badge.label), count:badge.earned-previous, design:badge.design }]
        })
        if (newlyEarned.length) {
          setCelebration(newlyEarned)
          try { localStorage.setItem(storageKey, JSON.stringify(seen)) } catch { /* In-memory counts still prevent repeats during this visit. */ }
        }
      } catch {
        if (active) setState(current => current?.location === location && current.collection ? current : { location, failed: true })
      } finally {
        loading = false
      }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('badge-notification-style-saved', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
      window.removeEventListener('badge-notification-style-saved', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [user])

  return <BadgeContext.Provider value={state}>
    {children}
    {celebration.length > 0 ? <EarnedBadgeNotification style={choices.celebration} awards={celebration}>
      <Link to="/my-badges" onClick={() => setCelebration([])}>View badges</Link>
      <button type="button" onClick={() => setCelebration([])}>Dismiss</button>
    </EarnedBadgeNotification> : recap && choices.missed!=='off' &&
      <MissedMissionNotification style={choices.missed} detail={recap.missions.map(earnedBadgeLabel).join(' · ')}>
        <button type="button" onClick={()=>{
          dismissedRecap.current=recap.key
          try { localStorage.setItem(recap.key,'1') } catch { /* Keep the dismissal for this visit. */ }
          setRecap(undefined)
        }}>Dismiss</button>
      </MissedMissionNotification>}
  </BadgeContext.Provider>
}

export function ProfileBadgePreview({ location }: { location: string }) {
  const state = useContext(BadgeContext)
  const collection = state?.location === location ? state.collection : undefined
  const total = collection?.badges.reduce((sum, badge) => sum + badge.earned, 0)
  return <section className="profile-badge-preview" aria-label="Earned badges">
    <Link to="/my-badges">My Badges{total !== undefined && ' · ' + total + ' earned'}</Link>
    {!!total && <ul>{collection?.badges.slice(0, 3).map(badge => <li key={badge.badge_key}>
      <QuestBadgeMark design={badge.design} />
      <span>{earnedBadgeLabel(badge.label)} <strong>×{badge.earned}</strong></span>
    </li>)}</ul>}
  </section>
}
