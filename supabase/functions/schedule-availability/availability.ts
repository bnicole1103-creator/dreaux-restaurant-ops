type Row=Record<string,unknown>
export type Window={start:string|null;end:string|null}
export type Availability={status:'approved'|'pending';window:Window;kind:'available'|'unavailable'|'saved';day:string}
export type TimeOff={id:string;status:'approved'|'pending';from:string;through:string;window:Window;partial:boolean}
export type EmployeeAvailability={availability:Availability[];timeOff:TimeOff[]}
export type AvailabilityImport={employees:Record<string,EmployeeAvailability>;warnings:string[];importedAt:string}
const weekdays=['sun','mon','tue','wed','thu','fri','sat']
const exception=(status:unknown)=>status===1||status==='1'||status==='approved'?'approved':status===0||status==='0'||status==='pending'?'pending':null
const flag=(value:unknown)=>value===true||value===1||value==='1'||value==='true'
const clock=(value:unknown)=>typeof value==='string'&&/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)?value.slice(0,5):null
export function isoDay(value:unknown):value is string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false
 const date=new Date(value+'T12:00:00Z')
 return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value
}
export function stepDay(day:string,days:number){
 const date=new Date(day+'T12:00:00Z')
 date.setUTCDate(date.getUTCDate()+days)
 return date.toISOString().slice(0,10)
}
const weekday=(day:string)=>new Date(day+'T12:00:00Z').getUTCDay()
const linkedEmployee=(links:Record<string,string>,id:unknown)=>{
 const key=String(id)
 return /^[0-9]+$/.test(key)?links[key]:undefined
}

export function normalizeAvailability(links:Record<string,string>,availability:Row[],timeOff:Row[],from:string,through:string,location:string){
 const employees=Object.fromEntries(Object.values(links).map(user=>[user,{availability:[],timeOff:[]}])) as Record<string,EmployeeAvailability>
 const effective=new Map<string,{entry:Availability;priority:string}>()
 for(const row of availability){
  const user=linkedEmployee(links,row.user_id)
  const status=exception(row.status)
  if(!user||!status||(row.location_id!=null&&String(row.location_id)!==location))continue
  const repeating=flag(row.repeat)
  const startWeek=isoDay(row.week)?row.week:null
  const endWeek=isoDay(row.week_to)?row.week_to:null
  const lastDay=repeating?endWeek&&startWeek&&weekday(endWeek)===weekday(startWeek)?stepDay(endWeek,6):endWeek:
   startWeek&&stepDay(startWeek,6)
  if(!repeating&&!startWeek)continue
  for(let day=from;day<=through;day=stepDay(day,1)){
   if((startWeek&&day<startWeek)||(lastDay&&day>lastDay))continue
   const key=weekdays[weekday(day)]
   const value=row[key]
   const window={start:clock(row[key+'_from']),end:clock(row[key+'_to'])}
   if(value==null&&!window.start&&!window.end)continue
   const kind=value==='available'?'available':value==='unavailable'?'unavailable':'saved'
   // A dated exception wins over a recurring entry for that day. Keep pending changes separate.
   const identity=user+'/'+day+'/'+status
   const priority=[repeating?'0':'1',startWeek??'',String(row.modified??row.created??''),String(row.id??'').padStart(20,'0')].join('/')
   if(!effective.has(identity)||priority>effective.get(identity)!.priority)effective.set(identity,{entry:{day,status,window,kind},priority})
  }
 }
 for(const [key,{entry}] of effective)employees[key.split('/')[0]].availability.push(entry)
 const seen=new Set<string>()
 for(const row of timeOff){
  const user=linkedEmployee(links,row.user_id)
  const status=exception(row.status)
  const start=row.from_date,end=row.to_date,id=String(row.id??'')
  if(!user||!status||!id||seen.has(id)||(row.location_id!=null&&String(row.location_id)!==location)
   ||!isoDay(start)||!isoDay(end)||start>end||start>through||end<from)continue
  seen.add(id)
  const partial=flag(row.partial)
  employees[user].timeOff.push({id,status,from:start,through:end,partial,
   window:{start:partial?clock(row.partial_from):null,end:partial?clock(row.partial_to):null}})
 }
 for(const employee of Object.values(employees)){
  employee.availability.sort((a,b)=>a.day.localeCompare(b.day)||a.status.localeCompare(b.status))
  employee.timeOff.sort((a,b)=>a.from.localeCompare(b.from)||a.status.localeCompare(b.status))
 }
 return employees
}

export function approvedTimeOffConflicts(requests:TimeOff[],day:string,start:string|null,end:string|null){
 const overnight=!!start&&!!end&&end<start
 const next=stepDay(day,1)
 const dates=overnight?[{date:day,from:start,to:'24:00'},{date:next,from:'00:00',to:end}]:[{date:day,from:start,to:end}]
 // A partial request can cross midnight even when its start date precedes the shift.
 return requests.filter(request=>request.status==='approved'&&dates.some(shift=>{
  const {window}=request
  if(!request.partial)return request.from<=shift.date&&shift.date<=request.through
  if(!window.start||!window.end)return false
  const overlaps=(from:string,to:string)=>!!shift.from&&!!shift.to&&from<shift.to&&to>shift.from
  const wraps=window.end<window.start
  return (request.from<=shift.date&&shift.date<=request.through&&overlaps(window.start,wraps?'24:00':window.end))
   ||(wraps&&request.from<=stepDay(shift.date,-1)&&shift.date<=stepDay(request.through,1)&&overlaps('00:00',window.end))
 }))
}
