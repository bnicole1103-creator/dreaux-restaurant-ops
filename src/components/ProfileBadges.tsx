import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { earnedBadgeLabel, loadBadgeCollection, type BadgeCollection } from '../lib/badgeCollection'
import { loadTenantData } from '../lib/tenant'
import { QuestBadgeMark } from './QuestBadgeDesigner'
import './ProfileBadges.css'

type State = { location: string; collection?: BadgeCollection; failed?: boolean }
const BadgeContext = createContext<State | undefined>(undefined)

export function ProfileBadgesProvider({ user, children }: { user: string; children: ReactNode }) {
  const [state, setState] = useState<State>()
  const [celebration, setCelebration] = useState<{ label: string; count: number }[]>([])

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
        const collection = await loadBadgeCollection(location)
        if (!active) return
        setState({ location, collection })
        const newlyEarned = collection.badges.flatMap(badge => {
          const previous = seen[badge.badge_key] ?? 0
          if (badge.earned <= previous) return []
          seen[badge.badge_key] = badge.earned
          return [{ label: earnedBadgeLabel(badge.label), count: badge.earned - previous }]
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
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [user])

  const count = celebration.reduce((total, award) => total + award.count, 0)
  return <BadgeContext.Provider value={state}>
    {children}
    {count > 0 && <aside className="badge-celebration" aria-label="New earned badges">
      <div role="status">
        <strong>🎉 You earned {count === 1 ? 'a badge!' : count + ' badges!'}</strong>
        <div>{celebration.slice(0, 3).map(award => award.label + (award.count > 1 ? ' ×' + award.count : '')).join(' · ')}</div>
      </div>
      <Link to="/my-badges" onClick={() => setCelebration([])}>View badges</Link>
      <button type="button" onClick={() => setCelebration([])}>Dismiss</button>
    </aside>}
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
