begin;

create or replace function shift_quest_private.award_sales_badge_on_closeout()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 badge_design jsonb;
begin
 if new.status is distinct from 'submitted' or new.deleted_at is not null
    or new.location_id is null or new.closeout_date is null or new.user_id is null then
  return new;
 end if;
 if tg_op = 'UPDATE' and old.status is not distinct from new.status
    and old.deleted_at is not distinct from new.deleted_at
    and old.net_sales is not distinct from new.net_sales
    and old.location_id is not distinct from new.location_id
    and old.closeout_date is not distinct from new.closeout_date
    and old.user_id is not distinct from new.user_id then
  return new;
 end if;

 -- Use the same lock as closeout target snapshots and target changes.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
  'closeout-target:'||new.location_id::text||':'||new.closeout_date::text,0));
 if exists (
  select 1 from shift_quest_private.daily_awards a
  where a.location_id=new.location_id and a.service_day=new.closeout_date
   and a.mission='sales' and a.user_id=new.user_id
 ) then
  return new;
 end if;

 -- Reuse the mission's scheduled-staff, target allocation, and submitted-sales rules.
 if not exists (
  select 1
  from jsonb_array_elements(shift_quest_private.progress(new.location_id,new.closeout_date)->'people') as person
  where person->>'mission'='sales' and person->>'user_id'=new.user_id::text
   and person->>'done'='true'
 ) then
  return new;
 end if;

 select badge into badge_design
 from public.quest_mission_badges
 where location_id=new.location_id and mission_key='sales';

 insert into shift_quest_private.daily_awards(location_id,service_day,mission,user_id,awarded_by,design)
 values(new.location_id,new.closeout_date,'sales',new.user_id,new.user_id,
  coalesce(badge_design,jsonb_build_object('icon','target','shape','medallion','color','gold','title','Sales target met')))
 on conflict (location_id,service_day,mission,user_id) do nothing;

 return new;
end;
$$;

revoke all on function shift_quest_private.award_sales_badge_on_closeout() from public,anon,authenticated;

drop trigger if exists award_sales_badge_on_closeout on public.daily_closeouts;
create trigger award_sales_badge_on_closeout
 after insert or update of status,net_sales,deleted_at,location_id,closeout_date,user_id on public.daily_closeouts
 for each row execute function shift_quest_private.award_sales_badge_on_closeout();

commit;
