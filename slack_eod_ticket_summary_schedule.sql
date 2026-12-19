-- Run once after deploying slack-eod-ticket-summary.
-- Existing Vault secrets from slack_cron_schedule.sql are reused.
-- pg_cron runs on GMT/UTC. 13:30 UTC is 7:00 PM India time.

select cron.unschedule(jobid)
from cron.job
where jobname = 'slack-eod-ticket-summary-weekdays';

select cron.schedule(
  'slack-eod-ticket-summary-weekdays',
  '30 13 * * 1-5',
  $$
    select net.http_post(
      url := (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'slack_supabase_url'
      ) || '/functions/v1/slack-eod-ticket-summary',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'slack_publishable_key'
        ),
        'x-slack-cron-secret', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'slack_cron_secret'
        )
      ),
      body := '{"source":"scheduled"}'::jsonb
    ) as request_id;
  $$
);