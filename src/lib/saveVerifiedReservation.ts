import { seatingArea, type SeatingPreference } from './reservationSeating'
import {arrivalIsBlocked,planReservationBooking,reservationMoves,reservationConflicts,reservationNeedsCapacityOverride} from './reservationPlanning'
import {time12} from './time12'
import {arrivalChoices} from './arrivalChoices'
import {supabase} from './supabase'
import {type CapacityData,type CapacityBooking} from './reservationCapacity'
export class ArrivalOptionsError extends Error{constructor(public options:{time:string;label:string}[],message:string,public canOverride=false){super(message);this.name='ArrivalOptionsError'}}
export type VerifiedValues={guest_name:string;phone:string;email?:string|null;reservation_date:string;reservation_time:string;party_size:number|null;room_id?:string|null;dining_area?:string|null;[key:string]:unknown}
async function canOverrideCapacity(location:string,manager:boolean){
 if(manager)return true
 const {data,error}=await supabase.rpc('reservation_can_override_capacity',{p_location_id:location})
 if(error?.code==='PGRST202')return false
 if(error)throw error
 return data===true
}
export async function saveVerifiedReservation(location:string,request:string,values:VerifiedValues,source?:string,inquiry?:string,overrideReason?:string,seating?:SeatingPreference,preferRoom=false){
 if(!values.guest_name.trim()||!values.phone.trim()||!values.reservation_date||!values.reservation_time||!Number.isInteger(values.party_size)||Number(values.party_size)<1||Number(values.party_size)>500)throw Error('Enter name, phone, date, time and 1–500 guests.')
 const loaded=await supabase.rpc('reservation_capacity_load',{p_location_id:location,p_day:values.reservation_date}).abortSignal(AbortSignal.timeout(15000));if(loaded.error)throw loaded.error;const data=loaded.data as CapacityData
 if(!data.configured)throw Error('No recurring service setup is available for this weekday. Save its weekly settings once in Floor → Capacity & availability. Special dates can use a date exception.');if(data.config.closed)throw Error('This date is closed in the saved service settings. Review its recurring weekday or add a special-date exception before booking.')
 const start=data.slots.find(s=>new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(s.value*60000))===values.reservation_time.slice(0,5))?.value
 const duration=data.config.duration
 if(start==null||start<data.now||start>data.close-15){const choices=arrivalChoices(data,Number(values.party_size),values.room_id||values.dining_area||'',duration,values.reservation_time,seating,preferRoom);throw new ArrivalOptionsError(choices.map(s=>({time:s.time,label:s.area? s.label+' · '+s.area:s.label})),choices.length?'Choose a nearby available arrival time below.':'No available arrival found for this party before the last reservation time, 15 minutes before close.')}
 const room=values.room_id||values.dining_area||''
 const candidate:CapacityBooking={id:'candidate',name:values.guest_name,party:Number(values.party_size),start,end:start+duration,tableIds:Array.isArray(values.table_ids)?values.table_ids as string[]:[],room,version:0,seating}
 if(arrivalIsBlocked(data,candidate))throw new ArrivalOptionsError([],'This reservation overlaps a blocked time. Choose another arrival.')
 const plan=planReservationBooking(data,candidate,preferRoom)
 const needsOverride=!plan.ok&&reservationNeedsCapacityOverride(data,candidate)
 if(overrideReason!==undefined){if(!needsOverride)throw new ArrivalOptionsError([],'A capacity override is unavailable for this arrival. Review the available tables and save again.');if(!await canOverrideCapacity(location,data.canManage))throw Error('Host or management access is required to override capacity.');if(overrideReason.trim().length<10)throw Error('Enter an override reason of at least 10 characters.');if(!window.confirm('OVERBOOK CAPACITY: '+values.guest_name+' · '+values.reservation_date+' at '+time12(values.reservation_time)+' · '+values.party_size+' guests. Tables will remain unassigned. This does not confirm house rules or send a message. Continue?'))return null;const r=await supabase.rpc('reservation_overbook_save',{p_location_id:location,p_request_id:request,p_values:values,p_reason:overrideReason.trim(),p_source:source??null,p_inquiry_id:inquiry??null});if(r.error)throw r.error;return r.data as {reservation_id:string;reservation_date:string;already_linked:boolean;overbooked?:boolean}}
 if(!plan.ok){
  const choices=arrivalChoices(data,Number(values.party_size),room,duration,values.reservation_time,seating,preferRoom)
  const overlaps=reservationConflicts(data,candidate)
  throw new ArrivalOptionsError(choices.map(s=>({time:s.time,label:s.area?s.label+' · '+s.area:s.label})),
   plan.reason+(overlaps.length?' Overlapping parties: '+overlaps.map(row=>row.name+' ('+row.party+' guests)').join(', ')+'.':'')+
   (choices.length?' Choose a nearby available time below.':''),
   needsOverride&&await canOverrideCapacity(location,data.canManage))
 }
 const moves=reservationMoves(data,plan.assignments)
 const moveSummary=moves.map(row=>row.name+' · '+time12(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(row.start!*60000)))+': '+row.from.map(id=>data.tables.find(t=>t.id===id)?.name??id).join(' + ')+' to '+row.to.map(id=>data.tables.find(t=>t.id===id)?.name??id).join(' + ')).join('\n')
 const assigned = (plan.assignments.candidate??[]).flatMap(id=>data.tables.filter(t=>t.id===id))
 const area = seating ? seatingArea(assigned) : ''
 const assignedRoom = assigned[0]
 const savedValues = seating && assignedRoom
   ? {...values, room_id:assignedRoom.room, dining_area:assignedRoom.roomName}
   : values
 const labels = assigned.map(t=>t.name).join(' + ')
 if(!window.confirm('Review booking: '+values.guest_name+' · '+values.reservation_date+' at '+time12(values.reservation_time)+' Central · '+values.party_size+' guests.\nTables: '+labels+' · '+duration+' dining minutes.'+(area?'\nSeating: '+area:'')+'\n'+(moveSummary?'Upcoming table changes:\n'+moveSummary+'\n':'')+(plan.arrivalOnly?'Save this reservation on the available tables? Existing bookings keep their current assignments and may still need review.':'Save this booking and the suggested table plan? Other unassigned reservations may receive suggested tables.')))return null
 const saved=await supabase.rpc(moves.length?'reservation_save_replanned':'reservation_save_verified',{p_location_id:location,p_request_id:request,p_values:savedValues,p_fingerprint:data.fingerprint,p_assignments:plan.arrivalOnly?{...plan.assignments,_arrival_only:true}:plan.assignments,p_duration:duration,p_source:source??null,p_inquiry_id:inquiry??null});if(saved.error)throw saved.error;return saved.data as {reservation_id:string;reservation_date:string;already_linked:boolean;capacity_verified?:boolean;message_sent?:boolean}
}
