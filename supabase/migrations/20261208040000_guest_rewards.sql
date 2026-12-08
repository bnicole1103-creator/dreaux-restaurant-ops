begin;

create schema if not exists guest_rewards_private;
revoke all on schema guest_rewards_private from public,anon,authenticated;

create table if not exists guest_rewards_private.members (
 guest_id uuid primary key references public.reservation_guests(id) on delete cascade,
 joined_at timestamptz not null default clock_timestamp()
);
create table if not exists guest_rewards_private.passes (
 reservation_id uuid primary key references public.reservations(id) on delete cascade,
 guest_id uuid not null references guest_rewards_private.members(guest_id) on delete cascade,
 token_hash text not null unique
);
alter table guest_rewards_private.members enable row level security;
alter table guest_rewards_private.passes enable row level security;
revoke all on guest_rewards_private.members,guest_rewards_private.passes from public,anon,authenticated;

create or replace function guest_rewards_private.progress(p_guest uuid)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('joined',true,'visits',count(distinct r.id))
 from guest_rewards_private.members m
 join public.reservation_guests g on g.id=m.guest_id
 left join public.reservations r on r.guestbook_guest_id=g.id and r.location_id=g.location_id
  and r.status in ('seated','completed','departed') and to_jsonb(r)->>'deleted_at' is null
  and exists (
   select 1 from public.table_sessions s
   where s.reservation_id::text=r.id::text and s.seated_at>=m.joined_at and s.closed_at is not null
  )
 where m.guest_id=p_guest;
$$;
revoke all on function guest_rewards_private.progress(uuid) from public,anon,authenticated;

create or replace function public.guest_rewards_reservation(p_token text,p_pass text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 booking public.reservations%rowtype;
 confirmation jsonb;
begin
 confirmation:=public.reservation_guest_link_load(p_token);
 if confirmation->>'confirmation_state' is distinct from 'confirmed' then
  raise exception 'Confirm your reservation before opening rewards.';
 end if;

 select r.* into booking from reservation_consent_private.links l
 join public.reservations r on r.id=l.reservation_id
 join public.reservation_guests g on g.id=r.guestbook_guest_id and g.location_id=r.location_id
 where l.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
  and l.revoked_at is null and l.expires_at>clock_timestamp()
  and l.snapshot is not distinct from public.reservation_consent_snapshot(r.id)
  and r.status in ('booked','confirmed','arrived','partially_arrived','seated','completed','departed')
  and to_jsonb(r)->>'deleted_at' is null
 for update of r;
 if not found then
  raise exception 'Rewards are unavailable for this reservation.';
 end if;

 if p_pass is not null then
  if p_pass !~ '^[0-9a-f]{64}$' then raise exception 'Invalid rewards pass.'; end if;
  insert into guest_rewards_private.members(guest_id) values(booking.guestbook_guest_id)
   on conflict(guest_id) do nothing;
  insert into guest_rewards_private.passes(reservation_id,guest_id,token_hash)
   values(booking.id,booking.guestbook_guest_id,encode(sha256(convert_to(p_pass,'UTF8')),'hex'))
   on conflict(reservation_id) do update set guest_id=excluded.guest_id, token_hash=excluded.token_hash;
 end if;

 if not exists(select 1 from guest_rewards_private.members where guest_id=booking.guestbook_guest_id) then
  return jsonb_build_object('joined',false,'visits',0);
 end if;
 return guest_rewards_private.progress(booking.guestbook_guest_id);
end;
$$;

create or replace function public.guest_rewards_pass(p_pass text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare guest uuid;
begin
 if p_pass is not null and p_pass ~ '^[0-9a-f]{64}$' then
  select p.guest_id into guest from guest_rewards_private.passes p
   join public.reservations r on r.id=p.reservation_id and r.guestbook_guest_id=p.guest_id
   where p.token_hash=encode(sha256(convert_to(p_pass,'UTF8')),'hex');
 end if;
 if guest is null then raise exception 'This rewards pass is unavailable. Open rewards from a reservation confirmation.'; end if;
 return guest_rewards_private.progress(guest);
end;
$$;

revoke all on function public.guest_rewards_reservation(text,text),public.guest_rewards_pass(text) from public,anon,authenticated;
grant execute on function public.guest_rewards_reservation(text,text),public.guest_rewards_pass(text) to anon,authenticated;
notify pgrst,'reload schema';

commit;
