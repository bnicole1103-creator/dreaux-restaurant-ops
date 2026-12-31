import {build} from 'esbuild'
import assert from 'node:assert/strict'
const {outputFiles}=await build({entryPoints:['src/lib/reservationAgent.ts'],bundle:true,format:'esm',write:false})
const {reviewReservationAgent,agentPreflight}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
const minute=s=>Date.parse(s)/60000
const now=new Date('2026-12-23T18:00:00Z'),start=minute('2026-12-24T23:00:00Z')
const inquiry={id:'a',source:'Guest form',name:'Test Guest',phone:'5045550101',email:'guest@example.test',guests:2,date:'2026-12-24',received:'2026-12-23T17:01:00Z',status:'New',notes:'',details:{category:'reservation',time:'17:00',occasion:'Dinner',expectations:'Dinner'}}
const data={day:inquiry.date,now:minute(now),open:start-60,close:start+180,configured:true,config:{duration:90,buffer:15,step:15,open:'16:00',close:'20:00',closed:false,joinGroups:[],blockedTables:[]},tables:[{id:'t1',name:'T1',seats:2,room:'inside',roomName:'Dining room'},{id:'t2',name:'T2',seats:2,room:'inside',roomName:'Dining room'},{id:'c',name:'C1',seats:8,room:'courtyard',roomName:'Courtyard'}],bookings:[],blocks:[],fingerprint:'fresh',slots:[{value:start,label:'5 PM'}],canManage:true,organization:'org'}
const review=(row=inquiry,cap=data)=>reviewReservationAgent(cap,row,now)
assert.equal(review().kind,'ready');assert.deepEqual(review().tableIds,['t1'])
assert.equal(review({...inquiry,guests:16}).kind,'staff')
assert.equal(review({...inquiry,status:'Contacted'}).kind,'skip')
assert.equal(review({...inquiry,phone:''}).kind,'staff')
assert.equal(review({...inquiry,details:{...inquiry.details,category:'catering'}}).kind,'staff')
assert.equal(review({...inquiry,notes:'Guest requires special arrangement'}).kind,'staff')
assert.equal(review({...inquiry,details:{...inquiry.details,time:'18:00'}}).kind,'staff')
assert.equal(review(inquiry,{...data,config:{...data.config,closed:true}}).kind,'staff')
assert.equal(review(inquiry,{...data,blocks:[{id:'block',reason:'Private event',scope:'day',starts_at:new Date(start*60000).toISOString(),ends_at:new Date((start+30)*60000).toISOString(),tableIds:[]}]}).kind,'staff')
assert.equal(review(inquiry,{...data,tables:[data.tables[2]]}).kind,'staff')
const old={id:'old',name:'Existing',party:2,start,end:start+90,tableIds:['t1'],room:'inside',version:1,locked:true}
assert.deepEqual(review(inquiry,{...data,bookings:[old]}).tableIds,['t2'])
assert.equal(review(inquiry,{...data,bookings:[{...old,tableIds:[]}]}).kind,'staff')
assert.equal(review(inquiry,{...data,close:start+60}).kind,'staff')
assert.equal(agentPreflight({...inquiry,source:'Host',details:{Type:'table_seating','First time':'5pm','Guest notes':'Seating preference: Indoor dining'}},now).fields.time,'17:00')
console.log('Reservation agent policy, seating, blocks, capacity, incomplete inquiries and existing assignments passed.')

