begin;

alter table public.crew_moods drop constraint if exists crew_moods_mood_check;
alter table public.crew_moods add constraint crew_moods_mood_check check (mood in (
  'ready', 'happy', 'focused', 'tired', 'need-support', 'energized',
  'calm', 'busy', 'available', 'celebrating', 'learning', 'confident',
  'motivated', 'grateful', 'hopeful', 'playful', 'quiet', 'warming-up',
  'nervous', 'stressed', 'overwhelmed', 'need-a-minute', 'off-day'
));

create or replace function public.crew_mood_save(p_location_id uuid,p_date date,p_mood text,p_thought text)
returns void language plpgsql security definer set search_path='' as $$
declare
  selected_mood text:=nullif(btrim(p_mood),'');
  thought_text text:=btrim(coalesce(p_thought,''));
begin
  if public.crew_room_access(p_location_id) is not true then
    raise exception 'Crew access required.' using errcode='42501';
  end if;
  if p_date is null or abs(p_date-(now() at time zone 'America/Chicago')::date)>366 or length(thought_text)>120 then
    raise exception 'Choose a valid mood or enter a thought up to 120 characters.';
  end if;

  insert into public.crew_moods(location_id,room_date,user_id,mood,thought)
  values(p_location_id,p_date,auth.uid(),selected_mood,thought_text)
  on conflict(location_id,room_date,user_id) do update
    set mood=excluded.mood,thought=excluded.thought,updated_at=clock_timestamp();
exception when check_violation then
  raise exception 'Choose a valid mood or enter a thought up to 120 characters.';
end;
$$;

notify pgrst,'reload schema';
commit;
