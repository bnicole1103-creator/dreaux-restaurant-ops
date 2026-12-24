BEGIN;
DO $schedule$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='justinis-reservation-agent-background') THEN
  PERFORM cron.schedule('justinis-reservation-agent-background','* * * * *','select reservation_agent_private.background_tick();');
 END IF;
END;
$schedule$;
COMMIT;
