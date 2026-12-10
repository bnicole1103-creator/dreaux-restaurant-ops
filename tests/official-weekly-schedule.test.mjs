import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db=new PGlite()
const location='10000000-0000-0000-0000-000000000001'
const manager='20000000-0000-0000-0000-000000000001'
const employee='20000000-0000-0000-0000-000000000002'
const nextMonday="(date_trunc('week',now() at time zone 'America/Chicago')::date+7)"
const availabilityAccess=readFileSync('supabase/migrations/20261210190000_schedule_availability_access.sql','utf8')
const calendarMigration=readFileSync('supabase/migrations/20261210170000_staff_schedule_calendar.sql','utf8')
const missingSalesMigration=readFileSync('supabase/migrations/20261210180000_missing_closeout_sales_progress.sql','utf8')
const manualImports=readFileSync('supabase/migrations/20261210160000_manual_7shifts_imports.sql','utf8')
const crewTools=readFileSync('supabase/migrations/20261016_staff_tools_bundle.sql','utf8')
const migration=readFileSync('supabase/migrations/20261210150000_official_weekly_schedule.sql','utf8')

try{
 await db.exec(`
  create role anon; create role authenticated;
  create schema auth; create schema crew_ops_private; create schema staff_ops_private; create schema shift_quest_private; create schema shift_context_private;
  create table public.shifts(id uuid,location_id uuid);
  create table public.mod_closeouts(shift_id uuid,location_id uuid);
  create table public.mod_staff_reviews(shift_id uuid,user_id uuid,rating integer);
  create table public.daily_closeouts(location_id uuid,user_id uuid,closeout_date date,scheduled_start time,status text,deleted_at timestamptz,net_sales numeric);
  create table shift_context_private.test_plans(location_id uuid,day date,plan jsonb);
  create function shift_context_private.target_day(uuid,date) returns jsonb language sql as $$
   select plan from shift_context_private.test_plans where location_id=$1 and day=$2
  $$;
  create table public.crew_coverage_requests(id uuid,location_id uuid,business_date date,status text,
   note text,original_user uuid,cover_user uuid,requested_by uuid,created_at timestamptz);
  create table public.closeout_peer_votes(location_id uuid,recipient_id uuid,voter_id uuid,business_date date);
  create table shift_quest_private.daily_awards(location_id uuid,user_id uuid,mission text,design jsonb,awarded_at timestamptz);
  create table shift_quest_private.deadline_notices(location_id uuid,user_id uuid,mission text,dismissed_at timestamptz);
  create table public.quest_badge_awards(location_id uuid,mission_key text,employee_id uuid,badge jsonb,awarded_at timestamptz);
  create table public.quest_mission_badges(location_id uuid,mission_key text,label text);
  create function auth.uid() returns uuid language sql stable as $$select current_setting('test.actor')::uuid$$;
  create table public.locations(id uuid primary key);
  create table public.profiles(id uuid,full_name text);
  create table public.location_memberships(location_id uuid,user_id uuid,status text,role text default 'server');
  create table public.team_schedule_links(location_id uuid,user_id uuid,employee_key text);
  create table public.home_schedule_cache(location_id uuid,schedule_date date,rows jsonb,synced_at timestamptz,last_error text,
   primary key(location_id,schedule_date));
  create table public.crew_schedule_overrides(location_id uuid,business_date date,rows jsonb,upstream_rows jsonb,upstream_error text,primary key(location_id,business_date));
  create function public.closeout_is_member(uuid) returns boolean language sql as $$select $1='${location}'::uuid$$;
  create function public.mod_is_manager(uuid) returns boolean language sql as $$select auth.uid()='${manager}'::uuid$$;
  create function public.team_employee_profile(uuid,uuid,date,date) returns jsonb language plpgsql as $$
  begin
   if auth.uid()<>$2 and not public.mod_is_manager($1) then raise exception 'Profile access required';end if;
   return jsonb_build_object('manager_view',public.mod_is_manager($1),'closeouts',
    '[{"sales":100,"target":100},{"sales":100,"target":100},{"sales":100,"target":100}]'::jsonb);
  end
  $$;
  create function public.team_profile_resolve(uuid,uuid,text) returns jsonb language sql as $$select '{}'::jsonb$$;
  create function public.crew_room_access(uuid) returns boolean language sql as $$select public.closeout_is_member($1)$$;
  create function public.closeout_is_member_for_tasks(uuid,uuid) returns boolean language sql as $$select true$$;
  create function crew_ops_private.manager(uuid) returns boolean language sql as $$
   select public.closeout_is_member($1) and auth.uid()='${manager}'::uuid
  $$;
  create function staff_ops_private.cutoff(date) returns timestamptz language sql as
   $$select (($1+1)+time '04:00') at time zone 'America/Chicago'$$;
  create function crew_ops_private.day_rows(uuid,date) returns jsonb language sql as $$
   select coalesce((select rows from public.home_schedule_cache where location_id=$1 and schedule_date=$2),'[]')
  $$;
  ${crewTools.slice(crewTools.indexOf('create or replace function crew_ops_private.keep_override()'),
   crewTools.indexOf('-- Normalize manager input'))}
  create function public.crew_schedule_save(uuid,date,jsonb,jsonb) returns void language plpgsql as $$
  begin
   if $3 is distinct from crew_ops_private.day_rows($1,$2) then raise exception 'The schedule changed';end if;
   perform set_config('crew_ops.local_apply','on',true);
   insert into public.crew_schedule_overrides(location_id,business_date,rows) values($1,$2,$4)
    on conflict(location_id,business_date) do update set rows=excluded.rows;
   insert into public.home_schedule_cache values($1,$2,$4,now(),null)
    on conflict(location_id,schedule_date) do update set rows=excluded.rows,synced_at=excluded.synced_at;
   perform set_config('crew_ops.local_apply','',true);
  end;
  $$;
  insert into public.locations values('${location}');
  insert into public.profiles values('${employee}','Crew member');
  insert into public.location_memberships values('${location}','${employee}','active');
  insert into public.home_schedule_cache values('${location}',${nextMonday},
   '[{"id":"imported","name":"Crew member","role":"Host"}]',now(),null);
  set test.actor='${manager}';
 `)
 await db.exec(migration)
 await db.exec(migration)
 const {rows:[{week}]}=await db.query(`select official_schedule_week($1,${nextMonday}) as week`,[location])
 assert.equal(week.official,false)
 assert.equal(week.days.length,7)
 assert.equal(week.days[0].rows[0].id,'imported')
 const getWeek=async()=>(await db.query(`select staff_week_schedule($1,${nextMonday}) as week`,[location])).rows[0].week
 const first=week.days[0].day,second=week.days[1].day
 const sunday=new Date(Date.parse(first+'T00:00:00Z')-86400000).toISOString().slice(0,10)
 const row={id:'official',user_id:employee,name:'Crew member',role:'Server'}
 const payload=[{day:first,snapshot:week.days[0].rows,rows:[row]},{day:second,snapshot:[],rows:[]}]
 const publish=(days=payload,request=crypto.randomUUID())=>db.query(
  `select official_schedule_publish($1,${nextMonday},$2,$3::jsonb)`,[location,request,JSON.stringify(days)],
 )
 const enabled=async()=>(await db.query('select official_schedule_enabled($1) as enabled',[location])).rows[0].enabled
 await assert.rejects(publish([payload[0],{...payload[1],snapshot:[row]}]),/schedule changed/)
 assert.equal(await enabled(),false)
 assert.equal((await getWeek())[first].crew[0].id,'imported')
 const request=crypto.randomUUID()
 await publish(payload,request)
 await publish(payload,request)
 assert.equal(await enabled(),true)
 await db.exec(manualImports)
 await db.exec(manualImports)
 assert.equal(await enabled(),false,'Existing publications keep imports on after the update')
 assert.equal((await getWeek())[first].crew[0].id,'official')
 assert.equal((await getWeek())[first].crew[0].user_id,undefined)
 assert.deepEqual((await getWeek())[second].crew,[])
 const third=week.days[2].day
 const importShift=(day,id)=>db.query(`insert into public.home_schedule_cache
  values($1,$2,$3::jsonb,now(),null)
  on conflict(location_id,schedule_date) do update set rows=excluded.rows`,
  [location,day,JSON.stringify([{id,name:'Crew member',role:'Host'}])])
 const setPaused=paused=>db.query('select set_7shifts_imports_paused($1,$2)',[location,paused])
 await importShift(first,'upstream')
 assert.equal((await getWeek())[first].crew[0].id,'official')
 await importShift(third,'new')
 assert.equal((await getWeek())[third].crew[0].id,'new')
 await publish([{...payload[0],snapshot:[row],rows:[{...row,role:'Host'}]}])
 assert.equal(await enabled(),false,'Publishing in the app leaves imports on')
 await setPaused(true)
 assert.equal(await enabled(),true)
 await importShift(third,'paused')
 assert.equal((await getWeek())[third].crew[0].id,'new')
 const fourth=week.days[3].day
 await importShift(fourth,'paused-insert')
 assert.deepEqual((await getWeek())[fourth].crew,[])
 await publish([{...payload[0],snapshot:[{...row,role:'Host'}],rows:[{...row,role:'Bartender'}]}])
 assert.equal((await getWeek())[first].crew[0].role,'Bartender')
 assert.equal(await enabled(),true,'Publishing in the app leaves imports paused when chosen')
 await setPaused(false)
 await importShift(third,'resumed')
 assert.equal((await getWeek())[third].crew[0].id,'resumed')
 await db.exec(calendarMigration)
 await db.exec(calendarMigration)
 const selectedSunday=(await db.query('select official_schedule_week($1,$2) as week',[location,sunday])).rows[0].week
 assert.equal(selectedSunday.days[0].day,sunday)
 assert.equal(selectedSunday.days[1].day,first)
 assert.equal(selectedSunday.days.length,7)
 await db.query("select official_schedule_publish($1,$2,$3,$4)",[
  location,sunday,crypto.randomUUID(),JSON.stringify([{day:sunday,snapshot:[],rows:[row]}]),
 ])
 assert.equal(await enabled(),false)
 await db.query("insert into public.profiles values($1,'Manager')",[manager])
 for(const status of ['pending','approved','rejected']){
  await db.query("insert into public.crew_coverage_requests values($1,$2,$3,$4,'request detail',$5,$6,$5,now())",
   [crypto.randomUUID(),location,first,status,manager,status==='approved'?manager:employee])
 }
 const getCalendar=async()=>(await db.query("select staff_schedule_calendar($1,$2,$2::date+41) as calendar",[location,sunday])).rows[0].calendar
 const calendar=await getCalendar()
 assert.equal(Object.keys(calendar.days).length,42)
 assert.equal(calendar.days[sunday].crew[0].id,'official')
 assert.deepEqual(calendar.requests.map(request=>request.status).sort(),['approved','pending','rejected'])
 const preset={role:'Server',start_time:'16:00',end_time:'22:00',requires_tasks:true,user_id:employee}
 const {rows:[{presets}]}=await db.query("select schedule_shift_presets($1,'Dinner',$2) as presets",[location,preset])
 assert.equal(presets[0].label,'Dinner')
 assert.equal(presets[0].shift.requires_tasks,true)
 assert.equal(presets[0].shift.user_id,undefined)
 await assert.rejects(db.query("select schedule_shift_presets($1,'Dinner',$2)",[location,{...preset,end_time:'25:00'}]),/Provide a preset/)
 await db.query("insert into shift_quest_private.daily_awards values($1,$2,'Teamwork','{}',now())",[location,employee])
 await db.query("insert into shift_quest_private.deadline_notices values($1,$2,'quiz',null),($1,$2,'quiz',now()),($1,$2,'tasks',null),($1,$3,'challenge',null)",[location,employee,manager])
 await db.query("insert into public.shifts values($1,$3),($2,$3)",[manager,employee,location])
 await db.query("insert into public.mod_closeouts values($1,$3),($2,$3)",[manager,employee,location])
 await db.query("insert into public.mod_staff_reviews values($1,$2,8),($2,$2,9),($1,$1,2)",[manager,employee])
 const {rows:[{performance}]}=await db.query("select schedule_employee_performance($1,$2) as performance",[location,employee])
 assert.equal(performance.badges[0].earned,1)
 assert.deepEqual(performance.missed_notices,{quiz:2,tasks:1})
 await db.exec(missingSalesMigration)
 await db.exec(missingSalesMigration)
 const {rows:[{review_total}]}=await db.query("select schedule_employee_performance($1,$2)->'manager_reviews' as review_total",[location,employee])
 assert.deepEqual(review_total,{count:2,total:17,possible:20})
 const {rows:[dates]}=await db.query(`select
  ((now() at time zone 'America/Chicago')-interval '4 hours')::date::text as today,
  (((now() at time zone 'America/Chicago')-interval '4 hours')::date-2)::text as overdue`)
 const shiftsFor=day=>[
  {...row,id:'missed',start:day+'T16:00:00-06:00',requires_closeout:true},
  {...row,id:'completed',start:day+'T19:00:00-06:00',requires_closeout:true},
  {...row,id:'optional',start:day+'T20:00:00-06:00',requires_closeout:false},
 ]
 for(const day of [dates.overdue,dates.today]){
  await db.query('insert into public.home_schedule_cache values($1,$2,$3,now(),null)',[location,day,JSON.stringify(shiftsFor(day))])
  await db.query('insert into shift_context_private.test_plans values($1,$2,$3)',[location,day,
   JSON.stringify({ready:true,rows:shiftsFor(day).map(shift=>({shift_id:shift.id,target:100}))})])
 }
 const addCloseout=(id,status,deleted=false)=>db.query(`
  insert into public.daily_closeouts values($1,$2,$3,($4::timestamptz at time zone 'America/Chicago')::time,$5,
   case when $6 then now() end,75)`,
  [location,employee,dates.overdue,shiftsFor(dates.overdue).find(shift=>shift.id===id).start,status,deleted])
 await addCloseout('completed','submitted')
 await addCloseout('missed','draft')
 await addCloseout('missed','submitted',true)
 const range=[location,employee,dates.overdue,dates.today]
 const getMissing=async()=>(await db.query('select team_profile_details($1,$2,$3,$4) as p',range)).rows[0].p.missing_closeout_sales
 const getScore=async()=>(await db.query('select profile_performance_ranks($1,$2,$3,$4) as ranks',range)).rows[0].ranks.sales.score
 assert.deepEqual((await getMissing()).map(({id,sales,target})=>({id,sales,target})),[{id:'missed',sales:0,target:100}])
 assert.equal(await getScore(),75)
 await addCloseout('missed','submitted')
 assert.deepEqual(await getMissing(),[])
 assert.equal(await getScore(),100)
 await db.exec(availabilityAccess)
 await db.query("insert into public.team_schedule_links values($1,$2,'123'),($1,$3,'456'),($4,$2,'789'),($1,$2,'app:manual')",
  [location,employee,manager,crypto.randomUUID()])
 assert.deepEqual((await db.query("select schedule_availability_links($1) as links",[location])).rows[0].links,{'123':employee})
 await db.query("select set_config('test.actor',$1,false)",[employee])
 await assert.rejects(db.query("select schedule_availability_links($1)",[location]),/Management schedule access required/)
 assert.deepEqual((await getCalendar()).requests.map(request=>request.status).sort(),['pending','rejected'])
 await assert.rejects(db.query("select schedule_employee_performance($1,$2)",[location,manager]),/Management schedule access required/)
 await assert.rejects(db.query("select schedule_shift_presets($1)",[location]),/Management schedule access required/)
 assert.equal((await db.query("select my_badge_collection($1) as collection",[location])).rows[0].collection.badges[0].earned,1)
 await assert.rejects(setPaused(true),/Management schedule access required/)
 await assert.rejects(publish(),/Management schedule access required/)
 await assert.rejects(db.query(`select official_schedule_week($1,${nextMonday})`,[location]),/Management schedule access required/)
 console.log('Official schedule access, atomic publication, retries, calendar requests, presets, review totals, closeout sales and import control passed.')
}finally{
 await db.close()
}
