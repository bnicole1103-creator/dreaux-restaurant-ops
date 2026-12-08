import {planCapacity,type CapacityData,type CapacityBooking} from './reservationCapacity'

export function replanReservations(data:CapacityData,candidate?:CapacityBooking,maxNodes=40000){
 return planCapacity(data,candidate,maxNodes,true)
}

export function planReservationArrival(data:CapacityData,candidate:CapacityBooking,preferRoom=false){
 const preferred=replanReservations(data,candidate)
 if(preferred.ok||!preferRoom||!candidate.room||candidate.tableIds.length)return preferred
 return replanReservations(data,{...candidate,room:''})
}

// If the day cannot be fully planned, check the requested party against the
// tables already committed during its dining and reset window.
export function planReservationBooking(data:CapacityData,candidate:CapacityBooking,preferRoom=false){
 const ids=candidate.tableIds
 if(ids.length>1&&!data.config.joinGroups.some(group=>group.length===ids.length&&ids.every(id=>group.includes(id)))){
  return {ok:false,assignments:{},reason:'Choose an approved joined-table group.',exhausted:false,arrivalOnly:false}
 }
 const plan=planReservationArrival(data,candidate,preferRoom)
 if(plan.ok)return {...plan,arrivalOnly:false}
 const occupied=reservationConflicts(data,candidate).flatMap(row=>row.tableIds)
 const available={...data,bookings:[],config:{
  ...data.config,blockedTables:[...data.config.blockedTables,...occupied],
 }}
 const direct=planReservationArrival(available,candidate,preferRoom)
 return {...direct,arrivalOnly:direct.ok}
}

export function arrivalIsBlocked(data:CapacityData,candidate:CapacityBooking){
 return !!data.blocks?.some(block=>block.scope==='day'&&candidate.start!=null&&candidate.end!=null&&
  candidate.start<Date.parse(block.ends_at)/60000&&Date.parse(block.starts_at)/60000<candidate.end+data.config.buffer)
}

export function reservationNeedsCapacityOverride(data:CapacityData,candidate:CapacityBooking){
 if(!data.configured||data.config.closed||candidate.start==null||candidate.start<data.now||
  candidate.start<data.open||candidate.start>data.close-15||arrivalIsBlocked(data,candidate))return false
 const unrestricted={...candidate,room:'',tableIds:[],seating:undefined}
 const physicalFit=planReservationBooking(data,unrestricted)
 // A room preference or a restriction from a booking block is not a shortage of seats.
 if(physicalFit.ok)return false
 return !planReservationBooking({...data,blocks:[],config:{...data.config,blockedTables:[]}},unrestricted).ok
}

export function reservationMoves(data:CapacityData,assignments:Record<string,string[]>){
 return data.bookings.filter(row=>!row.live&&row.tableIds.length&&assignments[row.id]&&
  (row.tableIds.length!==assignments[row.id].length||row.tableIds.some(id=>!assignments[row.id].includes(id))))
  .map(row=>({...row,from:row.tableIds,to:assignments[row.id]}))
}

export function reservationConflicts(data:CapacityData,candidate:CapacityBooking){
 const shared=(a:string[],b:string[])=>a.some(id=>b.includes(id))
 const overlap=(a:CapacityBooking,b:CapacityBooking)=>a.start!=null&&a.end!=null&&b.start!=null&&b.end!=null&&
  a.start<b.end+data.config.buffer&&b.start<a.end+data.config.buffer
 return data.bookings.filter(row=>row.id!==candidate.id&&overlap(row,candidate)).map(row=>({
  ...row,
  detail:shared(row.tableIds,candidate.tableIds)?'Uses a selected table during this arrival and reset window':
   row.live?'Seated party occupying tables':row.tableIds.length?'Overlapping reservation with assigned tables':'Overlapping reservation awaiting tables',
  direct:shared(row.tableIds,candidate.tableIds)
 })).sort((a,b)=>Number(b.direct)-Number(a.direct)||(a.start??0)-(b.start??0))
}
