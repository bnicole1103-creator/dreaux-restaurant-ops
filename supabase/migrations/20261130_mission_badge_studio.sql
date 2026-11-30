begin;
create or replace function public.quest_badge_design_valid(p jsonb)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(p)='object'
  and (p-array['icon','color','shape','title'])='{}'::jsonb
  and p->>'icon' in ('trophy','crown','fleur','medal','star','flame','cheers','snow','martini','cocktail','whiskey','wine','dish','tray','plate','chef','book','clipboard','target','hands')
  and p->>'color' in ('gold','berry','emerald','midnight','lavender','cranberry')
  and p->>'shape' in ('medallion','shield','stamp')
  and jsonb_typeof(p->'title')='string'
  and char_length(btrim(p->>'title')) between 1 and 40
  and p->>'title' !~ '[[:cntrl:]]',false);
$$;
revoke all on function public.quest_badge_design_valid(jsonb) from public,anon,authenticated;

create table if not exists public.quest_mission_badges (
 location_id uuid not null references public.locations(id),
 mission_key text not null,
 label text not null,
 instructions text not null,
 badge jsonb not null check(public.quest_badge_design_valid(badge)),
 primary key (location_id,mission_key)
);
create table if not exists public.quest_badge_awards (
 location_id uuid not null,
 mission_key text not null,
 employee_id uuid not null references public.profiles(id),
 awarded_by uuid not null references public.profiles(id),
 awarded_at timestamptz not null default now(),
 reason text not null,
 badge jsonb not null,
 primary key (location_id,mission_key,employee_id),
 foreign key (location_id,mission_key) references public.quest_mission_badges(location_id,mission_key)
);
alter table public.quest_mission_badges enable row level security;
alter table public.quest_badge_awards enable row level security;
revoke all on public.quest_mission_badges,public.quest_badge_awards from public,anon,authenticated;

create or replace function public.quest_badge_studio(p_location_id uuid,p_action text default 'load',p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 mission text:=p_data->>'mission_key';
 recipient uuid;
 caption text:=btrim(p_data->>'label');
 directions text:=btrim(coalesce(p_data->>'instructions',''));
 explanation text:=btrim(p_data->>'reason');
begin
 if actor is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Location access required.' using errcode='42501';
 end if;
 if p_action<>'load' and public.mod_is_manager(p_location_id) is not true then
  raise exception 'Management access required.' using errcode='42501';
 end if;
 if p_action='save' then
  if mission is null then mission:='custom:'||gen_random_uuid()::text;end if;
  if mission not in ('preshift','quiz','tasks','sales','challenge') and mission !~ '^custom:[0-9a-f-]{36}$' then
   raise exception 'Choose a valid mission.';
  end if;
  if caption is null or length(caption) not between 1 and 80 or length(directions)>500
   or (mission like 'custom:%' and length(directions)=0) or public.quest_badge_design_valid(p_data->'badge') is not true then
   raise exception 'Enter a mission name, instructions for a custom mission, and a valid badge design.';
  end if;
  insert into public.quest_mission_badges values(p_location_id,mission,caption,directions,p_data->'badge')
   on conflict(location_id,mission_key) do update
   set label=excluded.label,instructions=excluded.instructions,badge=excluded.badge;
 elsif p_action='award' then
  recipient:=(p_data->>'employee_id')::uuid;
  if explanation is null or length(explanation) not between 1 and 500 or recipient is null or not exists(
   select 1 from public.location_memberships where location_id=p_location_id and user_id=recipient and status='active'
  ) then raise exception 'Choose an active employee and enter a reason.';end if;
  insert into public.quest_badge_awards(location_id,mission_key,employee_id,awarded_by,reason,badge)
   select p_location_id,mission,recipient,actor,explanation,m.badge from public.quest_mission_badges m
   where m.location_id=p_location_id and m.mission_key=mission
   on conflict(location_id,mission_key,employee_id) do nothing;
  if not found then raise exception 'This badge is unavailable or has already been awarded to that employee.';end if;
 elsif p_action is distinct from 'load' then raise exception 'Unknown action.';
 end if;
 return jsonb_build_object(
  'missions',coalesce((select jsonb_agg(to_jsonb(m)-'location_id' order by m.label) from public.quest_mission_badges m where m.location_id=p_location_id),'[]'::jsonb),
  'awards',coalesce((select jsonb_agg(to_jsonb(a)-array['location_id','awarded_by','employee_id'] order by a.awarded_at desc)
   from public.quest_badge_awards a where a.location_id=p_location_id and a.employee_id=actor),'[]'::jsonb));
end;
$$;
revoke all on function public.quest_badge_studio(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.quest_badge_studio(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
