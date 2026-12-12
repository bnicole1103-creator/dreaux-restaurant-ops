import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db = new PGlite()
const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const [location, other, guest, expiredGuest, movedGuest, removedGuest] = [1,2,3,4,5,7].map(id)
const prepare = (loc, entry, version=1) => db.query(
 'SELECT public.walkin_table_offer_prepare($1,$2,$3) AS value',[loc,entry,version])
const start = token => db.query('SELECT public.walkin_table_offer_start($1,$2) AS value',[location,token])
const respond = (token, response=null) => db.query('SELECT public.walkin_guest_table_offer($1,$2) AS value',[token,response])
const states = loc => db.query(
 "SELECT public.walkin_table_offer_states($1,((now() AT TIME ZONE 'America/Chicago')-interval '4 hours')::date) AS value",[loc])
const status = (loc, entry, version, next) => db.query(
 'SELECT public.walkin_status($1,$2,$3,$4)',[loc,entry,version,next])
const value = result => result.rows[0].value

try {
 await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
    SELECT nullif(current_setting('test.user_id',true),'')::uuid
  $$;
  CREATE FUNCTION public.walkin_can_manage(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
  CREATE FUNCTION public.closeout_is_member(uuid) RETURNS boolean LANGUAGE sql AS $$
    SELECT $1='${location}' AND current_setting('test.member',true)='yes'
  $$;
  CREATE TABLE public.walkin_entries(
   id uuid PRIMARY KEY, location_id uuid, version integer, phone text, business_date date,
   status text, changed_at timestamptz, changed_by uuid
  );
  INSERT INTO public.walkin_entries
    SELECT id,'${location}',1,'504-555-0101',((now() AT TIME ZONE 'America/Chicago')-interval '4 hours')::date,
      'waiting',NULL,NULL FROM unnest(ARRAY['${guest}','${expiredGuest}','${movedGuest}','${removedGuest}']::uuid[]) AS id;
 `)
 await db.exec(readFileSync('supabase/migrations/20261129_walkin_table_ready.sql','utf8'))
 await db.exec(readFileSync('supabase/migrations/20261212190000_staff_walkin_table_messages.sql','utf8'))
 await db.exec(readFileSync('supabase/migrations/20261212191000_staff_walkin_waitlist_removal.sql','utf8'))
 await db.exec('SET ROLE authenticated')
 await assert.rejects(()=>prepare(location,guest),/membership required/)
 await db.query("SELECT set_config('test.user_id',$1,false)",[id(6)])
 await assert.rejects(()=>states(location),/membership required/)
 await db.exec("SELECT set_config('test.member','yes',false)")
 await assert.rejects(()=>prepare(other,guest),/membership required/)
 await assert.rejects(()=>states(other),/membership required/)
 await assert.rejects(()=>prepare(location,guest,9),/no longer on the current waitlist/)
 const token = value(await prepare(location,guest))
 const expired = value(await prepare(location,expiredGuest))
 const moved = value(await prepare(location,movedGuest))
 await assert.rejects(()=>status(other,removedGuest,1,'left'),/membership required/)
 await assert.rejects(()=>status(location,removedGuest,1,'seated'),/management access required/)
 await assert.rejects(()=>status(location,removedGuest,2,'left'),/Refresh the list/)
 await status(location,removedGuest,1,'left')
 await assert.rejects(()=>status(location,removedGuest,2,'waiting'),/management access required/)
 await assert.rejects(()=>status(location,removedGuest,2,'left'),/Refresh the list/)
 await db.exec('RESET ROLE; SET ROLE anon')
 await assert.rejects(()=>status(location,removedGuest,2,'left'),/permission denied/)
 await assert.rejects(()=>prepare(location,guest),/permission denied/)
 assert.equal(value(await respond(token,'confirmed')).state,'preparing')
 await db.exec('RESET ROLE; SET ROLE authenticated')
 const deadline = value(await start(token))
 assert.ok(Math.abs(+new Date(deadline)-Date.now()-300000)<2000)
 assert.equal(+new Date(value(await start(token))),+new Date(deadline))
 assert.equal(+new Date(value(await states(location))[guest].expires_at),+new Date(deadline))
 assert.equal(value(await prepare(location,guest)),token)
 await start(expired)
 await start(moved)
 await db.exec('RESET ROLE')
 await db.query("UPDATE walkin_table_offers SET expires_at=now()-interval '1 second' WHERE token=$1",[expired])
 await db.query("UPDATE walkin_entries SET status='seated', version=2 WHERE id=$1",[movedGuest])
 await db.exec('SET ROLE anon')
 assert.equal(value(await respond(token,'confirmed')).state,'confirmed')
 assert.equal(value(await respond(token,'canceled')).state,'canceled')
 assert.equal(value(await respond(token,'canceled')).state,'canceled')
 assert.equal(value(await respond(expired,'confirmed')).state,'expired')
 assert.equal(value(await respond(moved,'canceled')).state,'unavailable')
 await db.exec('RESET ROLE')
 assert.deepEqual((await db.query('SELECT status,version FROM walkin_entries WHERE id=$1',[guest])).rows[0],{status:'left',version:2})
 assert.deepEqual((await db.query('SELECT status,version,changed_by FROM walkin_entries WHERE id=$1',[removedGuest])).rows[0],
  {status:'left',version:2,changed_by:id(6)})
 console.log('Walk-in table offers enforce access, five-minute expiry, guest responses, and waitlist versions.')
} finally {
 await db.close()
}
