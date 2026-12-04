import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db=new PGlite()
const loc='11111111-1111-1111-1111-111111111111'
const manager='22222222-2222-2222-2222-222222222222'
const done='33333333-3333-3333-3333-333333333333'
const pending='44444444-4444-4444-4444-444444444444'
try{
 await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema shift_quest_private;
 create table public.locations(id uuid primary key);
 create table public.profiles(id uuid primary key,full_name text);
 insert into public.locations values ('${loc}');
 insert into public.profiles values ('${manager}','Manager'),('${done}','Done Staff'),('${pending}','Pending Staff');
 create table public.quest_mission_badges(location_id uuid,mission_key text,badge jsonb);
 create function auth.uid() returns uuid language sql as $$select '${manager}'::uuid$$;
 create function public.closeout_is_member(uuid) returns boolean language sql as $$select $1='${loc}'::uuid$$;
 create function public.mod_is_manager(uuid) returns boolean language sql as $$select current_setting('test.manager',true)='yes'$$;
 create function public.app_access_allowed(uuid,text,text) returns boolean language sql as $$select true$$;
 create function public.quest_badge_design_valid(jsonb) returns boolean language sql as $$select true$$;
 create function public.crew_badge_wall(uuid,date) returns jsonb language sql as $$select '[]'::jsonb$$;
 `)
 const migration=readFileSync('supabase/migrations/20261204220000_mission_staff_detail.sql','utf8')
 const start=migration.indexOf('create or replace function shift_quest_private.progress')
 const end=migration.indexOf('create or replace function public.crew_quest_progress')
 const fixture=`create or replace function shift_quest_private.progress(uuid,date)
 returns jsonb language sql stable as $$select '{
 "scheduled":2,"missions":{"quiz":{"assigned":2,"done":1}},"people":[
 {"mission":"quiz","user_id":"${done}","name":"Done Staff","done":true},
 {"mission":"quiz","user_id":"${pending}","name":"Pending Staff","done":false}
 ]}'::jsonb$$;\n`
 await db.exec(migration.slice(0,start)+fixture+migration.slice(end))
 const day=(await db.query("select (now() at time zone 'America/Chicago')::date::text as day")).rows[0].day
 const summary=await db.query('select public.crew_quest_progress($1,$2) p',[loc,day])
 assert.deepEqual(summary.rows[0].p,{scheduled:2,missions:{quiz:{assigned:2,done:1}}})
 const query='select public.crew_mission_detail($1,$2,$3,$4) p'
 await assert.rejects(db.query(query,[loc,day,'quiz',null]),/Management access/)
 await db.exec("select set_config('test.manager','yes',false)")
 await assert.rejects(db.query(query,[manager,day,'quiz',done]),/Management access/)
 await assert.rejects(db.query(query,[loc,day,'quiz',pending]),/must complete/)
 await db.query(query,[loc,day,'quiz',done])
 const repeated=await db.query(query,[loc,day,'quiz',done])
 assert.deepEqual(repeated.rows[0].p.staff.map(row=>[row.done,row.awarded]),[[true,true],[false,false]])
 const wall=await db.query('select public.crew_badge_wall($1,$2) p',[loc,day])
 assert.equal(wall.rows[0].p.length,1)
 assert.equal(wall.rows[0].p[0].mission,'quiz')
}finally{await db.close()}
console.log('Manager-only mission detail, verified completion, idempotent awards and Badge Wall passed.')
