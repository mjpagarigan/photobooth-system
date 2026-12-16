-- Fix Google Photos sync queue stats accounting, backfill legacy NULL album_id rows,
-- allow manual sync retries to bypass backoff/attempt ceiling, and schedule periodic retries.

update public.google_sync_queue
set album_id = cfg.album_id
from public.google_photos_config as cfg
where cfg.id = 1
  and cfg.album_id is not null
  and public.google_sync_queue.album_id is null;

create or replace function public.get_google_photos_sync_stats(
  p_album_id text default null
)
returns table (
  synced_count bigint,
  pending_count bigint,
  failed_count bigint,
  last_synced_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select
    count(*) filter (where status = 'synced') as synced_count,
    count(*) filter (where status in ('pending', 'syncing')) as pending_count,
    count(*) filter (where status = 'failed') as failed_count,
    max(updated_at) filter (where status = 'synced') as last_synced_at
  from public.google_sync_queue
  where (p_album_id is null or album_id = p_album_id or album_id is null);
end;
$$;

revoke all on function public.get_google_photos_sync_stats(text) from public, anon, authenticated;
grant execute on function public.get_google_photos_sync_stats(text) to service_role;

drop function if exists public.claim_google_photos_sync(integer, integer);

create or replace function public.claim_google_photos_sync(
  p_batch_size integer default 5,
  p_lease_seconds integer default 60,
  p_manual boolean default false
)
returns table (
  id uuid,
  session_id uuid,
  storage_object_path text,
  storage_backend text,
  album_id text,
  attempt_count integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_lease_until timestamptz := v_now + make_interval(secs => p_lease_seconds);
begin
  return query
  with candidate as (
    select q.id as queue_id
    from public.google_sync_queue q
    where (
      (
        p_manual
        and q.status in ('pending', 'failed')
        and (q.leased_until is null or q.leased_until < v_now)
      )
      or (
        not p_manual
        and q.status = 'pending'
        and q.next_attempt_at <= v_now
        and (q.leased_until is null or q.leased_until < v_now)
      )
      or (q.status = 'syncing' and q.leased_until < v_now)
      or (
        not p_manual
        and q.status = 'failed'
        and q.attempt_count < 10
        and q.next_attempt_at <= v_now
        and (q.leased_until is null or q.leased_until < v_now)
      )
    )
    order by q.created_at asc
    limit p_batch_size
    for update skip locked
  )
  update public.google_sync_queue u
  set
    status = 'syncing',
    attempt_count = u.attempt_count + 1,
    leased_until = v_lease_until,
    updated_at = v_now
  from candidate
  where u.id = candidate.queue_id
  returning
    u.id,
    u.session_id,
    u.storage_object_path,
    u.storage_backend,
    u.album_id,
    u.attempt_count;
end;
$$;

revoke all on function public.claim_google_photos_sync(integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.claim_google_photos_sync(integer, integer, boolean) to service_role;

create or replace function private.invoke_google_photos_sync()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_url text;
  has_due_work boolean;
  request_id bigint;
begin
  select exists (
    select 1
    from public.google_photos_config c
    where c.id = 1
      and c.refresh_token_encrypted is not null
      and length(c.refresh_token_encrypted) > 0
  )
  and exists (
    select 1
    from public.google_sync_queue q
    where (
      (q.status = 'pending' and q.next_attempt_at <= clock_timestamp() and (q.leased_until is null or q.leased_until < clock_timestamp()))
      or (q.status = 'syncing' and q.leased_until < clock_timestamp())
      or (q.status = 'failed' and q.attempt_count < 10 and q.next_attempt_at <= clock_timestamp() and (q.leased_until is null or q.leased_until < clock_timestamp()))
    )
  )
  into has_due_work;

  if not has_due_work then
    return null;
  end if;

  select decrypted_secret
  into project_url
  from vault.decrypted_secrets
  where name = 'grace_booth_project_url'
  order by created_at desc
  limit 1;

  if project_url is null then
    raise warning 'Grace Booth project URL Vault secret is not configured';
    return null;
  end if;

  select net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/sync-google-photos',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  )
  into request_id;

  return request_id;
end;
$$;

revoke all on function private.invoke_google_photos_sync() from public, anon, authenticated;
grant execute on function private.invoke_google_photos_sync() to postgres;

do $$
begin
  perform cron.unschedule(jobid)
  from cron.job
  where jobname = 'grace-booth-sync-google-photos';

  perform cron.schedule(
    'grace-booth-sync-google-photos',
    '*/2 * * * *',
    'select private.invoke_google_photos_sync()'
  );
end;
$$;
