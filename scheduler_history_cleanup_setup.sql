-- Run once in the Supabase SQL Editor before deploying the dashboard button.
-- Manual-only policy: remove the daily history-retention job, leaving Slack and
-- Teams notification schedules untouched. History is cleared only on button click.

do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job where jobname = 'job-run-details-cleanup'
  loop
    perform cron.unschedule(v_job_id);
  end loop;
end;
$$;

create or replace function public.admin_clear_scheduler_history()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted_count bigint;
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job where jobname = 'job-run-details-cleanup'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  delete from cron.job_run_details;
  get diagnostics v_deleted_count = row_count;
  return v_deleted_count;
end;
$$;

revoke all on function public.admin_clear_scheduler_history() from public, anon, authenticated;
grant execute on function public.admin_clear_scheduler_history() to service_role;
