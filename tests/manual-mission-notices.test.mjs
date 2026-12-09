import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db = new PGlite()
const [location, manager, employee, other] = [1,2,3,4].map(id=>'00000000-0000-0000-0000-00000000000'+id)
try {
 await db.exec(`
  create role anon;
  create role authenticated;
  create schema auth;
  create schema shift_quest_private;
  create table locations(id uuid primary key);
  create table profiles(id uuid primary key);
  create table shift_quest_private.notification_styles(location_id uuid primary key references locations,
    celebration text not null, missed text not null);
  create function auth.uid() returns uuid language sql as
    $$select current_setting('test.actor')::uuid$$;
  create function closeout_is_member(uuid) returns boolean language sql as $$select $1='${location}'::uuid$$;
  create function mod_is_manager(uuid) returns boolean language sql as $$select auth.uid()='${manager}'::uuid$$;
  create function app_access_allowed(uuid,text,text) returns boolean language sql as $$select true$$;
  create function badge_notification_style_v2(uuid,text,text,boolean) returns jsonb language plpgsql as $$
  begin
   insert into shift_quest_private.notification_styles values($1,coalesce($2,'confetti'),coalesce($3,'sad'))
   on conflict(location_id) do update set missed=coalesce($3,notification_styles.missed);
   return '{}'::jsonb;
  end;$$;
  create function shift_quest_private.progress(uuid,date) returns jsonb language sql as $$
    select '{"people":[{"mission":"quiz","user_id":"${employee}","done":false},{"mission":"quiz","user_id":"${other}","done":true}]}'::jsonb
  $$;
  insert into locations values ('${location}');
  insert into profiles values ('${manager}'),('${employee}'),('${other}');
 `)
 const migration=readFileSync('supabase/migrations/20261208183000_manual_mission_notices.sql','utf8')
 await db.exec(migration)
 await db.exec(migration)
 await db.exec('set role authenticated')
 const as = actor=>db.query("select set_config('test.actor',$1,false)",[actor])
 const send = (user, day='current_date-1')=>db.query(`select send_mission_deadline_notice($1,${day},'quiz',$2) as sent`,[location,user])
 const read = async()=>(await db.query('select mission_notice_settings($1,true) as data',[location])).rows[0].data
 const settings = (icons,styles=null)=>db.query('select mission_notice_settings($1,false,$2,$3)',[location,icons,styles])
 await as(manager)
 await assert.rejects(send(other),/no longer incomplete/)
 await assert.rejects(send(employee,'current_date+2'),/past shift/)
 assert.equal((await send(employee)).rows[0].sent,true)
 assert.equal((await send(employee)).rows[0].sent,false)
 assert.deepEqual((await read()).pending,[])
 const icon='data:image/png;base64,iVBORw0KGgoAAAA'
 await settings({missed:icon,celebration:icon})
 await settings({celebration:null})
 await assert.rejects(settings({missed:'https://example.com/icon'},{missed:'off'}),/valid Genmoji/)
 await as(employee)
 const {pending,missed,celebration}=await read()
 assert.equal(missed,icon)
 assert.equal(celebration,null)
 assert.equal(pending.length,1)
 await assert.rejects(settings({missed:null}),/Management access/)
 await assert.rejects(send(employee),/Management access/)
 await assert.rejects(db.query('select * from shift_quest_private.deadline_notices'),/permission denied/)
 const dismiss=()=>db.query('select dismiss_mission_deadline_notice($1,$2)',[location,pending[0].id])
 await as(other)
 assert.deepEqual((await read()).pending,[])
 await dismiss()
 await as(employee)
 assert.equal((await read()).pending.length,1)
 await dismiss()
 assert.deepEqual((await read()).pending,[])
 await as(manager)
 await settings(null,{missed:'off'})
 await assert.rejects(send(employee),/turned off/)
 console.log('Manual mission notices, scoped dismissal, duplicate prevention and Genmoji settings passed.')
} finally {
 await db.close()
}
