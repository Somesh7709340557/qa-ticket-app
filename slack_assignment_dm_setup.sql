-- Run once in Supabase SQL Editor before deploying the updated slack-notifier.
-- Separate delivery timestamps let retries avoid repeating a channel alert
-- when only the assignment DM failed.

alter table public.slack_notification_outbox
  add column if not exists channel_delivered_at timestamptz,
  add column if not exists dm_delivered_at timestamptz;

-- Existing completed notifications were delivered to the channel already.
update public.slack_notification_outbox
set channel_delivered_at = delivered_at
where delivered_at is not null
  and channel_delivered_at is null;

comment on column public.slack_notification_outbox.channel_delivered_at is
  'When the notification was delivered to the configured Slack channel.';
comment on column public.slack_notification_outbox.dm_delivered_at is
  'When an assignment notification was delivered to the assigned developer DM.';