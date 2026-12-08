import {supabase} from './supabase'

export const celebrationStyles = {
  confetti: {label:'Confetti', icon:'🎉'},
  trophy: {label:'Trophy', icon:'🏆'},
  sparkles: {label:'Sparkles', icon:'✨'},
} as const

export const missedStyles = {
  off: {label:'Off', icon:''},
  sad: {label:'Sad face', icon:'😢'},
  rain: {label:'Rain cloud', icon:'🌧️'},
  hourglass: {label:'Hourglass', icon:'⏳'},
  next: {label:'Next shift', icon:'🔄'},
} as const

export type BadgeNotificationChoices = {
  celebration: keyof typeof celebrationStyles
  missed: keyof typeof missedStyles
}

type NotificationState = BadgeNotificationChoices & { can_turn_off:boolean; recap_day:string; missed_missions:string[] }

export async function badgeNotificationStyle(location:string, includeRecap=false, choices?:Partial<BadgeNotificationChoices>) {
  const {data,error} = await supabase.rpc('badge_notification_style_v2', {
    p_location_id:location,
    p_include_recap:includeRecap,
    ...(choices && {p_celebration:choices.celebration,p_missed:choices.missed}),
  })
  if(error) throw error
  return data as NotificationState
}
