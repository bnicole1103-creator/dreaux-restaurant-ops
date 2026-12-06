import { planCapacity, type CapacityBooking, type CapacityData } from './reservationCapacity'

export function estimateWalkinWait(snapshot: CapacityData, queue: { id: string; party_size: number }[]) {
  const estimates = new Map<string, string>()
  const earliest = Math.max(snapshot.now, snapshot.open)
  const step = 5
  // A party already past its typical turn stays occupied until staff clear it.
  const commitments = snapshot.bookings.map(booking => booking.live ? {
    ...booking, end: booking.start == null || booking.start + snapshot.config.duration <= snapshot.now
      ? snapshot.close + snapshot.config.duration
      : booking.start + snapshot.config.duration,
  } : booking)
  const planner = { ...snapshot, bookings: commitments }
  for (const guest of queue) {
    let found = false
    const relevant = commitments.filter(row => row.end == null || row.end + snapshot.config.buffer > snapshot.now)
    for (let start = earliest; start <= snapshot.close - 15; start += step) {
      const candidate: CapacityBooking = {
        id: 'walkin:' + guest.id, name: 'Walk-in', party: guest.party_size,
        start, end: start + snapshot.config.duration, tableIds: [], room: '', version: 0,
      }
      const result = planCapacity({ ...planner, bookings: relevant }, candidate, 2500)
      if (result.exhausted) break
      if (!result.ok) continue
      const wait = Math.max(0, Math.ceil((start - snapshot.now) / 5) * 5)
      estimates.set(guest.id, wait === 0 ? 'Table may be ready now' : `About ${wait}–${wait + 15} min`)
      commitments.push({ ...candidate, tableIds: result.assignments[candidate.id] })
      found = true
      break
    }
    if (!found) estimates.set(guest.id, 'No reliable quote yet')
  }
  return estimates
}
