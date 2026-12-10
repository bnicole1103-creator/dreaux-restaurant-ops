import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db=new PGlite()
const location='10000000-0000-0000-0000-000000000001'
const manager='20000000-0000-0000-0000-000000000001'
const employee='20000000-0000-0000-0000-000000000002'
const nextMonday="(date_trunc('week',now() at time zone 'America/Chicago')::date+7)"
const migration=readFileSync('supabase/migrations/20261210150000_official_weekly_schedule.sql','utf8')

try{
 await db.exec(`
  create role anon; create role authenticated;
  create schema auth; create schema crew_ops_private; create schema staff_ops_private;
  create function auth.uid() returns uuid language sql stable as $$select current_setting('test.actor')::uuid$$;
  create table public.locations(id uuid primary key);
  create table public.profiles(id uuid,full_name text);
  create table public.location_memberships(location_id uuid,user_id uuid,status text);
  create table public.home_schedule_cache(location_id uuid,schedule_date date,rows jsonb,synced_at timestamptz,last_error text,
   primary key(location_id,schedule_date));
  create table public.crew_schedule_overrides(location_id uuid,business_date date,rows jsonb,primary key(location_id,business_date));
  create function public.closeout_is_member(uuid) returns boolean language sql as $$select $1='${location}'::uuid$$;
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
  create function public.crew_schedule_save(uuid,date,jsonb,jsonb) returns void language plpgsql as $$
  begin
   if $3 is distinct from crew_ops_private.day_rows($1,$2) then raise exception 'The schedule changed';end if;
   perform set_config('crew_ops.local_apply','on',true);
   insert into public.crew_schedule_overrides values($1,$2,$4)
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
 assert.equal((await getWeek())[first].crew[0].id,'official')
 assert.equal((await getWeek())[first].crew[0].user_id,undefined)
 assert.deepEqual((await getWeek())[second].crew,[])
 await db.query(`update public.home_schedule_cache set rows='[]' where schedule_date=${nextMonday}`)
 assert.equal((await getWeek())[first].crew[0].id,'official')
 await publish([{...payload[0],snapshot:[row],rows:[{...row,role:'Bartender'}]}])
 assert.equal((await getWeek())[first].crew[0].role,'Bartender')
 await db.query("select set_config('test.actor',$1,false)",[employee])
 await assert.rejects(publish(),/Management schedule access required/)
 await assert.rejects(db.query(`select official_schedule_week($1,${nextMonday})`,[location]),/Management schedule access required/)
 console.log('Official schedule access, atomic publication, retries, staff visibility, and import protection passed.')
}finally{
 await db.close()
}
