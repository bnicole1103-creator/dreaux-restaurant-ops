import {supabase} from './supabase'

const modes=new Map<string,{expires:number;result:Promise<boolean>}>()

export function scheduleImportsPaused(location:string){
 const cached=modes.get(location)
 if(cached&&Date.now()<cached.expires)return cached.result
 const result=Promise.resolve(supabase.rpc('official_schedule_enabled',{p_location_id:location})
  .abortSignal(AbortSignal.timeout(10000))).then(({data,error})=>{
   if(error&&error.code!=='PGRST202')throw error
   return data===true
  })
 const entry={expires:Date.now()+30000,result}
 modes.set(location,entry)
 void result.catch(()=>{if(modes.get(location)===entry)modes.delete(location)})
 return result
}

export function cacheScheduleImportsPaused(location:string,paused:boolean){
 modes.set(location,{expires:Date.now()+30000,result:Promise.resolve(paused)})
}

export async function refreshImportedSchedule(
 service:'crew-schedule'|'calendar-schedule',body:{location_id:string;from:string;to:string},signal?:AbortSignal,
){
 if(await scheduleImportsPaused(body.location_id)||signal?.aborted)return null
 return supabase.functions.invoke(service,{body,signal})
}
