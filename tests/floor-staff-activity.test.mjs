import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db=new PGlite()
const loc='10000000-0000-0000-0000-000000000001'
const actor='20000000-0000-0000-0000-000000000001'
const day="((now() at time zone 'America/Chicago') - interval '4 hours')::date"
const migration=name=>readFileSync('supabase/migrations/'+name,'utf8')

try {
  await db.exec(`
    create role anon; create role authenticated; create schema auth; create schema staff_walkin_private;
    create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
    create table locations(id uuid primary key,organization_id uuid);
    create table location_memberships(location_id uuid,user_id uuid,status text,role text);
    create table profiles(id uuid primary key,full_name text);
    create table shifts(id uuid primary key default gen_random_uuid(),organization_id uuid,location_id uuid,
      shift_date date,shift_name text,status text,opened_by uuid,opened_at timestamptz,created_at timestamptz default now());
    create table floor_section_plans(location_id uuid,name text,version integer,updated_at timestamptz,cancelled_at timestamptz);
    create table reservations(location_id uuid,reservation_date date,reservation_time time,guest_name text,phone text,party_size integer);
    create table floor_seating_history_v1(location_id uuid,source text,table_names text,party_size integer);
    create table walkin_entries(location_id uuid,status text,party_size integer);
    create table walkin_settings(location_id uuid,public_key uuid,enabled boolean);
    create function public.closeout_is_member(loc uuid) returns boolean language sql stable as $$
      select exists(select 1 from public.location_memberships where location_id=loc and user_id=auth.uid() and status='active')
    $$;
    create function public.walkin_can_manage(uuid) returns boolean language sql as $$select false$$;
    create function public.floor_seat_and_rotate_v1(uuid) returns jsonb language sql as $$select '{}'::jsonb$$;
    create function staff_walkin_private.floor_seat_and_rotate_v1(uuid) returns jsonb language plpgsql as $$
    begin
      insert into floor_seating_history_v1 values($1,'reservation','T1',4);
      return jsonb_build_object('seated',true);
    end;$$;
    create function public.floor_seat_replanned(p_payload jsonb,p_day date,p_fingerprint text,p_assignments jsonb)
    returns jsonb language plpgsql as $$
    declare loc uuid:=(p_payload->>'p_location_id')::uuid;
    begin
      if public.walkin_can_manage(loc) is not true then raise exception 'Seating access required.';end if;
      return public.floor_seat_and_rotate_v1(loc);
    end;$$;
    insert into locations values('${loc}','${loc}');
    insert into profiles values('${actor}','Shift teammate');
    insert into location_memberships values('${loc}','${actor}','active','host');
    insert into walkin_settings values('${loc}','${loc}',true);
  `)
  await db.exec(migration('20261206040000_floor_open_shift.sql'))
  const update=migration('20261209181500_floor_staff_activity.sql')
  await db.exec(update)
  await db.exec(update)

  for(const role of ['host','server','bartender','employee']){
    await db.query('update location_memberships set role=$1',[role])
    await db.query('select public.floor_open_shift($1,null,$2)',[loc,'Dinner'])
    const result=await db.query('select public.floor_guest_form_links($1) as links',[loc])
    assert.equal(result.rows[0].links.walkin,loc)
  }
  assert.equal((await db.query('select public.floor_seat_replanned($1,current_date,null,null) as result',[
    JSON.stringify({p_location_id:loc}),
  ])).rows[0].result.seated,true)
  await db.exec(`
    insert into floor_section_plans values('${loc}','Main Bar',1,now(),null);
    insert into reservations values('${loc}',current_date,'18:00','Guest name','private phone',2);
    update reservations set reservation_time='19:00';
    insert into walkin_entries values('${loc}','waiting',3);
  `)
  const log=async(location=loc)=>(await db.query(
    `select public.floor_activity_log($1,${day},true) as rows`,[location],
  )).rows[0].rows
  const rows=await log()
  assert.equal(rows.filter(event=>event.action==='Opened shift').length,1)
  assert.deepEqual(new Set(rows.map(event=>event.action)),new Set([
    'Opened shift','Assigned section','Added reservation','Edited reservation','Seated reservation','Added walk-in',
  ]))
  assert.doesNotMatch(JSON.stringify(rows),/private phone|Guest name/)
  await assert.rejects(log(actor),/Floor service access required/)
  await db.exec("update location_memberships set status='inactive'")
  await assert.rejects(log(),/Floor service access required/)
  await assert.rejects(db.query('select public.floor_open_shift($1,null,$2)',[loc,'Lunch']),/access is required/)
  console.log('Floor service roles, shift replay, guest links, and activity log permissions passed.')
} finally {
  await db.close()
}
