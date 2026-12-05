import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db = new PGlite()
const location = '00000000-0000-0000-0000-000000000001'
const scheduled = '00000000-0000-0000-0000-000000000002'
const offShift = '00000000-0000-0000-0000-000000000003'
const day = '2026-12-05'
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema push_private;
    create schema shift_quest_private;
    create table public.profiles(id uuid, full_name text);
    create table public.push_devices(id serial, user_id uuid);
    create table public.push_preferences_config(location_id uuid, user_id uuid);
    create table public.push_queue(device_id int, location_id uuid, category text, event_key text,
      payload jsonb, unique(device_id,event_key));
    create table public.test_roster(location_id uuid, service_day date, user_id uuid);
    create function push_private.eligible(public.push_queue,uuid) returns boolean language sql as $$select false$$;
    create function push_private.member(uuid,uuid) returns boolean language sql as $$select true$$;
    create function shift_quest_private.roster(uuid,date) returns table(user_id uuid)
      language sql stable as $$select r.user_id from public.test_roster r where r.location_id=$1 and r.service_day=$2$$;
    create table shift_quest_private.daily_awards(location_id uuid,service_day date,user_id uuid,
      mission text,design jsonb, primary key(location_id,service_day,user_id,mission));
    create table public.quest_badge_awards(location_id uuid,employee_id uuid,mission_key text,
      badge jsonb,awarded_at timestamptz);
    insert into public.profiles values ('${scheduled}','Test Teammate');
    insert into public.push_devices(user_id) values ('${scheduled}'),('${offShift}');
    insert into public.push_preferences_config values ('${location}','${scheduled}'),('${location}','${offShift}');
    insert into public.test_roster values ('${location}','${day}','${scheduled}');
  `)
  const migration = readFileSync('supabase/migrations/20261205040000_badge_icons_and_crew_notifications.sql','utf8')
  await db.exec(migration)
  await db.exec(migration)

  const badge = {icon:'jazz',color:'gold',shape:'medallion',title:'Great service'}
  const result = await db.query('select public.quest_badge_design_valid($1::jsonb) as valid',[JSON.stringify(badge)])
  assert.equal(result.rows[0].valid,true)

  const award = 'insert into shift_quest_private.daily_awards values ($1,$2,$3,$4,$5) on conflict do nothing'
  await db.query(award,[location,day,scheduled,'tasks',badge])
  await db.query(award,[location,day,scheduled,'tasks',badge])
  await db.query('insert into public.quest_badge_awards values ($1,$2,$3,$4,$5)',[
    location,scheduled,'custom:service',badge,'2026-12-06T02:00:00Z'
  ])
  const queued = await db.query('select device_id,payload from public.push_queue order by event_key')
  assert.equal(queued.rows.length,2)
  for (const row of queued.rows) {
    assert.equal(row.device_id,1)
    assert.equal(row.payload.url,'/schedule?date='+day)
    assert.match(row.payload.body,/Test Teammate.*Great service/)
  }
  const eligible = () => db.query('select push_private.eligible(q,$1::uuid) as allowed from public.push_queue q',[scheduled])
  assert.ok((await eligible()).rows.every(row=>row.allowed))
  await db.query('delete from public.test_roster')
  assert.ok((await eligible()).rows.every(row=>!row.allowed))
} finally {
  await db.close()
}
