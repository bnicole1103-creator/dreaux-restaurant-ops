import {requireCapacitySnapshot} from './availabilitySnapshot'
import {planCapacity,type CapacityData} from './reservationCapacity'
import {inquiryClock,inquiryReservationFields} from './inquiryReservationFields'
import {inquirySeatingPreference,seatingArea} from './reservationSeating'
import type {InquiryReservationSource} from '../components/InquiryReservationDialog'

const central = 'America/Chicago'
const slotClock = new Intl.DateTimeFormat('en-GB',{timeZone:central,hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const timeFields = [
 ['First time','eventTime','time','firstTime','preferred_time','preferredTime','reservation_time'],
 ['Second time','secondTime','second_preferred_time'],
 ['Third time','thirdTime','third_preferred_time'],
]

export function inquiryAvailability(data:CapacityData,inquiry:InquiryReservationSource) {
 const fields=inquiryReservationFields(inquiry)
 requireCapacitySnapshot(data,fields.date)
 if(!data.configured||data.config.closed||!fields.size)return null
 const requested=[...new Set(timeFields.map(keys=>keys.map(key=>inquiryClock(inquiry.details[key])).find(Boolean)).filter((time):time is string=>!!time))]
 const party=Number(fields.size),duration=data.config.duration,seating=inquirySeatingPreference(inquiry.details)
 const slots=data.slots.filter(slot=>slot.value>=data.now&&slot.value>=data.open&&slot.value+duration+data.config.buffer<=data.close)
 const baseline=planCapacity(data)
 const planAt=(minute:number)=>{
  const plan=planCapacity(data,{id:'candidate',name:'Inquiry',party,start:minute,end:minute+duration,tableIds:[],room:'',version:0,seating})
  const area=plan.ok?seatingArea(data.tables.filter(t=>plan.assignments.candidate?.includes(t.id))):''
  return {area,exhausted:plan.exhausted}
 }
 if(!baseline.ok)return {requested:requested.map(time=>({time,label:'Needs staff review'})),alternatives:[],verified:false}
 const clock=(value:number)=>slotClock.format(new Date(value*60000))
 let exhausted=false
 const requestedChecks=requested.map(time=>{
  const slot=slots.find(s=>clock(s.value)===time)
  if(!slot)return {time,label:'Outside available arrival times'}
  const check=planAt(slot.value)
  exhausted ||= check.exhausted
  return {time,label:check.area || (check.exhausted?'Needs staff review':'No fitting tables')}
 })
 const alternatives:{minute:number;area:string}[]=[]
 const requestedSlot=data.slots.find(slot=>clock(slot.value)===requested[0])?.value
 const candidates=requestedSlot===undefined?slots:[...slots].sort((a,b)=>Math.abs(a.value-requestedSlot)-Math.abs(b.value-requestedSlot)||a.value-b.value)
 for(const slot of candidates){
  if(requested.includes(clock(slot.value)))continue
  const {area,exhausted:limited}=planAt(slot.value)
  exhausted ||= limited
  if(area)alternatives.push({minute:slot.value,area})
  if(alternatives.length===3)break
 }
 if(exhausted)return {requested:requested.map(time=>({time,label:'Needs staff review'})),alternatives:[],verified:false}
 return {requested:requestedChecks,alternatives,verified:true}
}


