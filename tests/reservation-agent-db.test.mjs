import {PGlite} from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const db=new PGlite()
const loc='10000000-0000-0000-0000-000000000001',manager='20000000-0000-0000-0000-000000000001',staff='20000000-0000-0000-0000-000000000002',outsider='20000000-0000-0000-0000-000000000003',inquiry='30000000-0000-0000-0000-000000000001',rid='40000000-0000-0000-0000-000000000001',request='50000000-0000-0000-0000-000000000001'
await db.exec(`create role anon; create role authenticated; create schema auth; create schema inquiry_booking_private;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
create function public.closeout_is_member(uuid) returns boolean language sql as $$ select $1='${loc}' and auth.uid() in ('${manager}','${staff}') $$;
create function public.app_access_allowed(uuid,text,text) returns boolean language sql as $$ select public.closeout_is_member($1) $$;
create function public.reservation_confirmation_access(uuid) returns void language plpgsql as $$ begin if $1<>'${loc}' or auth.uid() is distinct from '${manager}'::uuid then raise exception 'Manager access required'; end if;end;$$;
create table public.reservations(id uuid primary key,location_id uuid,reservation_date date,phone text,email text);
create table public.inquiry_archives(location_id uuid,source text,inquiry_id text);
create table public.reservation_inquiries(id uuid,location_id uuid,inquiry_type text,status text,party_size integer,preferred_date date,preferred_time time,guest_name text,phone text,email text);
create table inquiry_booking_private.links(location_id uuid,source text,inquiry_id text,reservation_id uuid);
create function public.reservation_capacity_load(uuid,date) returns jsonb language sql as $$ select jsonb_build_object('fingerprint','fingerprint','configured',true,'config',jsonb_build_object('duration',90,'buffer',15,'closed',false),'now',0,'close',extract(epoch from '2099-01-02T02:00Z'::timestamptz)/60,'slots',jsonb_build_array(jsonb_build_object('value',extract(epoch from '2099-01-01T23:00Z'::timestamptz)/60)),'bookings','[]'::jsonb) $$;
create function public.reservation_save_verified(uuid,uuid,jsonb,text,jsonb,integer,text,text) returns jsonb language plpgsql as $$ begin
 if $4<>'fingerprint' then raise exception 'Availability changed'; end if;
 if $5->'candidate' is null or $5->'_arrival_only' is distinct from 'true'::jsonb then raise exception 'Unsafe assignment'; end if;
 insert into public.reservations values('${rid}',$1,($3->>'reservation_date')::date,$3->>'phone',$3->>'email');
 insert into inquiry_booking_private.links values($1,$7,$8,'${rid}');
 return jsonb_build_object('reservation_id','${rid}','capacity_verified',true);
 end; $$;`)
await db.exec(readFileSync('supabase/migrations/20261223233000_reservation_agent.sql','utf8'))
const actor=async id=>{await db.exec('reset role');await db.query("select set_config('test.uid',$1,false)",[id]);await db.exec('set role authenticated')}
const values={guest_name:'Test Guest',phone:'5045550101',email:'guest@example.test',reservation_date:'2099-01-01',reservation_time:'17:00',party_size:2,notes:'Reservation agent · automated capacity review'}
const book=(v=values,fp='fingerprint',source='Guest form',id=inquiry)=>db.query('select public.reservation_agent_book($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,90) result',[loc,source,id,request,JSON.stringify(v),fp,JSON.stringify(['table1'])])
await actor(outsider);await assert.rejects(()=>db.query('select public.reservation_agent_activity($1)',[loc]),/Staff inquiry access/)
await actor(staff);await assert.rejects(()=>book(),/Manager access/)
await actor(manager);await assert.rejects(()=>book({...values,party_size:16}),/traditional future/)
await assert.rejects(()=>book(values,'stale'),/Availability changed/)
assert.equal((await db.query('select public.reservation_agent_activity($1) a',[loc])).rows[0].a.length,0)
await db.exec('reset role');await db.query('insert into public.inquiry_archives values($1,$2,$3)',[loc,'Guest form',inquiry])
await actor(manager);await assert.rejects(()=>book(),/archived/)
await db.exec('reset role');await db.exec('delete from public.inquiry_archives')
await actor(manager);assert.equal((await book()).rows[0].result.reservation_id,rid)
await assert.rejects(()=>book(),/already linked/)
const claim=()=>db.query('select public.reservation_agent_claim_send($1,$2,$3) c',[loc,inquiry,rid])
assert.equal((await claim()).rows[0].c,true);assert.equal((await claim()).rows[0].c,false)
await actor(staff);const activity=(await db.query('select public.reservation_agent_activity($1) a',[loc])).rows[0].a
assert.equal(activity[0].outcome,'Booked · pending confirmation')
await assert.rejects(()=>db.query('select * from reservation_agent_private.activity'),/permission denied/)
await db.exec('reset role');await db.exec('set role anon');await assert.rejects(()=>db.query('select public.reservation_agent_activity($1)',[loc]),/permission denied/)
await db.close()
console.log('Agent transaction, staff permissions, archive, stale availability, duplicate and single-send guards passed.')
