begin;

create or replace function public.personal_before_backgrounds(p jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare s jsonb;begin
 if jsonb_typeof(p) is distinct from 'object' then return false;end if;
 if (select count(*) from jsonb_object_keys(p))<>4
 or coalesce(p->>'theme' not in ('vanilla','rose','garden','sky','mardi','autumn'),true)
 or coalesce(p->>'pattern' not in ('plain','dots','stripes','glow','confetti'),true)
 or coalesce(p->>'decal' not in ('none','sparkles','botanical','ribbon','film'),true)
 or jsonb_typeof(p->'stickers') is distinct from 'array' then return false;end if;
 if jsonb_array_length(p->'stickers')>6 then return false;end if;
 for s in select jsonb_array_elements(p->'stickers') loop
  if jsonb_typeof(s) is distinct from 'object' then return false;end if;
  if (select count(*) from jsonb_object_keys(s))<>4
  or coalesce(s->>'id' not in ('pumpkin','ghost','bat','web','candy','maple','leaves','sunflower','pie','tree','snow','snowman','gift','bow','heart','rose','kiss','hearts','mask','crown','fleur','confetti','flower','tulip','butterfly','rainbow','sun','lemon','palm','watermelon','sparkle','cocktail','cheers','star','music','party',
   'trumpet','saxophone','parade','coffee','croissant','cherries','shrimp','cloche','mirrorball','microphone','gem','crescent',
   'trophy','ribbon-medal','fire','handshake','gingerbread','santa','reindeer','sleigh','scarf','skates',
   'candlelight','menorah','fireworks','midnight'),true)
  or coalesce(s->>'spot' not in ('left','center','right'),true)
  or jsonb_typeof(s->'size') is distinct from 'number'
  or jsonb_typeof(s->'rotation') is distinct from 'number' then return false;end if;
  if (s->>'size')::numeric not between 24 and 64 or (s->>'rotation')::numeric not between -25 and 25 then return false;end if;
 end loop;
 return true;
end;$$;
create or replace function public.quest_badge_design_valid(p jsonb)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(p)='object'
  and (p-array['icon','color','shape','title'])='{}'::jsonb
  and p->>'icon' in ('trophy','crown','fleur','medal','star','flame','cheers','snow')
  and p->>'color' in ('gold','berry','emerald','midnight','lavender','cranberry')
  and p->>'shape' in ('medallion','shield','stamp')
  and jsonb_typeof(p->'title')='string'
  and char_length(btrim(p->>'title')) between 1 and 40
  and p->>'title' !~ '[[:cntrl:]]',false);
$$;
revoke all on function public.quest_badge_design_valid(jsonb) from public,anon,authenticated;

create or replace function public.personal_space_valid(p jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
begin
 if jsonb_typeof(p) is distinct from 'object' then return false;end if;
 if p ? 'background' and public.app_wallpaper_valid(p->'background') is not true then return false;end if;
 if p ? 'questBadge' and public.quest_badge_design_valid(p->'questBadge') is not true then return false;end if;
 return public.personal_before_backgrounds(p-array['background','questBadge']);
end $$;
create or replace function public.crew_badge_wall(p_location_id uuid,p_date date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true
 or public.app_access_allowed(p_location_id,'schedule','chat') is not true then
  raise exception 'Chat access required.' using errcode='42501';
 end if;
 if p_date is null or abs(p_date-(now() at time zone 'America/Chicago')::date)>366 then
  raise exception 'Choose a date within one year.';
 end if;

 return coalesce((
  select jsonb_agg(jsonb_build_object(
   'user_id',badge.user_id,
   'name',case when btrim(p.full_name) ~ '\S+\s+\S+' then btrim(p.full_name) else 'Crew member' end,
   'shared_at',badge.created_at,
   'design',space.config->'questBadge'
  ) order by badge.created_at desc,badge.user_id)
  from (
   select distinct on (m.user_id) m.user_id,m.created_at
   from public.crew_messages m
   where m.location_id=p_location_id and m.room_date=p_date and m.deleted_at is null
   and '🏆 I cleared my Shift Quest!' = any(string_to_array(replace(m.body,chr(13),''),chr(10)))
   order by m.user_id,m.created_at desc,m.id desc
  ) badge
  join public.profiles p on p.id=badge.user_id
  left join public.personal_spaces space on space.location_id=p_location_id and space.user_id=badge.user_id
 ),'[]'::jsonb);
end;
$$;

revoke all on function public.crew_badge_wall(uuid,date) from public,anon,authenticated;
grant execute on function public.crew_badge_wall(uuid,date) to authenticated;
notify pgrst,'reload schema';
commit;
