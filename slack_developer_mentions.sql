-- Run once in Supabase SQL Editor before deploying Slack @mentions.
-- Slack member IDs are not secrets; the existing developer admin policies
-- control who can add or change these mappings.

alter table public.developers
  add column if not exists slack_user_id text;

comment on column public.developers.slack_user_id is
  'Slack member ID used to @mention the developer in ticket alerts (for example, U012ABCDEF).';