import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const [location, other, host, server, pending, shift, otherShift, first, linked, closed, elsewhere, invalidLink] =
  Array.from({ length: 12 }, (_, index) => id(index + 1))
const day = '2026-11-28'

try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql
      AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
    CREATE FUNCTION public.app_access_allowed(uuid,text,text) RETURNS boolean LANGUAGE sql
      AS $$ SELECT current_setting('test.floor_access', true)='yes' $$;
    CREATE TABLE public.location_memberships(location_id uuid,user_id uuid,status text,role text);
    CREATE TABLE public.shifts(id uuid,location_id uuid,shift_date date,status text);
    CREATE TABLE public.floor_tables(id uuid,location_id uuid);
    CREATE TABLE public.table_sessions(id uuid,location_id uuid,shift_id uuid,table_id uuid,
      server_id uuid,guest_name text,party_size integer,status text,seated_at timestamptz,
      closed_at timestamptz,guest_phone text);
    CREATE TABLE public.table_session_tables(table_session_id uuid,table_id uuid);
    INSERT INTO public.location_memberships VALUES
      ('${location}','${host}','active','host'),('${location}','${server}','active','server'),
      ('${location}','${pending}','pending','host');
    INSERT INTO public.shifts VALUES ('${shift}','${location}','${day}','open'),('${otherShift}','${other}','${day}','open');
    INSERT INTO public.floor_tables VALUES ('${first}','${location}'),('${linked}','${location}'),('${invalidLink}','${other}');
    INSERT INTO public.table_sessions VALUES
      ('${first}','${location}','${shift}','${first}','${server}','Test party',5,'seated',now(),NULL,'555-0101'),
      ('${closed}','${location}','${shift}','${first}','${server}','Closed party',2,'ready',now(),now(),NULL),
      ('${elsewhere}','${other}','${otherShift}','${invalidLink}','${server}','Other location',2,'seated',now(),NULL,NULL);
    INSERT INTO public.table_session_tables VALUES
      ('${first}','${first}'),('${first}','${linked}'),('${first}','${invalidLink}');
  `)
  await db.exec(readFileSync('supabase/migrations/20261128_host_live_seating.sql', 'utf8'))
  await db.exec('SET ROLE authenticated')
  const load = async (loc = location, date = day) =>
    (await db.query('SELECT public.floor_host_live_seating($1,$2) AS parties', [loc, date])).rows[0].parties
  await db.query("SELECT set_config('test.floor_access','yes',false),set_config('test.uid',$1,false)", [host])
  const parties = await load()
  assert.equal(parties.length, 1)
  assert.equal(parties[0].partySize, 5)
  assert.deepEqual(parties[0].tableIds.sort(), [first, linked])
  assert.ok(!('guest_phone' in parties[0]))
  assert.equal(await load(other), null)
  assert.deepEqual(await load(location, '2026-11-29'), [])
  for (const user of [server, pending]) {
    await db.query("SELECT set_config('test.uid',$1,false)", [user])
    assert.equal(await load(), null)
  }
  await db.query("SELECT set_config('test.floor_access','no',false),set_config('test.uid',$1,false)", [host])
  assert.equal(await load(), null)
  await db.exec('RESET ROLE; SET ROLE anon')
  await assert.rejects(() => load(), /permission denied/)
  console.log('Host seating access returns open parties and joined tables with location and role checks.')
} finally {
  await db.close()
}
