import { seatingArea, type SeatingPreference } from './reservationSeating'
import {planReservationBooking} from './reservationPlanning'
import {type CapacityData,type CapacityBooking} from './reservationCapacity'

const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const minute=(value:number)=>clock.format(new Date(value*60000))
const parse=(value:string)=>{
 const [hour,minutes]=value.split(':').map(Number)
 return hour*60+minutes
}

export function arrivalChoices(data:CapacityData,party:number,room:string,duration:number,requested:string,seating?:SeatingPreference,preferRoom=false){
 const opening=parse(minute(data.open))
 const requestedMinutes=parse(requested)
 const target=Number.isFinite(requestedMinutes)?requestedMinutes+(requestedMinutes<opening?1440:0):opening
 const candidates=data.slots
  .filter(slot=>slot.value>=data.now&&slot.value>=data.open&&slot.value<=data.close-15)
  .map(slot=>({...slot,distance:Math.abs((slot.value-data.open)-(target-opening))}))
  .sort((a,b)=>a.distance-b.distance||a.value-b.value)
 const choices=[]
 for(const slot of candidates){
  const row:CapacityBooking={id:'candidate',name:'New reservation',party,start:slot.value,
   end:slot.value+duration,tableIds:[],room,version:0,seating}
  const plan=planReservationBooking(data,row,preferRoom)
  if(!plan.ok)continue
  const area=seatingArea(data.tables.filter(table=>plan.assignments.candidate?.includes(table.id)))
  choices.push({...slot,area,time:minute(slot.value),ok:true})
  if(choices.length===3)break
 }
 return choices
}
