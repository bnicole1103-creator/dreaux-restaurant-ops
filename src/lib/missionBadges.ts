import {supabase} from './supabase'
import type {QuestBadgeDesign} from './questBadgeDesign'

export const builtInBadgeMissions = {preshift:'Pre-shift',quiz:'Daily quiz',tasks:'Task lists',sales:'Sales target',challenge:'Daily challenge'} as const
export type MissionBadge={mission_key:string;label:string;instructions:string;badge:QuestBadgeDesign}
export type BadgeAward={mission_key:string;reason:string;badge:QuestBadgeDesign;awarded_at:string}
export type MissionBadgeData={missions:MissionBadge[];awards:BadgeAward[]}

export async function missionBadgeStudio(location:string,action='load',data:Record<string,unknown>={}):Promise<MissionBadgeData>{
 const response=await supabase.rpc('quest_badge_studio',{p_location_id:location,p_action:action,p_data:data})
 if(response.error)throw response.error
 return response.data as MissionBadgeData
}
