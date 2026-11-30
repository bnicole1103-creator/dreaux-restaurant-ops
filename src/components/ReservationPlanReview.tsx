import {capacityClock,planCapacity,type CapacityData,type CapacityBooking,type CapacityResult} from '../lib/reservationCapacity'
import {reservationConflicts,reservationMoves} from '../lib/reservationPlanning'

export function ReservationPlanReview({data,candidate,plan,existingPlan}:{data:CapacityData;candidate:CapacityBooking;plan:CapacityResult;existingPlan?:CapacityResult}){
 const conflicts=reservationConflicts(data,candidate)
 const directFit=plan.ok?null:planCapacity({
  ...data,bookings:[],config:{
   ...data.config,
   blockedTables:[...data.config.blockedTables,...conflicts.flatMap(row=>row.tableIds)],
  },
 },candidate)
 const moves=plan.ok?reservationMoves(data,plan.assignments):[]
 const names=(ids:string[])=>ids.map(id=>data.tables.find(t=>t.id===id)?.name??id).join(' + ')
 return <section aria-label="Reservation conflict and table plan review">
  {existingPlan&&conflicts.length>0&&<section aria-label="Existing booking table combinations">
   <h4>Existing booking table combinations</h4>
   {existingPlan.ok?<ul>{conflicts.map(row=>{
    const ids=(plan.ok?plan:existingPlan).assignments[row.id]??[]
    const suggested=ids.length!==row.tableIds.length||ids.some(id=>!row.tableIds.includes(id))
    return <li key={row.id}><strong>{row.name} · {row.party} guests</strong> · {capacityClock(row.start!)} · {names(ids)}{suggested?' (suggested)':''}</li>
   })}</ul>:<p role="alert">Existing bookings need review before availability can be verified: {existingPlan.reason}</p>}
  </section>}
  {!plan.ok&&<p role="status">{existingPlan?.ok===false?(conflicts.length?'':'Existing bookings need review: '+existingPlan.reason):plan.reason} You can review the parties below and save a capacity override with tables pending.</p>}
  {directFit?.ok&&<p><strong>{names(directFit.assignments[candidate.id])}</strong> fits this party around current table assignments. The full plan still needs review before the booking can be verified.</p>}
  {moves.length>0&&<><h4>Upcoming reservations to move</h4><ul>{moves.map(row=><li key={row.id}><strong>{row.name} · {row.party} guests</strong> · {capacityClock(row.start!)} · {names(row.from)} to {names(row.to)}</li>)}</ul></>}
  {conflicts.length>0&&<details open={!plan.ok}><summary>Overlapping parties to review ({conflicts.length})</summary><p>These parties overlap the requested dining and reset window. A time overlap alone can still fit on different tables.</p><ul>{conflicts.map(row=><li key={row.id}><strong>{row.name} · {row.party} guests</strong> · {capacityClock(row.start!)} · {names(row.tableIds)||'Tables pending'}<br/>{row.detail}</li>)}</ul></details>}
  {!plan.ok&&!conflicts.length&&<p>No loaded party overlaps this arrival. Check party size, room, approved table combinations, blocks, and other unresolved bookings for the day.</p>}
 </section>
}
