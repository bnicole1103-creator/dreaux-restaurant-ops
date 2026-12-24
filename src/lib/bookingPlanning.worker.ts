import {reviewReservationAgent} from './reservationAgent'
import {arrivalChoices} from './arrivalChoices'
import {availableInquiryArrivalOffers} from './inquiryArrivalOptions'
import {planReservationBooking,replanReservations,reservationNeedsCapacityOverride,reservationConflicts} from './reservationPlanning'
import type {CapacityBooking,CapacityData} from './reservationCapacity'
import type {SeatingPreference} from './reservationSeating'

export const bookingPlanningOperations={
 agentReview:reviewReservationAgent,
 choices:arrivalChoices,
 offers:availableInquiryArrivalOffers,
 savePlan(data:CapacityData,candidate:CapacityBooking,time:string,preferRoom:boolean){
  const plan=planReservationBooking(data,candidate,preferRoom)
  return {plan,needsOverride:!plan.ok&&reservationNeedsCapacityOverride(data,candidate),
   choices:plan.ok?[]:arrivalChoices(data,candidate.party,candidate.room,data.config.duration,time,candidate.seating,preferRoom),
   overlaps:plan.ok?[]:reservationConflicts(data,candidate)}
 },
 preview(data:CapacityData,candidate:CapacityBooking|null,party:number,room:string,time:string,seating:SeatingPreference|undefined,preferRoom:boolean){
  const baseline=replanReservations(data)
  const reviewed=candidate?planReservationBooking(data,candidate,preferRoom):null
  const options=data.configured&&!data.config.closed&&party>0
   ?arrivalChoices(data,party,room,data.config.duration,time||data.config.open,seating,preferRoom).map(option=>{
    const plan=planReservationBooking(data,{id:'candidate',name:'New reservation',party,start:option.value,
     end:option.value+data.config.duration,tableIds:[],room,version:0,seating},preferRoom)
    return {...option,tableNames:(plan.assignments.candidate??[]).map(id=>data.tables.find(t=>t.id===id)?.name).filter(Boolean).join(' + ')}
   }):[]
  return {baseline,reviewed,options}
 },
}

type Message = {[K in keyof typeof bookingPlanningOperations]:{
 operation:K;args:Parameters<(typeof bookingPlanningOperations)[K]>
}}[keyof typeof bookingPlanningOperations]

self.onmessage=({data}:MessageEvent<Message>)=>{
 try{
  const {operation,args}=data
  const run=bookingPlanningOperations[operation] as (...values:typeof args)=>unknown
  self.postMessage({result:run(...args)})
 }catch(error){self.postMessage({error:(error as Error).message||'Availability could not be checked.'})}
}

