begin;

alter table public.crew_moods drop constraint if exists crew_moods_mood_check;
alter table public.crew_moods add constraint crew_moods_mood_check check (mood in (
  'ready', 'happy', 'focused', 'tired', 'need-support', 'energized',
  'calm', 'busy', 'available', 'celebrating', 'learning', 'confident',
  'motivated', 'grateful', 'hopeful', 'playful', 'quiet', 'warming-up',
  'nervous', 'stressed', 'overwhelmed', 'need-a-minute', 'off-day', 'shift-complete'
));

commit;
