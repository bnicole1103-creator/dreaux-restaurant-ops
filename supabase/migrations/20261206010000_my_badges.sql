begin;

create or replace function public.my_badge_collection(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 actor uuid := auth.uid();
 current_month date := date_trunc('month', (now() at time zone 'America/Chicago') - interval '4 hours')::date;
 threshold constant integer := 3;
 result jsonb;
begin
 if actor is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Active location membership required.' using errcode='42501';
 end if;

 with monthly_votes as (
  select date_trunc('month', business_date)::date as month, count(distinct voter_id) as votes
  from public.closeout_peer_votes
  where location_id=p_location_id and recipient_id=actor and business_date <= ((now() at time zone 'America/Chicago') - interval '4 hours')::date
  group by 1
 ), awards as (
  select 'mission:' || mission as badge_key, mission as label, design, awarded_at
  from shift_quest_private.daily_awards
  where location_id=p_location_id and user_id=actor
  union all
  select 'mission:' || a.mission_key, m.label, a.badge, a.awarded_at
  from public.quest_badge_awards a
  join public.quest_mission_badges m using(location_id,mission_key)
  where a.location_id=p_location_id and a.employee_id=actor
  union all
  select 'peer:teamwork','Teamwork',jsonb_build_object('icon','hands','color','gold','shape','medallion','title','Teamwork'),
   month::timestamp at time zone 'America/Chicago'
  from monthly_votes where votes>=threshold
 ), totals as (
  select distinct on (badge_key) badge_key,label,design,count(*) over(partition by badge_key) as earned
  from awards order by badge_key,awarded_at desc,label
 )
 select jsonb_build_object(
  'badges',coalesce((select jsonb_agg(to_jsonb(t) order by earned desc,label) from totals t),'[]'::jsonb),
  'votes',coalesce((select votes from monthly_votes where month=current_month),0),
  'threshold',threshold,'month',current_month
 ) into result;
 return result;
end $$;

revoke all on function public.my_badge_collection(uuid) from public,anon,authenticated;
grant execute on function public.my_badge_collection(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
