import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { QuestBadgeMark } from '../components/QuestBadgeDesigner'
import { supabase } from '../lib/supabase'
import { loadTenantData } from '../lib/tenant'

type Collection = {
  badges: { badge_key: string; label: string; design: unknown; earned: number }[]
  votes: number
  threshold: number
  month: string
}

const missionLabels: Record<string, string> = {
  preshift: 'Pre-shift', quiz: 'Daily quiz', tasks: 'Task lists',
  sales: 'Sales target', challenge: 'Daily challenge',
}

export function MyBadgesPage() {
  const [collection, setCollection] = useState<Collection>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const tenant = await loadTenantData()
        const location = tenant.locations[0]?.id
        if (!location) throw new Error('No active location.')
        const result = await supabase.rpc('my_badge_collection', { p_location_id: location })
        if (result.error) throw result.error
        if (active) setCollection(result.data as Collection)
      } catch (cause) {
        if (active) setError((cause as { message?: string }).message || 'Could not load your badges.')
      }
    }
    void load()
    return () => { active = false }
  }, [revision])

  return <section className="crew-wall">
    <Link to="/schedule#crew-chat">← Crew Wall</Link>
    <h1>My Badges</h1>
    {error && <p role="alert">{error} <button type="button" onClick={() => {
      setError('')
      setRevision(value => value + 1)
    }}>Try again</button></p>}
    {!collection && !error && <p role="status">Loading badges…</p>}
    {collection && <>
      <h2>🤝 Teamwork</h2>
      <p>Earn one Teamwork badge each month when {collection.threshold} different coworkers recognize you in Closeout.</p>
      <progress aria-label="Monthly Teamwork badge progress" max={collection.threshold}
        value={Math.min(collection.votes, collection.threshold)} />
      <p>{Math.min(collection.votes, collection.threshold)} of {collection.threshold} coworkers needed in {
        new Date(collection.month + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      }{collection.votes >= collection.threshold && ' · Badge earned'}</p>
      <h2>Earned badges</h2>
      {collection.badges.length === 0 ? <p>No badges earned yet.</p> :
        <ul>{collection.badges.map(badge => <li key={badge.badge_key}>
          <QuestBadgeMark design={badge.design} /> {missionLabels[badge.label] ?? badge.label} · {badge.earned} earned
        </li>)}</ul>}
    </>}
  </section>
}
