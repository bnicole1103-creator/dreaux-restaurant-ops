import type {CapacityData} from './reservationCapacity'

// An empty array is a valid result. A missing/null array is not an empty restaurant.
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)
const strings=(value:unknown):value is string[]=>Array.isArray(value)&&value.every(x=>typeof x==='string'&&x.length>0)
const validParty=(n:unknown)=>finite(n)&&Number.isInteger(n)&&n>0
const timestamp=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))

export const unverifiedAvailability='Availability could not be verified. Retry before offering times or booking.'

export function isCompleteCapacitySnapshot(value:unknown,day:string):value is CapacityData {
 if(!record(value)||value.day!==day||typeof value.configured!=='boolean'||!finite(value.now)||!finite(value.open)||!finite(value.close)||value.close<=value.open||
   typeof value.fingerprint!=='string'||!value.fingerprint.trim()||!record(value.config))return false
 const c=value.config
 if(typeof c.closed!=='boolean'||!finite(c.duration)||c.duration<=0||!finite(c.buffer)||c.buffer<0||
   !Array.isArray(c.joinGroups)||!c.joinGroups.every(strings)||!strings(c.blockedTables))return false
 return Array.isArray(value.tables)&&value.tables.every(t=>record(t)&&typeof t.id==='string'&&typeof t.name==='string'&&validParty(t.seats)&&typeof t.room==='string'&&typeof t.roomName==='string')&&
  Array.isArray(value.bookings)&&value.bookings.every(b=>record(b)&&typeof b.id==='string'&&typeof b.name==='string'&&
   validParty(b.party)&&(b.start===null||finite(b.start))&&(b.end===null||finite(b.end))&&(!finite(b.start)||!finite(b.end)||b.end>b.start)&&strings(b.tableIds)&&typeof b.room==='string')&&
  Array.isArray(value.blocks)&&value.blocks.every(b=>record(b)&&typeof b.id==='string'&&['day','room','section','table'].includes(String(b.scope))&&
   typeof b.reason==='string'&&timestamp(b.starts_at)&&timestamp(b.ends_at)&&Date.parse(String(b.ends_at))>Date.parse(String(b.starts_at))&&strings(b.tableIds))&&
  Array.isArray(value.slots)&&value.slots.every(s=>record(s)&&finite(s.value)&&typeof s.label==='string')
}

export function requireCapacitySnapshot(value:unknown,day:string):CapacityData {
 if(!isCompleteCapacitySnapshot(value,day))throw Error(unverifiedAvailability)
 return value
}
