begin;

alter table shift_quest_private.notification_styles
 add column if not exists celebration_genmoji text,
 add column if not exists missed_genmoji text;

create table if not exists shift_quest_private.deadline_notices (
 id uuid primary key default gen_random_uuid(),
 location_id uuid not null references public.locations(id) on delete cascade,
 service_day date not null,
 mission text not null check (mission in ('preshift','quiz','tasks','sales','challenge')),
 user_id uuid not null references public.profiles(id) on delete cascade,
 sent_by uuid not null references public.profiles(id),
 sent_at timestamptz not null default now(),
 dismissed_at timestamptz,
 unique (location_id,service_day,mission,user_id)
);
alter table shift_quest_private.deadline_notices enable row level security;
revoke all on shift_quest_private.deadline_notices from public,anon,authenticated;
create index if not exists deadline_notices_inbox
 on shift_quest_private.deadline_notices (location_id,user_id,sent_at,id) where dismissed_at is null;

create or replace function public.mission_notice_settings(
 p_location_id uuid,p_include_notices boolean default false,p_icons jsonb default null,p_styles jsonb default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid := auth.uid();
 styles shift_quest_private.notification_styles;
 icon jsonb;
 pending jsonb := '[]'::jsonb;
 style_state jsonb;
begin
 if actor is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Active location membership required.' using errcode='42501';
 end if;
 if p_styles is not null then
  style_state:=public.badge_notification_style_v2(p_location_id,p_styles->>'celebration',p_styles->>'missed',false);
 end if;
 if p_icons is not null then
  if public.mod_is_manager(p_location_id) is not true then
   raise exception 'Management access required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_icons) <> 'object' or (p_icons-array['celebration','missed']) <> '{}'::jsonb then
   raise exception 'Choose valid notification icons.';
  end if;
  for icon in select value from jsonb_each(p_icons) loop
   if icon <> 'null'::jsonb and (jsonb_typeof(icon) <> 'string' or length(icon#>>'{}')>65536
    or (icon#>>'{}') !~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$') then
    raise exception 'Choose a valid Genmoji icon.';
   end if;
  end loop;
  insert into shift_quest_private.notification_styles as settings
   (location_id,celebration,missed,celebration_genmoji,missed_genmoji)
  values (p_location_id,'confetti','sad',p_icons->>'celebration',p_icons->>'missed')
  on conflict (location_id) do update set
   celebration_genmoji=case when p_icons?'celebration' then excluded.celebration_genmoji else settings.celebration_genmoji end,
   missed_genmoji=case when p_icons?'missed' then excluded.missed_genmoji else settings.missed_genmoji end;
 end if;

 select * into styles from shift_quest_private.notification_styles where location_id=p_location_id;
 if p_include_notices and coalesce(styles.missed,'sad') <> 'off' then
  select coalesce(jsonb_agg(to_jsonb(n) order by n.sent_at,n.id),'[]'::jsonb) into pending
  from (select id,service_day,mission,sent_at from shift_quest_private.deadline_notices
   where location_id=p_location_id and user_id=actor and dismissed_at is null
   order by sent_at,id limit 20) n;
 end if;
 return jsonb_build_object('celebration',styles.celebration_genmoji,'missed',styles.missed_genmoji,'pending',pending,'styles',style_state);
end;
$$;

create or replace function public.send_mission_deadline_notice(
 p_location_id uuid,p_day date,p_mission text,p_user_id uuid
) returns boolean language plpgsql security definer set search_path='' as $$
declare
 actor uuid := auth.uid();
 today date := ((now() at time zone 'America/Chicago') - interval '4 hours')::date;
begin
 if actor is null or public.closeout_is_member(p_location_id) is not true
  or public.mod_is_manager(p_location_id) is not true
  or not (coalesce(public.app_access_allowed(p_location_id,'schedule','chat'),false)
          or coalesce(public.app_access_allowed(p_location_id,'schedule','crew'),false)) then
  raise exception 'Management access required.' using errcode='42501';
 end if;
 if p_day is null or p_day>today or p_day<today-366 or p_mission is null
  or p_mission not in ('preshift','quiz','tasks','sales','challenge') then
  raise exception 'Choose a mission from today or a past shift.';
 end if;
 if exists(select 1 from shift_quest_private.notification_styles where location_id=p_location_id and missed='off') then
  raise exception 'Missed-mission notices are turned off for this location.';
 end if;
 if not exists (
  select 1 from jsonb_array_elements(shift_quest_private.progress(p_location_id,p_day)->'people') r
  where r->>'mission'=p_mission and r->>'user_id'=p_user_id::text and r->>'done'='false'
 ) then
  raise exception 'This mission is no longer incomplete for that employee.';
 end if;
 insert into shift_quest_private.deadline_notices(location_id,service_day,mission,user_id,sent_by)
 values(p_location_id,p_day,p_mission,p_user_id,actor) on conflict do nothing;
 return found;
end;
$$;

create or replace function public.dismiss_mission_deadline_notice(p_location_id uuid,p_notice_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Active location membership required.' using errcode='42501';
 end if;
 update shift_quest_private.deadline_notices set dismissed_at=now()
 where id=p_notice_id and location_id=p_location_id and user_id=auth.uid() and dismissed_at is null;
end;
$$;

revoke all on function public.mission_notice_settings(uuid,boolean,jsonb,jsonb),
 public.send_mission_deadline_notice(uuid,date,text,uuid),public.dismiss_mission_deadline_notice(uuid,uuid) from public,anon,authenticated;
grant execute on function public.mission_notice_settings(uuid,boolean,jsonb,jsonb),
 public.send_mission_deadline_notice(uuid,date,text,uuid),public.dismiss_mission_deadline_notice(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
