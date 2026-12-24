import {PGlite} from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const db=new PGlite()
const loc='10000000-0000-0000-0000-000000000001',mgr='20000000-0000-0000-0000-000000000001',org='30000000-0000-0000-0000-000000000001',room='40000000-0000-0000-0000-000000000001',table='50000000-0000-0000-0000-000000000001',guest='60000000-0000-0000-0000-000000000001'
await db.exec(`create role anon;create role authenticated;create role service_role;
create schema auth;create schema capacity_private;create schema reservation_agent_private;create schema inquiry_booking_private;create schema vault;create schema net;
create function auth.role() returns text language sql as $$ select current_setting('test.role',true) $$;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.user',true),'')::uuid $$;
create table public.locations(id uuid primary key,organization_id uuid);
insert into public.locations values('${loc}','${org}');
create table public.location_memberships(location_id uuid,user_id uuid,role text,status text);
create table public.organization_memberships(organization_id uuid,user_id uuid,status text);
create table public.closeout_permissions(location_id uuid,user_id uuid,access_level text);
insert into public.location_memberships values('${loc}','${mgr}','owner','active');
insert into public.organization_memberships values('${org}','${mgr}','active');
create function public.reservation_confirmation_access(uuid) returns void language plpgsql as $$ begin if auth.uid() is distinct from '${mgr}'::uuid then raise exception 'No manager';end if;end;$$;
create table public.operations_inquiry_sync(location_id uuid);
insert into public.operations_inquiry_sync values('${loc}');
create table public.reservation_inquiries(id uuid,location_id uuid,status text,created_at timestamptz,updated_at timestamptz,inquiry_type text,party_size int,preferred_date date,preferred_time time,guest_name text,phone text,email text);
create table public.inquiry_archives(location_id uuid,source text,inquiry_id text);
create table inquiry_booking_private.links(location_id uuid,source text,inquiry_id text,reservation_id uuid,created_by uuid,source_snapshot jsonb,primary key(location_id,source,inquiry_id));
create table reservation_agent_private.activity(location_id uuid,source text,inquiry_id text,outcome text,reason text,reservation_id uuid,actor uuid,updated_at timestamptz default now(),primary key(location_id,source,inquiry_id));
create table public.reservations(id uuid default gen_random_uuid(),organization_id uuid,location_id uuid,reservation_date date,reservation_time time,guest_name text,party_size int,phone text,email text,dining_area text,notes text,status text,imported_source text,external_reservation_id text,guestbook_guest_id uuid,table_id uuid,table_ids uuid[]);
create table public.rooms(id uuid,name text,location_id uuid,is_active bool);insert into public.rooms values('${room}','Dining','${loc}',true);
create table public.floor_tables(id uuid);create table public.table_sessions(id uuid);create table public.table_session_tables(id uuid);
create table capacity_private.days(id uuid);create table capacity_private.blocks(id uuid);create table capacity_private.weekdays(id uuid);create table capacity_private.lengths(reservation_id uuid,minutes int);
create table capacity_private.audit(id bigint generated always as identity,location_id uuid,day date,actor uuid,action text,details jsonb);
create function capacity_private.block_rows(uuid,timestamptz,timestamptz) returns jsonb language sql as $$ select '[]'::jsonb $$;
create function public.reservation_normalize(text) returns text language sql as $$ select lower(trim($1)) $$;
create table vault.decrypted_secrets(name text,decrypted_secret text);
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns bigint language sql as $$ select 1::bigint $$;`)
await db.exec(readFileSync('supabase/migrations/20261224090000_reservation_agent_background.sql','utf8'))
// Replace the copied production snapshot and guestbook internals with deterministic fixtures.
// All new booking, claim, permissions, lease, exception and cursor SQL runs unchanged.
await db.exec(`create or replace function reservation_agent_private.background_capacity(p_location_id uuid,p_day date) returns jsonb language sql as $$ select jsonb_build_object('fingerprint','fresh','configured',true,'organization','${org}','config',jsonb_build_object('duration',90,'buffer',15,'closed',false,'joinGroups','[]'::jsonb,'blockedTables','[]'::jsonb),'now',0,'close',extract(epoch from '2099-01-02T03:00:00Z'::timestamptz)/60,'slots',jsonb_build_array(jsonb_build_object('value',extract(epoch from '2099-01-01T23:00:00Z'::timestamptz)/60)),'tables',jsonb_build_array(jsonb_build_object('id','${table}','room','${room}','seats',2)),'bookings','[]'::jsonb) $$;
create or replace function reservation_agent_private.background_guest_capture(p_location_id uuid,p_organization_id uuid,p_values jsonb) returns uuid language sql as $$ select '${guest}'::uuid $$;`)
async function role(name,user=''){await db.exec('reset role');await db.query("select set_config('test.role',$1,false),set_config('test.user',$2,false)",[name,user]);await db.exec('set role '+name)}
await role('authenticated',mgr)
let settings=(await db.query('select public.reservation_agent_background_settings($1,null) s',[loc])).rows[0].s
assert.equal(settings.enabled,false)
await assert.rejects(()=>db.query('select public.reservation_agent_background_claim()'),/permission denied/)
settings=(await db.query('select public.reservation_agent_background_settings($1,true) s',[loc])).rows[0].s
assert.equal(settings.enabled,true)
await role('service_role')
let c=(await db.query('select public.reservation_agent_background_claim() c')).rows[0].c
assert.equal(c.location,loc);assert.equal((await db.query('select public.reservation_agent_background_claim() c')).rows[0].c,null)
const book=(id='one',fp='fresh',party=2,phone='5045550101')=>db.query('select public.reservation_agent_background_book($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,90,null) r',[loc,c.lease,'Guest form',id,JSON.stringify({guest_name:'Test Guest',phone,email:'guest@example.test',reservation_date:'2099-01-01',reservation_time:'17:00',party_size:party,room_id:room,notes:'Reservation agent · automated capacity review'}),fp,JSON.stringify([table])])
await assert.rejects(()=>book('large','fresh',16),/ineligible/)
await assert.rejects(()=>book('stale','old'),/Availability changed/)
const result=(await book()).rows[0].r
assert.equal(result.capacity_verified,true)
await assert.rejects(()=>book('one'),/Inquiry already handled/)
await assert.rejects(()=>book('two'),/Possible duplicate/)
await role('authenticated',mgr)
await db.query('select public.reservation_agent_background_settings($1,false)',[loc])
await role('service_role')
await assert.rejects(()=>book('three'),/paused or lease expired/)
await db.exec('reset role')
assert.equal((await db.query('select count(*)::int n from public.reservations')).rows[0].n,1)
assert.equal((await db.query('select performed_by from reservation_agent_private.activity')).rows[0].performed_by,'background_agent')
// Exercise the real background SMS migration with synthetic reservation, policy and consent fixtures.
const inquiry='70000000-0000-4000-8000-000000000001'
await db.exec(`create schema reservation_consent_private;
alter table reservation_agent_private.activity add column send_claimed_at timestamptz;
create table reservation_consent_private.links(id uuid default gen_random_uuid() primary key,token_hash text,reservation_id uuid,snapshot text,created_by uuid,expires_at timestamptz,consent_version text,revoked_at timestamptz,sent_at timestamptz,sent_by uuid);
create table reservation_consent_private.link_house_policy(link_id uuid,policy_id uuid);
create table reservation_consent_private.house_policy_current(location_id uuid,policy_id uuid);
insert into reservation_consent_private.house_policy_current values('${loc}',gen_random_uuid());
create table reservation_consent_private.link_sms(id uuid default gen_random_uuid() primary key,link_id uuid unique,reservation_id uuid,location_id uuid,destination text,requested_by uuid,method text,note text,disclosure_version text,disclosure text,body_hash text,created_at timestamptz default now(),status text default 'sending',provider_id text,error_code text);
create table reservation_consent_private.sms_blocks(location_id uuid,destination text);
create table reservation_consent_private.square_live_locations(location_id uuid,enabled bool);
insert into reservation_consent_private.square_live_locations values('${loc}',true);
create table reservation_consent_private.square_live_cards(reservation_id uuid,authorized_date date,authorized_time time,authorized_guests int);
create function public.reservation_policy_contact() returns jsonb language sql as $$select '{"ready":true}'::jsonb$$;
create function public.reservation_consent_snapshot(uuid) returns text language sql as $$select 'fixture'::text$$;
create function reservation_consent_private.sms_phone(text) returns text language sql as $$select '+1'||right(regexp_replace($1,'[^0-9]','','g'),10)$$;
create function public.reservation_link_sms_finish(p_attempt uuid,p_status text,p_provider_id text,p_error_code text) returns void language sql as $$update reservation_consent_private.link_sms set status=p_status,provider_id=p_provider_id,error_code=p_error_code where id=p_attempt$$;
update public.reservations set party_size=5,external_reservation_id='inquiry:Guest form:${inquiry}' where id='${result.reservation_id}';
update reservation_agent_private.activity set inquiry_id='${inquiry}',updated_at=clock_timestamp() where reservation_id='${result.reservation_id}';
update inquiry_booking_private.links set inquiry_id='${inquiry}',source_snapshot=jsonb_set(source_snapshot,'{party_size}','5') where reservation_id='${result.reservation_id}';`)
await db.exec(readFileSync('supabase/migrations/20261224110000_reservation_agent_background_sms.sql','utf8'))
await role('authenticated',mgr)
await assert.rejects(()=>db.query('select public.reservation_agent_background_sms_health()'),/permission denied/)
await db.query('select public.reservation_agent_background_settings($1,true)',[loc])
await role('service_role')
c=(await db.query('select public.reservation_agent_background_claim() c')).rows[0].c
const consent={optedIn:true,version:'2026-11-20-inquiry-text-v1',phone:'5045550101',recordedAt:new Date().toISOString(),disclosure:'I agree to receive texts from JusTini’s New Orleans about this reservation request, including a confirmation link if a reservation is available. Message and data rates may apply. Reply STOP to opt out or HELP for help. This is optional.'}
const prepare=(choice=consent,phone='5045550101')=>db.query('select public.reservation_agent_background_sms_prepare($1,$2,$3,$4,$5::jsonb,$6) p',[loc,c.lease,inquiry,result.reservation_id,JSON.stringify(choice),phone])
await assert.rejects(()=>prepare(),/not verified/)
await db.query('select public.reservation_agent_background_sms_health($1::jsonb)',[JSON.stringify({credentials:true,account:true,auth:true,service:true,provider:true,sender:true,legacyEnabled:true})])
await assert.rejects(()=>prepare({...consent,optedIn:false}),/consent/)
await assert.rejects(()=>prepare(consent,'5045550102'),/phone does not match/)
await db.exec('reset role')
await db.query('insert into reservation_consent_private.sms_blocks values($1,$2)',[loc,'+15045550101'])
await role('service_role')
await assert.rejects(()=>prepare(),/opt-out/)
await db.exec('reset role')
await db.exec('delete from reservation_consent_private.sms_blocks')
await role('service_role')
const message=(await prepare()).rows[0].p
assert.match(message.body,/booking isn’t complete until you add a card/)
assert.match(message.body,/reservation-confirmation#token=[a-f0-9]{64}/)
await assert.rejects(()=>prepare(),/unclaimed/)
assert.equal((await db.query('select public.reservation_agent_background_sms_validate($1,$2,$3) v',[loc,c.lease,message.attempt_id])).rows[0].v,true)
await role('authenticated',mgr)
await db.query('select public.reservation_agent_background_settings($1,false)',[loc])
await role('service_role')
await assert.rejects(()=>db.query('select public.reservation_agent_background_sms_validate($1,$2,$3)',[loc,c.lease,message.attempt_id]),/paused/)
await db.query('select public.reservation_agent_background_sms_finish($1,$2,$3,$4,null)',[loc,message.attempt_id,'accepted','SM'+'a'.repeat(32)])
await db.exec('reset role')
assert.equal((await db.query('select outcome from reservation_agent_private.activity')).rows[0].outcome,'Booked · link sent')
assert.equal((await db.query('select count(*)::int n from reservation_consent_private.link_sms')).rows[0].n,1)
assert.equal((await db.query('select count(*)::int n from reservation_consent_private.links where sent_at is not null')).rows[0].n,1)
await db.close()
console.log('Background booking and SMS checks passed (synthetic data; no provider calls).')
