BEGIN;
ALTER TABLE public.crew_moods DROP CONSTRAINT IF EXISTS crew_moods_mood_check;
ALTER TABLE public.crew_moods ADD CONSTRAINT crew_moods_mood_check CHECK(mood IN ('ready','happy','focused','tired','need-support','energized','calm','busy','available','celebrating','learning'));
create or replace function public.crew_mood_save(p_location_id uuid,p_date date,p_mood text,p_thought text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if public.crew_room_access(p_location_id) is not true then raise exception 'Crew access required.' using errcode='42501';end if;
 if p_date is null or abs(p_date-(now() at time zone 'America/Chicago')::date)>366 or p_mood is null or p_mood not in ('ready','happy','focused','tired','need-support','energized','calm','busy','available','celebrating','learning') or p_thought is null or length(p_thought)>120 then raise exception 'Choose a mood and a thought up to 120 characters.';end if;
 insert into public.crew_moods(location_id,room_date,user_id,mood,thought) values(p_location_id,p_date,auth.uid(),p_mood,btrim(p_thought))
 on conflict(location_id,room_date,user_id) do update set mood=excluded.mood,thought=excluded.thought,updated_at=clock_timestamp();
end;$$;
COMMIT;
