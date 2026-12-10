import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8'
import {list7shifts,localDay} from '../crew-schedule/schedule.ts'
import {isoDay,normalizeAvailability,stepDay} from './availability.ts'

const cors={
 'Access-Control-Allow-Origin':'*',
 'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
 'Access-Control-Allow-Methods':'POST, OPTIONS',
}
const send=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,
 headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}})

Deno.serve(async request=>{
 if(request.method==='OPTIONS')return new Response('ok',{headers:cors})
 if(request.method!=='POST')return send({error:'Use POST to load scheduling information.'},405)
 const authorization=request.headers.get('Authorization')
 if(!authorization)return send({error:'Sign in required.'},401)
 try{
  const client=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{
   global:{headers:{Authorization:authorization}},auth:{persistSession:false},
  })
  const body=await request.json().catch(()=>null)
  const {location_id:location,from}=body??{}
  const today=localDay(new Date())
  if(typeof location!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(location)
   ||!isoDay(from)||new Date(from+'T12:00:00Z').getUTCDay()!==0||from<stepDay(today,-366)||from>stepDay(today,366)){
   return send({error:'Choose a Sunday within one year and a valid location.'},400)
  }
  const {data:links,error}=await client.rpc('schedule_availability_links',{p_location_id:location})
  if(error)return send({error:error.code==='42501'?'Management schedule access required.':'The availability access check could not load.'},error.code==='42501'?403:503)
  const token=Deno.env.get('SEVENSHIFTS_ACCESS_TOKEN')
  const company=Deno.env.get('SEVENSHIFTS_COMPANY_ID')??''
  const external=Deno.env.get('SEVENSHIFTS_LOCATION_ID')??''
  if(!token||!/^[0-9]+$/.test(company)||!/^[0-9]+$/.test(external)||location!==Deno.env.get('SEVENSHIFTS_APP_LOCATION_ID')){
   return send({error:'The existing 7shifts connection is not configured for this location.'},503)
  }
  const through=stepDay(from,6)
  const importedAt=new Date().toISOString()
  if(!links||!Object.keys(links).length)return send({employees:{},warnings:['Link employees to their 7shifts IDs to see availability and time off.'],importedAt})
  const [availability,timeOff]=await Promise.allSettled([
   list7shifts(`/v2/company/${company}/availabilities`,{location_id:external},token),
   list7shifts('/v2/time_off',{company_id:company,location_id:external,to_date_gte:stepDay(from,-2)},token),
  ])
  const warnings=[
   availability.status==='rejected'?'Availability could not load from 7shifts. Check plan access or refresh.':null,
   timeOff.status==='rejected'?'Time off could not load from 7shifts. Check plan access or refresh.':null,
  ].filter(Boolean)
  return send({employees:normalizeAvailability(links,availability.status==='fulfilled'?availability.value:[],
   timeOff.status==='fulfilled'?timeOff.value:[],stepDay(from,-1),stepDay(through,1),external),warnings,importedAt})
 }catch{return send({error:'Availability and time off could not load.'},500)}
})
