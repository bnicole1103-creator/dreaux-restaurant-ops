import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db=new PGlite()
const location='00000000-0000-0000-0000-000000000001'
const overdue='00000000-0000-0000-0000-000000000002'
const upcoming='00000000-0000-0000-0000-000000000003'
const manager='00000000-0000-0000-0000-000000000004'
const day="((now() at time zone 'America/Chicago')-interval '4 hours')::date"
try{
 await db.exec(`
  create role anon; create role authenticated;
  create schema auth; create schema shift_quest_private; create schema crew_ops_private;
  create schema preshift_points_private; create schema rebuild_private;
  create function auth.uid() returns uuid language sql as $$ select current_setting('test.actor')::uuid $$;
  create table shifts(user_id uuid,start_at timestamptz);
  create function crew_ops_private.day_rows(uuid,date) returns jsonb language sql stable as $$
   select jsonb_agg(jsonb_build_object('user_id',user_id,'start',start_at)) from public.shifts $$;
  create function preshift_points_private.viewed_ms(uuid,uuid,timestamptz) returns integer language sql as $$select 0$$;
  create function shift_quest_private.quiz_author(uuid,uuid) returns uuid language sql as $$select $2$$;
  create table preshift_posts(id uuid,location_id uuid,shift_date date,author_id uuid,created_at timestamptz,deleted_at timestamptz);
  create table daily_quizzes(id uuid,location_id uuid,quiz_date date,updated_by uuid,published boolean,updated_at timestamptz);
  create table daily_quiz_attempts(quiz_id uuid,user_id uuid,submitted_at timestamptz);
  create table rebuild_private.quiz_versions(quiz_id uuid,recorded_at timestamptz);
  create table staff_task_runs(id uuid,location_id uuid,business_date date, title text,phase text,items jsonb,created_at timestamptz,
   cancelled_at timestamptz,due_at timestamptz,operations_auto boolean,available_at timestamptz);
  create table staff_task_assignees(run_id uuid,user_id uuid,active boolean);
  create table staff_task_checks(run_id uuid,user_id uuid,item_index int,completed_at timestamptz);
  create table shift_quest_private.notification_styles(location_id uuid,missed text);
  create table shift_quest_private.deadline_notices(id uuid default gen_random_uuid(),location_id uuid,service_day date,mission text,
    user_id uuid,sent_by uuid,unique(location_id,service_day,mission,user_id));
  create function crew_mission_detail(uuid,date,text,uuid default null) returns jsonb language plpgsql as $$
   begin
    if auth.uid()<>'${manager}' then raise exception 'Management access required';end if;
    return (select jsonb_build_object('staff',jsonb_agg(jsonb_build_object('user_id',user_id,'done',false))) from public.shifts);
   end $$;
  insert into shifts values ('${overdue}',now()-interval '2 hours'),('${upcoming}',now()-interval '30 minutes');
  insert into preshift_posts values ('${location}','${location}',${day},'${manager}',now()-interval '3 hours',null);
  insert into daily_quizzes values ('${location}','${location}',${day},'${manager}',true,now()-interval '3 hours');
  insert into staff_task_runs values
   ('${location}','${location}',${day},'Opening bar','Opening','["Wipe bar"]',now()-interval '3 hours',null,null,false,null),
   ('${manager}','${location}',${day},'Closing bar','Closing','["Sweep"]',now()-interval '3 hours',null,null,false,null),
   ('${upcoming}','${location}',${day},'Opening with custom time','Opening','["Setup"]',now()-interval '3 hours',null,now()+interval '1 hour',false,null);
  insert into staff_task_assignees select id,user_id,true from staff_task_runs cross join shifts;
  insert into daily_quiz_attempts values ('${location}','${overdue}',now()-interval '30 minutes');
 `)
 const migration=readFileSync('supabase/migrations/20261208230000_scheduled_mission_deadlines.sql','utf8')
 await db.exec(migration)
 await db.exec(migration)
 const actor=user=>db.query("select set_config('test.actor',$1,false)",[user])
 const get=async mission=>(await db.query(`select crew_mission_detail_with_deadlines($1,${day},$2) as result`,[location,mission])).rows[0].result.staff
 const send=async ids=>(await db.query(`select send_mission_deadline_notices($1,${day},'tasks',$2::uuid[]) as result`,[location,ids])).rows[0].result
 await actor(manager)
 for(const mission of ['preshift','quiz','tasks']){
  const staff=await get(mission)
  assert.equal(staff.find(x=>x.user_id===overdue).missed_deadline,true)
  assert.equal(staff.find(x=>x.user_id===upcoming).missed_deadline,false)
 }
 assert.deepEqual((await get('tasks')).find(x=>x.user_id===overdue).missed_lists,['Opening bar'])
 assert.deepEqual(await send([overdue,upcoming]),{sent:[overdue],already_sent:[],ineligible:[upcoming]})
 assert.deepEqual(await send([overdue,overdue]),{sent:[],already_sent:[overdue],ineligible:[]})
 assert.equal((await get('tasks')).find(x=>x.user_id===overdue).notice_sent,true)
 await db.query("insert into staff_task_checks values ($1,$2,0,now()-interval '31 minutes')",[location,overdue])
 assert.equal((await get('tasks')).find(x=>x.user_id===overdue).missed_deadline,false)
 await actor(upcoming)
 await assert.rejects(send([overdue]),/Management access/)
 console.log('Scheduled deadlines, explicit task due times, late quiz submissions, eligibility and notice deduplication passed.')
}finally{await db.close()}
