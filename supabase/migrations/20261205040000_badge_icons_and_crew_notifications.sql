begin;
create or replace function public.quest_badge_design_valid(p jsonb)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(p)='object'
  and (p-array['icon','color','shape','title'])='{}'::jsonb
  and p->>'icon' in ('trophy','crown','fleur','medal','star','flame','cheers','snow','martini','cocktail','whiskey','wine','dish','tray','plate','chef','book','clipboard','target','hands','note',
   'lemon','ice','espresso','shrimp','taco','cake','bouquet','lightning','rocket','diamond',
   'jazz','parade','confetti','pumpkin','gift')
  and p->>'color' in ('gold','berry','emerald','midnight','lavender','cranberry')
  and p->>'shape' in ('medallion','shield','stamp')
  and jsonb_typeof(p->'title')='string'
  and char_length(btrim(p->>'title')) between 1 and 40
  and p->>'title' !~ '[[:cntrl:]]',false);
$$;
revoke all on function public.quest_badge_design_valid(jsonb) from public,anon,authenticated;

-- Preserve delivery rules for every existing category.
do $$
begin
 if to_regprocedure('push_private.eligible_before_badges(public.push_queue,uuid)') is null then
  alter function push_private.eligible(public.push_queue,uuid) rename to eligible_before_badges;
 end if;
end;
$$;

create or replace function push_private.eligible(q public.push_queue, u uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select case when q.category='crew_badges' then
  push_private.member(q.location_id,u)
  and exists(select 1 from public.push_preferences_config p
   where p.location_id=q.location_id and p.user_id=u)
  and exists(select 1 from shift_quest_private.roster(q.location_id,(q.payload->>'business_date')::date) r
   where r.user_id=u)
 else push_private.eligible_before_badges(q,u) end;
$$;

create or replace function push_private.notify_crew_badge()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 service_date date;
 recipient uuid;
 badge jsonb;
 mission_key text;
 notification_key text;
 recipient_name text;
begin
 if tg_table_schema='shift_quest_private' then
  service_date:=new.service_day;
  recipient:=new.user_id;
  badge:=new.design;
  mission_key:=new.mission;
 else
  service_date:=((new.awarded_at at time zone 'America/Chicago')-interval '4 hours')::date;
  recipient:=new.employee_id;
  badge:=new.badge;
  mission_key:=new.mission_key;
 end if;

 notification_key:=concat_ws(':','crew_badges',tg_table_name,new.location_id,service_date,mission_key,recipient);
 select nullif(btrim(full_name),'') into recipient_name from public.profiles where id=recipient;
 insert into public.push_queue(device_id,location_id,category,event_key,payload)
 select d.id,new.location_id,'crew_badges',notification_key,
  jsonb_build_object('title','🏅 Crew badge awarded',
   'body',coalesce(recipient_name,'A teammate')||' earned '||coalesce(badge->>'title','a badge')||'!',
   'url','/schedule?date='||service_date,'tag',notification_key,'business_date',service_date)
 from public.push_devices d
 where push_private.member(new.location_id,d.user_id)
  and exists(select 1 from public.push_preferences_config p
   where p.location_id=new.location_id and p.user_id=d.user_id)
  and exists(select 1 from shift_quest_private.roster(new.location_id,service_date) r
   where r.user_id=d.user_id)
 on conflict(device_id,event_key) do nothing;
 return new;
end;
$$;
revoke all on function push_private.eligible(public.push_queue,uuid),
 push_private.eligible_before_badges(public.push_queue,uuid),
 push_private.notify_crew_badge() from public,anon,authenticated;

drop trigger if exists notify_crew_badge on shift_quest_private.daily_awards;
create trigger notify_crew_badge after insert on shift_quest_private.daily_awards
 for each row execute function push_private.notify_crew_badge();

drop trigger if exists notify_crew_badge on public.quest_badge_awards;
create trigger notify_crew_badge after insert on public.quest_badge_awards
 for each row execute function push_private.notify_crew_badge();

notify pgrst,'reload schema';
commit;
