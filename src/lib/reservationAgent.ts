import {isCompleteCapacitySnapshot,unverifiedAvailability} from './availabilitySnapshot'
import {inquiryDetails,inquiryReservationFields} from './inquiryReservationFields'
import {normalizeInquiryStatus} from './inquiryDisplay'
import {inquiryReservationNotes} from './inquiryTags'
import {inquirySeatingPreference,seatingArea} from './reservationSeating'
import {planCapacity,type CapacityData,type CapacityBooking} from './reservationCapacity'
import {arrivalIsBlocked,reservationConflicts} from './reservationPlanning'

export type AgentInquiry={id:string;source:'Guest form'|'Host';name:string;phone:string;email:string;guests:number;date:string;received:string;status:string;notes:string;details:Record<string,unknown>}
export type AgentReview={kind:'staff'|'skip';reason:string}|{kind:'ready';reason:string;fields:ReturnType<typeof inquiryReservationFields>;tableIds:string[];roomId:string;area:string;duration:number;fingerprint:string;notes:string}
const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'})
const regular=/^(reservation|restaurant reservation|traditional|traditional table seating|table|table seating|table_seating|standard)$/i
const normalNote=/^(none|n\/a|na|no|no requests?|no special requests?|nothing|regular reservation|dinner|brunch|lunch|drinks|birthday|anniversary|celebration|just dinner|just brunch|just lunch)[.!]?$/i
const nonstandard=/\b(private|buyout|catering|mobile|gallons?|deposit|contract|package|pricing|minimum|large party|special arrangement|wheelchair|allerg\w*|high chair|cake|decor\w*|surprise)\b/i
export const agentKey=(row:AgentInquiry)=>row.source+':'+row.id
export function agentPreflight(row:AgentInquiry,now=new Date()):{fields:ReturnType<typeof inquiryReservationFields>;notes:string}|{kind:'staff'|'skip';reason:string}{
 const status=normalizeInquiryStatus(row.status)
 if(!['New','Ready for review'].includes(status))return {kind:'skip',reason:'Already being handled or closed.'}
 const details=inquiryDetails(row.details),fields=inquiryReservationFields(row)
 const kind=String(details.Type??details.category??'').trim()
 if(!regular.test(kind))return {kind:'staff',reason:'Not an identified traditional reservation.'}
 if(Number(fields.size)>15)return {kind:'staff',reason:'Private-event follow-up: more than 15 guests.'}
 if(!fields.name||!fields.phone||!/^[+0-9().\s-]+$/.test(fields.phone)||fields.phone.replace(/\D/g,'').length<7||!fields.date||!fields.time||!fields.size)return {kind:'staff',reason:'Missing or invalid guest details, party size, date or first arrival time.'}
 if(fields.date<today.format(now)||!Number.isFinite(Date.parse(fields.date+'T12:00:00Z'))||new Date(fields.date+'T12:00:00Z').toISOString().slice(0,10)!==fields.date)return {kind:'staff',reason:'Requested date is past or invalid.'}
 if(fields.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email))return {kind:'staff',reason:'Guest email needs correction.'}
 if(String(details.Package??'').trim()||String(details['Guest follow-up']??'').trim())return {kind:'staff',reason:'Package or existing guest follow-up needs review.'}
 const guestNotes=String(details['Guest notes']??'').replace(/^Seating preference: [^\n]+\n?/im,'').trim()
 const special=[row.notes,guestNotes,details.expectations,details.dietary,details.location,details.fulfillment,details.Details].map(x=>String(x??'').trim()).filter(Boolean)
 if(special.some(x=>!normalNote.test(x))||nonstandard.test(String(details.occasion??'')))return {kind:'staff',reason:'Special requests, event details or internal notes require staff review.'}
 const notes=inquiryReservationNotes(row.notes??'',details)
 if(notes.length>4700)return {kind:'staff',reason:'Long inquiry notes need staff review.'}
 return {fields,notes:['Reservation agent · automated capacity review · guest confirmation pending',notes].filter(Boolean).join('\n')}
}
export function reviewReservationAgent(data:CapacityData,row:AgentInquiry,now=new Date()):AgentReview{
 const pre=agentPreflight(row,now);if('kind' in pre)return pre
 const {fields,notes}=pre
 if(!isCompleteCapacitySnapshot(data,fields.date))return {kind:'staff',reason:unverifiedAvailability}
 if(!data.configured||data.config.closed)return {kind:'staff',reason:'No verified open service settings for the requested day.'}
 const start=data.slots.find(s=>clock.format(new Date(s.value*60000))===fields.time)?.value
 const duration=data.config.duration
 if(start===undefined||start<data.now||start*60000<=now.getTime()||start+duration+data.config.buffer>data.close)return {kind:'staff',reason:'First requested time is outside the available dining window.'}
 const seating=inquirySeatingPreference(row.details)
 const candidate:CapacityBooking={id:'candidate',name:fields.name,party:Number(fields.size),start,end:start+duration,room:'',tableIds:[],version:0,seating}
 if(arrivalIsBlocked(data,candidate))return {kind:'staff',reason:'Requested time overlaps a booking block.'}
 if(data.bookings.some(b=>b.start===null||b.end===null))return {kind:'staff',reason:'Existing bookings have incomplete times.'}
 const conflicts=reservationConflicts(data,candidate)
 if(conflicts.some(b=>!b.tableIds.length))return {kind:'staff',reason:'An overlapping party has not been assigned tables.'}
 // Never change another reservation or choose an unapproved fallback area.
 const plan=planCapacity({...data,bookings:conflicts},candidate,40000,false)
 const ids=plan.assignments.candidate??[],tables=data.tables.filter(t=>ids.includes(t.id))
 if(!plan.ok||!ids.length||tables.length!==ids.length)return {kind:'staff',reason:plan.exhausted?'Availability search limit reached.':'No verified tables at the first requested time.'}
 const area=seatingArea(tables)
 if(seating==='indoor'&&area.includes('Courtyard'))return {kind:'staff',reason:'Indoor seating unavailable; courtyard needs guest approval.'}
 return {kind:'ready',reason:'Requested time fits without moving another booking.',fields,tableIds:ids,roomId:tables[0].room,area,duration,fingerprint:data.fingerprint,notes}
}


// The background edge function bundles the same bounded read-only retry policy.
export {readAvailability} from './availabilityRead'
