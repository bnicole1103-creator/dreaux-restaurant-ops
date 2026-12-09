import {isGenmoji, type GenmojiImage} from "./genmoji"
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

export type NoticeIcons = Record<keyof BadgeNotificationChoices, GenmojiImage | null>
export type DeadlineNotice = {id:string; service_day:string; mission:string}
export const defaultNoticeIcons:NoticeIcons = {celebration:null,missed:null}

export async function missionNoticeSettings(location:string, includeNotices=false, icons?:Partial<NoticeIcons>, styles?:Partial<BadgeNotificationChoices>) {
  const {data,error} = await supabase.rpc('mission_notice_settings', {
    p_location_id:location, p_include_notices:includeNotices, ...(icons && {p_icons:icons}), ...(styles && {p_styles:styles}),
  })
  if(error?.code==='PGRST202'&&!icons&&!styles)return {icons:defaultNoticeIcons,pending:[] as DeadlineNotice[],available:false,styles:null}
  if(error)throw error
  return {
    icons:{celebration:isGenmoji(data?.celebration)?data.celebration:null,missed:isGenmoji(data?.missed)?data.missed:null} as NoticeIcons,
    pending:(data?.pending??[]) as DeadlineNotice[],
    available:true,
    styles:(data?.styles??null) as NotificationState|null,
  }
}
