import {requireCapacitySnapshot,unverifiedAvailability} from './availabilitySnapshot'
import { inquirySeatingPreference, seatingArea } from './reservationSeating'
import { planCapacity, type CapacityData } from './reservationCapacity'
import type { InquiryReservationSource } from '../components/InquiryReservationDialog'

const central = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const centralDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
})

export const arrivalClockValue = (instant: Date) => central.format(instant)

export const maxInquiryOfferTimes = 3

export function availableInquiryArrivalOffers(data: CapacityData, inquiry: InquiryReservationSource) {
  requireCapacitySnapshot(data,inquiry.date)
  if (!data.configured) throw Error(unverifiedAvailability)
  if (data.config.closed) return []
  if (!planCapacity(data).ok) throw Error(unverifiedAvailability)
  const verified: {minute:number;area:string}[] = []
  // Legacy callers and inquiries without an explicit preference default to indoor.
  const seating = inquirySeatingPreference(inquiry.details)
  for (const slot of [...data.slots].sort((a, b) => a.value - b.value)) {
    const instant = new Date(slot.value * 60000)
    if (slot.value <= data.now || slot.value < data.open || slot.value > data.close - 15
      || centralDay.format(instant) !== data.day) continue
    const plan = planCapacity(data, {
      id: 'candidate', name: 'New reservation', party: Number(inquiry.guests),
      start: slot.value, end: slot.value + data.config.duration, tableIds: [], room: '', version: 0, seating,
    })
    if (plan.exhausted) throw Error(unverifiedAvailability)
    if (plan.ok) verified.push({minute:slot.value,area:seatingArea(data.tables.filter(t=>plan.assignments.candidate?.includes(t.id)))})
  }
  return verified
}

