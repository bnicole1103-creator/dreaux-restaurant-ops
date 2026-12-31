import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {reviewReservationAgent as backgroundReview,readAvailability as backgroundRead} from '../supabase/functions/reservation-agent-background/policy.js'
const load=async path=>{
 const {outputFiles}=await build({entryPoints:[path],bundle:true,format:'esm',write:false})
 return import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
}
const {readAvailability}=await load('src/lib/availabilityRead.ts')
const {requireCapacitySnapshot}=await load('src/lib/availabilitySnapshot.ts')
const {inquiryAvailability}=await load('src/lib/inquiryAvailability.ts')
const {availableInquiryArrivalOffers}=await load('src/lib/inquiryArrivalOptions.ts')
const {reviewReservationAgent}=await load('src/lib/reservationAgent.ts')
const minute=s=>Date.parse(s)/60000
const now=new Date('2026-12-30T18:00:00Z'),start=minute('2026-12-31T23:00:00Z')
const row={id:'fake',source:'Guest form',name:'Test Guest',phone:'5045550101',email:'guest@example.test',guests:2,date:'2026-12-31',received:now.toISOString(),status:'New',notes:'',details:{category:'reservation',time:'17:00'}}
const data={day:row.date,now:minute(now),open:start-60,close:start+180,configured:true,config:{duration:90,buffer:15,step:15,open:'16:00',close:'20:00',closed:false,joinGroups:[],blockedTables:[]},tables:[{id:'t1',name:'T1',seats:2,room:'inside',roomName:'Dining room'}],bookings:[],blocks:[],fingerprint:'fresh',slots:[{value:start,label:'5 PM'}],canManage:true,organization:'org'}
assert.equal(requireCapacitySnapshot(data,row.date),data)
assert.equal(inquiryAvailability(data,row).requested[0].label,'indoor dining')
assert.equal(availableInquiryArrivalOffers(data,row).length,1)
for(const invalid of [null,{...data,blocks:undefined},{...data,blocks:null},{...data,bookings:null},{...data,tables:null},{...data,slots:null},{...data,fingerprint:''},{...data,day:'2027-01-01'},{...data,config:{...data.config,blockedTables:null}},{...data,bookings:[{id:'x',name:'Unknown',party:null,start,end:start+30,room:'',tableIds:[]}]}]){
 assert.throws(()=>requireCapacitySnapshot(invalid,row.date),/not be verified/)
 assert.throws(()=>inquiryAvailability(invalid,row),/not be verified/)
 assert.throws(()=>availableInquiryArrivalOffers(invalid,row),/not be verified/)
 assert.equal(reviewReservationAgent(invalid,row,now).kind,'staff')
 assert.equal(backgroundReview(invalid,row,now).kind,'staff')
}
const block={id:'blocked',reason:'Private event',scope:'day',starts_at:new Date((start-5)*60000).toISOString(),ends_at:new Date((start+30)*60000).toISOString(),tableIds:['t1'],version:1}
const blocked={...data,blocks:[block]}
assert.notEqual(inquiryAvailability(blocked,row).requested[0].label,'indoor dining')
assert.deepEqual(availableInquiryArrivalOffers(blocked,row),[])
assert.equal(backgroundReview(blocked,row,now).kind,'staff')
assert.equal(backgroundReview(data,row,now).kind,'ready')
const pending={...data,bookings:[{id:'pending',name:'Pending',party:2,start:null,end:null,room:'',tableIds:[]}]}
assert.equal(inquiryAvailability(pending,row).verified,false)
assert.throws(()=>availableInquiryArrivalOffers(pending,row),/not be verified/)
assert.equal(backgroundReview(pending,row,now).kind,'staff')
for(const read of [readAvailability,backgroundRead]){
 let calls=0,first
 const value=await read(signal=>{
  calls++
  if(calls===1){first=signal;return Promise.resolve({data:null,error:{message:'AbortError: signal is aborted'},status:0})}
  assert.notEqual(signal,first)
  assert.equal(signal.aborted,false)
  return Promise.resolve({data,error:null})
 },undefined,30,1)
 assert.equal(value,data);assert.equal(calls,2)
 calls=0
 await assert.rejects(read(()=>{calls++;return Promise.resolve({data:null,error:{message:'Permission denied'},status:403})},undefined,30,1),/Permission denied/)
 assert.equal(calls,1)
 calls=0
 await assert.rejects(read(()=>{calls++;return new Promise(()=>{})},undefined,10,1),/timed out/)
 assert.equal(calls,2)
 const controller=new AbortController();calls=0
 const work=read(()=>{calls++;return new Promise(()=>{})},controller.signal,100,1)
 controller.abort(new DOMException('Inquiry changed','AbortError'))
 await assert.rejects(work,/Inquiry changed/)
 assert.equal(calls,1)
 calls=0
 const parent=new AbortController()
 const backoff=read(()=>{calls++;return Promise.resolve({data:null,error:{name:'AbortError',message:'signal aborted'}})},parent.signal,100,100)
 setTimeout(()=>parent.abort(),10)
 await assert.rejects(backoff)
 assert.equal(calls,1)
}
console.log('Inquiry snapshot, unknown counts, block enforcement, staff/background agent parity, fresh retries, timeout and cancellation guards passed.')
