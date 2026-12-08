begin;

alter table shift_quest_private.notification_styles
 drop constraint if exists notification_styles_missed_check;
update shift_quest_private.notification_styles set missed='rain' where missed='dramatic';
alter table shift_quest_private.notification_styles
 add constraint notification_styles_missed_check check (missed in ('off','sad','rain','hourglass','next'));

create or replace function public.badge_notification_style_v2(
 p_location_id uuid, p_celebration text default null, p_missed text default null,
 p_include_recap boolean default false
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid := auth.uid();
 previous_day date := ((now() at time zone 'America/Chicago') - interval '4 hours')::date - 1;
 styles shift_quest_private.notification_styles;
 can_turn_off boolean;
 missed_missions jsonb := '[]'::jsonb;
begin
 if actor is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Active location membership required.' using errcode='42501';
 end if;

 can_turn_off := public.closeout_is_gm(p_location_id) is true;
 if p_celebration is not null or p_missed is not null then
  if public.mod_is_manager(p_location_id) is not true then
   raise exception 'Management access required.' using errcode='42501';
  end if;
  if p_missed = 'off' and not can_turn_off then
   raise exception 'Only a GM or owner can turn off missed-mission notices.' using errcode='42501';
  end if;
  if p_celebration not in ('confetti','trophy','sparkles') or p_missed not in ('off','sad','rain','hourglass','next') then
   raise exception 'Choose valid notification styles.';
  end if;
  insert into shift_quest_private.notification_styles as current_styles(location_id,celebration,missed)
   values(p_location_id,coalesce(p_celebration,'confetti'),coalesce(p_missed,'sad'))
   on conflict(location_id) do update set
    celebration=coalesce(p_celebration,current_styles.celebration),
    missed=coalesce(p_missed,current_styles.missed);
 end if;

 select * into styles from shift_quest_private.notification_styles where location_id=p_location_id;
 if p_include_recap and coalesce(styles.missed,'sad') <> 'off' then
  select coalesce(jsonb_agg(item->>'mission' order by item->>'mission'),'[]'::jsonb)
   into missed_missions
   from jsonb_array_elements(shift_quest_private.progress(p_location_id,previous_day)->'people') item
   where item->>'user_id'=actor::text and item->>'done'='false';
 end if;

 return jsonb_build_object('celebration',coalesce(styles.celebration,'confetti'),
  'missed',coalesce(styles.missed,'sad'),'can_turn_off',can_turn_off,'recap_day',previous_day,'missed_missions',missed_missions);
end;
$$;
revoke all on function public.badge_notification_style_v2(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.badge_notification_style_v2(uuid,text,text,boolean) to authenticated;
-- Older app builds can only render the original style values.
create or replace function public.badge_notification_style(
 p_location_id uuid, p_celebration text default null, p_missed text default null,
 p_include_recap boolean default false
) returns jsonb language sql set search_path='' as $$
 select case when response->>'missed' in ('rain','hourglass','next')
  then response || jsonb_build_object('missed','sad') else response end
 from (select public.badge_notification_style_v2(p_location_id,p_celebration,
  case when p_missed='dramatic' then 'rain' else p_missed end,p_include_recap) as response) settings;
$$;
notify pgrst,'reload schema';

commit;
