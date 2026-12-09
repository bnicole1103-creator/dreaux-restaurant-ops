import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const db=new PGlite()
const location='11111111-1111-1111-1111-111111111111'
const table='22222222-2222-2222-2222-222222222222'
const values={scope:'table',table_ids:[table],starts_at:'2040-12-08T23:00:00Z',ends_at:'2040-12-09T02:00:00Z',reason:'Private event'}
try{
 await db.exec(`
  create schema auth;
  create schema capacity_private;
  create function auth.uid() returns uuid language sql as $$ select '${location}'::uuid $$;
  create function public.closeout_is_member(uuid) returns boolean language sql as $$ select $1='${location}'::uuid $$;
  create function public.mod_is_manager(uuid) returns boolean language sql as $$ select current_setting('test.manager',true)='yes' $$;
  create function public.app_access_allowed(uuid,text,text) returns boolean language sql as $$ select true $$;
  create table public.reservations(id uuid primary key default gen_random_uuid(), location_id uuid, guest_name text, party_size int,
   reservation_date date, reservation_time time, table_id uuid, table_ids uuid[] default '{}', status text, edit_version int default 1);
  create table public.table_sessions(id uuid,shift_id uuid,closed_at timestamptz,table_id uuid);
  create table public.table_session_tables(table_session_id uuid,table_id uuid);
  create table public.shifts(id uuid, location_id uuid);
  create table public.floor_tables(id uuid,location_id uuid,room_id uuid);
  create table public.rooms(id uuid,location_id uuid);
  create table public.floor_section_plans(id uuid,location_id uuid,table_ids uuid[],cancelled_at timestamptz);
  create table capacity_private.days(id uuid);
  create table capacity_private.blocks(id uuid primary key,location_id uuid,scope text,room_id uuid,section_id uuid,
   table_ids uuid[],starts_at timestamptz,ends_at timestamptz,reason text,created_by uuid,updated_by uuid,
   updated_at timestamptz,removed_at timestamptz,version int default 1);
  create table capacity_private.lengths(reservation_id uuid,minutes int);
  create table capacity_private.audit(location_id uuid,day date,actor uuid,action text,details jsonb);
  create function capacity_private.block_config(uuid,date) returns jsonb language sql as $$select '{"duration":90,"buffer":15}'::jsonb$$;
  create function capacity_private.block_rows(uuid,timestamptz,timestamptz) returns jsonb language sql as $$
   select coalesce(jsonb_agg(jsonb_build_object('scope',scope,'reason',reason,'tableIds',table_ids)),'[]'::jsonb)
   from capacity_private.blocks where location_id=$1 and removed_at is null and starts_at<$3 and ends_at>$2
  $$;
  set test.manager='yes';
  insert into public.floor_tables values('${table}','${location}',null);
 `)
 await db.exec(readFileSync('supabase/migrations/20261209233000_confirm_reservation_block_overlaps.sql','utf8'))
 await db.exec(`create trigger reservation_block_guard before insert or update of reservation_date,reservation_time,table_ids,table_id,status
  on public.reservations for each row execute function capacity_private.guard_blocked_use()`)
 const book=name=>db.query(`
  insert into public.reservations(location_id,guest_name,reservation_date,reservation_time,party_size,table_id,status)
   values($1,$2,'2040-12-08','18:00',2,$3,'booked')
 `,[location,name,table])
 const save=(args=values)=>db.query('select public.reservation_block_save($1,null,0,$2::jsonb)',[location,JSON.stringify(args)])
 const review=async(args=values)=>{
  let conflict
  await assert.rejects(save(args),error=>{
   assert.equal(error.code,'PBR01')
   conflict=JSON.parse(error.detail)
   return true
  })
  return conflict
 }
 await book('Existing booking')
 const first=await review()
 assert.equal(first.count,1)
 assert.equal(first.bookings[0].name,'Existing booking')
 assert.equal((await db.query('select * from capacity_private.blocks')).rows.length,0)
 await book('Second booking')
 const second=await review({...values,confirmed_overlap:first.token})
 assert.equal(second.count,2)
 await save({...values,confirmed_overlap:second.token})
 assert.deepEqual((await db.query('select status from public.reservations')).rows.map(row=>row.status),['booked','booked'])
 assert.equal((await db.query('select details from capacity_private.audit')).rows[0].details.confirmed_booking_ids.length,2)
 await assert.rejects(book('New booking'),/blocked/)
 await db.exec("update public.reservations set status='confirmed' where guest_name='Existing booking'")
 await assert.rejects(db.exec("update public.reservations set reservation_time='18:30' where guest_name='Existing booking'"),/blocked/)
 await db.exec("set test.manager='no'")
 await assert.rejects(save(),/Management reservation access required/)
 console.log('Reservation block review, changed bookings, preserved reservations and blocked new bookings passed.')
}finally{
 await db.close()
}
