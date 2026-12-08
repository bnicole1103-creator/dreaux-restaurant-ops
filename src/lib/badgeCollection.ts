import { supabase } from './supabase'

export type BadgeCollection = {
  badges: { badge_key: string; label: string; design: unknown; earned: number }[]
  votes: number
  threshold: number
  month: string
}

const missionLabels: Record<string, string> = {
  preshift: 'Pre-shift', quiz: 'Daily quiz', tasks: 'Task lists',
  sales: 'Sales target', challenge: 'Daily challenge',
}

export function earnedBadgeLabel(label: string) {
  return missionLabels[label] ?? label
}

export async function loadBadgeCollection(location: string) {
  const result = await supabase.rpc('my_badge_collection', { p_location_id: location })
  if (result.error) throw result.error
  return result.data as BadgeCollection
}
