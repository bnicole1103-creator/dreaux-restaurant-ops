import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db = new PGlite()
const location = '11111111-1111-1111-1111-111111111111'
const actor = '22222222-2222-2222-2222-222222222222'
const assigned = '33333333-3333-3333-3333-333333333333'
const open = '44444444-4444-4444-4444-444444444444'
const pending = '55555555-5555-5555-5555-555555555555'
try {
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated;
 CREATE SCHEMA auth; CREATE SCHEMA capacity_private; CREATE SCHEMA reservation_flow_private;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${actor}'::uuid $$;
 CREATE FUNCTION public.closeout_is_member(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT $1='${location}'::uuid $$;
 CREATE FUNCTION public.app_access_allowed(uuid,text,text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 CREATE FUNCTION public.crew_room_access(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 CREATE TABLE public.crew_moods(location_id uuid, room_date date, user_id uuid, mood text NOT NULL,
 thought text, updated_at timestamptz, PRIMARY KEY(location_id,room_date,user_id));
 CREATE TABLE public.reservations(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,location_id uuid,
 external_reservation_id text, table_id uuid, table_ids uuid[] DEFAULT '{}', party integer);
 CREATE TABLE public.table_sessions(id uuid);
 CREATE TABLE public.table_session_tables(table_id uuid);
 CREATE TABLE public.floor_tables(id uuid, location_id uuid, table_name text);
 CREATE TABLE public.rooms(id uuid, location_id uuid, name text);
 CREATE TABLE public.floor_section_plans(id uuid,location_id uuid,name text);
 CREATE TABLE capacity_private.days(id uuid);
 CREATE TABLE capacity_private.blocks(id uuid DEFAULT gen_random_uuid(),location_id uuid,scope text,
 reason text,starts_at timestamptz,ends_at timestamptz,removed_at timestamptz,room_id uuid,section_id uuid,table_ids uuid[]);
 CREATE TABLE capacity_private.audit(location_id uuid,day date,actor uuid,action text,details jsonb);
 CREATE TABLE capacity_private.lengths(reservation_id uuid PRIMARY KEY,minutes integer);
 CREATE TABLE reservation_flow_private.requests(location_id uuid,request_id uuid,input jsonb,result jsonb,
  PRIMARY KEY(location_id,request_id));
 CREATE FUNCTION capacity_private.block_config(uuid,date) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('closed',extract(dow FROM $2)=0)
 $$;
 CREATE FUNCTION capacity_private.block_rows(uuid,timestamptz,timestamptz) RETURNS jsonb LANGUAGE sql AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(b)||jsonb_build_object('tableIds',b.table_ids)),'[]')
  FROM capacity_private.blocks b WHERE b.location_id=$1 AND b.starts_at<$3 AND $2<b.ends_at AND b.removed_at IS NULL
 $$;
 CREATE FUNCTION public.reservation_submit(uuid,jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.reservations(location_id,external_reservation_id,party) VALUES($1,$2->0->>'external_reservation_id',($2->0->>'party_size')::integer)
 $$;
 CREATE FUNCTION public.reservation_capacity_apply(uuid,date,text,jsonb,jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
 BEGIN RAISE EXCEPTION 'Full plan cannot assign the unresolved party'; END $$;
 CREATE FUNCTION public.reservation_capacity_load(uuid,date) RETURNS jsonb LANGUAGE sql AS $$
  WITH service AS (SELECT extract(epoch FROM (('2040-12-08'::date+time '18:00') AT TIME ZONE 'America/Chicago'))/60 AS start)
  SELECT jsonb_build_object('configured',true,'fingerprint','fixture','now',start-120,'close',start+240,
   'config',jsonb_build_object('buffer',15,'closed',false,'blockedTables','[]'::jsonb,'joinGroups','[]'::jsonb),
   'slots',jsonb_build_array(jsonb_build_object('value',start)),
   'tables',jsonb_build_array(jsonb_build_object('id','${assigned}','seats',4),jsonb_build_object('id','${open}','seats',4)),
   'bookings',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'start',start,'end',start+90,
      'tableIds',r.table_ids,'party',r.party,'room','')), '[]') FROM public.reservations r WHERE r.location_id=$1))
  FROM service
 $$;
 INSERT INTO public.reservations(id,location_id,table_id,table_ids,party)
 VALUES ('77777777-7777-7777-7777-777777777777','${location}','${assigned}',ARRAY['${assigned}'::uuid],2),
 ('${pending}','${location}',NULL,'{}',25);
 `)
 const migration = readFileSync('supabase/migrations/20261208120000_calendar_blocks_and_reservation_arrival.sql','utf8')
 await db.exec(migration)
 await db.exec(migration)
 const book = (table, party=4, request=crypto.randomUUID(), fingerprint='fixture')=>db.query(
  `SELECT public.reservation_save_verified($1,$2,$3::jsonb,$4,$5::jsonb,90) AS result`,
  [location,request,JSON.stringify({guest_name:'New party',phone:'555',reservation_date:'2040-12-08',reservation_time:'18:00',party_size:party}),
   fingerprint,JSON.stringify({candidate:[table],_arrival_only:true})])
 await assert.rejects(book(assigned),/overlapping party/)
 await assert.rejects(book(open,5),/exceeds table capacity/)
 await assert.rejects(book(open,4,undefined,'outdated'),/Availability changed/)
 await db.query(`INSERT INTO capacity_private.blocks(location_id,scope,reason,starts_at,ends_at)
 VALUES ($1,'day','Private event','2040-12-08 23:30Z','2040-12-09 02:00Z')`,[location])
 await assert.rejects(book(open),/time is blocked/)
 const range = await db.query(`SELECT public.reservation_calendar_blocks($1,'2040-12-08','2040-12-09') AS data`,[location])
 assert.equal(range.rows[0].data.blocks[0].reason,'Private event')
 assert.equal(range.rows[0].data.blocks[0].label,'Reservations')
 await assert.rejects(db.query(`SELECT public.reservation_calendar_blocks($1,'2040-12-08','2040-12-09')`,[actor]),/Reservation access required/)
 await db.exec('UPDATE capacity_private.blocks SET removed_at=now()')
 const request = crypto.randomUUID()
 const {rows:[{result}]} = await book(open,4,request)
 assert.equal(result.day_plan_review_pending,true)
 assert.equal((await book(open,4,request)).rows[0].result.reservation_id,result.reservation_id)
 const {rows:[row]} = await db.query('SELECT table_ids FROM public.reservations WHERE id=$1',[result.reservation_id])
 assert.deepEqual(row.table_ids,[open])
 const {rows:[untouched]} = await db.query('SELECT table_ids FROM public.reservations WHERE id=$1',[pending])
 assert.deepEqual(untouched.table_ids,[])
 assert.equal((await db.query('SELECT count(*)::int AS n FROM reservations')).rows[0].n,3)
 await db.query(`SELECT public.crew_mood_save($1,(now() AT TIME ZONE 'America/Chicago')::date,NULL,'Thought only')`,[location])
 assert.deepEqual((await db.query('SELECT mood,thought FROM crew_moods')).rows,[{mood:null,thought:'Thought only'}])
 await db.query(`SELECT public.crew_mood_save($1,(now() AT TIME ZONE 'America/Chicago')::date,'ready',NULL)`,[location])
 assert.deepEqual((await db.query('SELECT mood,thought FROM crew_moods')).rows,[{mood:'ready',thought:''}])
 await db.exec(readFileSync('supabase/migrations/20261209185000_expand_crew_wall_moods.sql','utf8'))
 await db.exec(readFileSync('supabase/migrations/20261209190000_shift_complete_mood.sql','utf8'))
 const picker=readFileSync('src/lib/crewMoods.ts','utf8')
 const moodCodes=[...picker.matchAll(/^  \['([^']+)'/gm)].map(match=>match[1])
 assert.equal(new Set(moodCodes).size,moodCodes.length)
 assert.ok(moodCodes.length>11)
 const saveMood=(mood,thought=null)=>db.query(
  "SELECT public.crew_mood_save($1,(now() AT TIME ZONE 'America/Chicago')::date,$2,$3)",
  [location,mood,thought],
 )
 for(const mood of moodCodes){
  await saveMood(mood)
  assert.deepEqual((await db.query('SELECT mood,thought FROM crew_moods')).rows,[{mood,thought:''}])
 }
 await assert.rejects(saveMood('unknown-mood'),/Choose a valid mood/)
 await saveMood(null,'Just a thought')
 assert.deepEqual((await db.query('SELECT mood,thought FROM crew_moods')).rows,[{mood:null,thought:'Just a thought'}])
 console.log('Arrival-only save, blocked windows, stale plans, retries, access and optional crew moods passed.')
} finally {
 await db.close()
}
