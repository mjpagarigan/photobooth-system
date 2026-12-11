alter table public.photo_sessions
  add column if not exists google_photos_sync_enabled boolean,
  add column if not exists google_photos_album_id text;

alter table public.photo_sessions
  drop constraint if exists photo_sessions_google_photos_target;

alter table public.photo_sessions
  add constraint photo_sessions_google_photos_target
  check (
    (google_photos_sync_enabled is distinct from true and google_photos_album_id is null)
    or (
      google_photos_sync_enabled is true
      and google_photos_album_id is not null
      and google_photos_album_id = btrim(google_photos_album_id)
      and char_length(google_photos_album_id) between 1 and 255
      and google_photos_album_id !~ '[\r\n]'
    )
  );

drop function if exists public.create_or_get_photo_session(
  uuid, uuid, uuid, text, text, text, text, bigint, text, integer, integer, text, text
);

create function public.create_or_get_photo_session(
  p_candidate_id uuid,
  p_owner_user_id uuid,
  p_client_session_id uuid,
  p_public_token_hash_hex text,
  p_storage_object_path text,
  p_storage_backend text,
  p_content_type text,
  p_byte_size bigint,
  p_content_sha256_hex text,
  p_image_width integer,
  p_image_height integer,
  p_google_forms_url text,
  p_recruitment_button_text text default 'Join a ministry',
  p_google_photos_sync_enabled boolean default null,
  p_google_photos_album_id text default null
)
returns table (
  id uuid,
  storage_object_path text,
  storage_backend text,
  created boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.photo_sessions%rowtype;
  metadata_matches boolean;
begin
  if p_public_token_hash_hex !~ '^[0-9a-f]{64}$'
    or p_content_sha256_hex !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'invalid_hash';
  end if;

  if p_storage_backend not in ('supabase', 'r2') then
    raise exception using errcode = '22023', message = 'invalid_storage_backend';
  end if;

  insert into public.photo_sessions (
    id, owner_user_id, client_session_id, public_token_hash, storage_object_path,
    storage_backend, content_type, byte_size, content_sha256, image_width, image_height,
    google_forms_url, recruitment_button_text, google_photos_sync_enabled, google_photos_album_id
  )
  values (
    p_candidate_id, p_owner_user_id, p_client_session_id,
    decode(p_public_token_hash_hex, 'hex'), p_storage_object_path, p_storage_backend,
    p_content_type, p_byte_size, decode(p_content_sha256_hex, 'hex'), p_image_width,
    p_image_height, p_google_forms_url, p_recruitment_button_text,
    p_google_photos_sync_enabled, p_google_photos_album_id
  )
  on conflict (owner_user_id, client_session_id) do nothing;

  select * into target
  from public.photo_sessions
  where owner_user_id = p_owner_user_id and client_session_id = p_client_session_id
  for update;

  if target.id = p_candidate_id then
    return query select target.id, target.storage_object_path, target.storage_backend, true;
    return;
  end if;

  metadata_matches := target.content_type = p_content_type
    and target.byte_size = p_byte_size
    and target.content_sha256 = decode(p_content_sha256_hex, 'hex')
    and target.image_width = p_image_width
    and target.image_height = p_image_height
    and target.google_forms_url is not distinct from p_google_forms_url
    and target.recruitment_button_text = p_recruitment_button_text
    and target.google_photos_sync_enabled is not distinct from p_google_photos_sync_enabled
    and target.google_photos_album_id is not distinct from p_google_photos_album_id
    and target.public_token_hash = decode(p_public_token_hash_hex, 'hex');

  if not metadata_matches then
    raise exception using errcode = 'P0001', message = 'photo_session_conflict';
  end if;

  if target.status = 'pending' then
    update public.photo_sessions set updated_at = statement_timestamp()
    where photo_sessions.id = target.id;
    return query select target.id, target.storage_object_path, target.storage_backend, false;
    return;
  end if;

  if target.status = 'deleted' and target.ready_at is null and target.expires_at is null then
    return query
    update public.photo_sessions
    set status = 'pending', delivery_generation = target.delivery_generation + 1,
      updated_at = statement_timestamp(), deleted_at = null, cleanup_lease_id = null,
      cleanup_lease_until = null
    where photo_sessions.id = target.id
    returning photo_sessions.id, photo_sessions.storage_object_path,
      photo_sessions.storage_backend, false;
    return;
  end if;

  raise exception using errcode = 'P0001', message = 'photo_session_conflict';
end;
$$;

alter table public.google_sync_queue
  add column if not exists album_id text;

create index if not exists google_sync_queue_album_status_idx
  on public.google_sync_queue (album_id, status);

drop function if exists public.enqueue_google_photos_sync(uuid, text, text);

create function public.enqueue_google_photos_sync(
  p_session_id uuid,
  p_storage_object_path text,
  p_storage_backend text default 'r2',
  p_sync_enabled boolean default null,
  p_album_id text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job_id uuid;
  v_enabled boolean;
  v_album_id text;
begin
  if p_sync_enabled is false then
    return null;
  end if;

  if p_sync_enabled is true then
    if p_album_id is null then
      return null;
    end if;
    v_album_id := p_album_id;
  else
    select enabled, album_id
    into v_enabled, v_album_id
    from public.google_photos_config
    where id = 1;

    if v_enabled is not true then
      return null;
    end if;
  end if;

  insert into public.google_sync_queue (
    session_id,
    storage_object_path,
    storage_backend,
    album_id,
    status
  )
  values (
    p_session_id,
    p_storage_object_path,
    coalesce(p_storage_backend, 'r2'),
    v_album_id,
    'pending'
  )
  returning id into v_job_id;

  return v_job_id;
end;
$$;

create or replace function public.trig_photo_session_ready_google_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (TG_OP = 'UPDATE' and OLD.status <> 'ready' and NEW.status = 'ready')
     or (TG_OP = 'INSERT' and NEW.status = 'ready') then
    perform public.enqueue_google_photos_sync(
      NEW.id,
      NEW.storage_object_path,
      NEW.storage_backend,
      NEW.google_photos_sync_enabled,
      NEW.google_photos_album_id
    );
  end if;
  return NEW;
end;
$$;

drop function if exists public.claim_google_photos_sync(integer, integer);

create function public.claim_google_photos_sync(
  p_batch_size integer default 5,
  p_lease_seconds integer default 60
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
      (q.status = 'pending' and q.next_attempt_at <= v_now and (q.leased_until is null or q.leased_until < v_now))
      or (q.status = 'syncing' and q.leased_until < v_now)
      or (q.status = 'failed' and q.attempt_count < 10 and q.next_attempt_at <= v_now and (q.leased_until is null or q.leased_until < v_now))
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

drop function if exists public.get_google_photos_sync_stats();

create function public.get_google_photos_sync_stats(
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
    count(*) filter (where status = 'failed' and attempt_count >= 10) as failed_count,
    max(updated_at) filter (where status = 'synced') as last_synced_at
  from public.google_sync_queue
  where (p_album_id is null or album_id = p_album_id);
end;
$$;

alter table public.google_photos_config enable row level security;
alter table public.google_photos_config force row level security;
alter table public.google_sync_queue enable row level security;
alter table public.google_sync_queue force row level security;

revoke all on public.google_photos_config from public, anon, authenticated;
revoke all on public.google_sync_queue from public, anon, authenticated;

grant all on public.google_photos_config to service_role;
grant all on public.google_sync_queue to service_role;

revoke all on function public.create_or_get_photo_session(
  uuid, uuid, uuid, text, text, text, text, bigint, text, integer, integer, text, text, boolean, text
) from public, anon, authenticated;
grant execute on function public.create_or_get_photo_session(
  uuid, uuid, uuid, text, text, text, text, bigint, text, integer, integer, text, text, boolean, text
) to service_role;

revoke all on function public.enqueue_google_photos_sync(
  uuid, text, text, boolean, text
) from public, anon, authenticated;
grant execute on function public.enqueue_google_photos_sync(
  uuid, text, text, boolean, text
) to service_role;

revoke all on function public.claim_google_photos_sync(
  integer, integer
) from public, anon, authenticated;
grant execute on function public.claim_google_photos_sync(
  integer, integer
) to service_role;

revoke all on function public.get_google_photos_sync_stats(
  text
) from public, anon, authenticated;
grant execute on function public.get_google_photos_sync_stats(
  text
) to service_role;

revoke all on function public.complete_google_photos_sync(
  uuid, text
) from public, anon, authenticated;
grant execute on function public.complete_google_photos_sync(
  uuid, text
) to service_role;

revoke all on function public.fail_google_photos_sync(
  uuid, text, integer
) from public, anon, authenticated;
grant execute on function public.fail_google_photos_sync(
  uuid, text, integer
) to service_role;

revoke all on function public.trig_photo_session_ready_google_sync() from public, anon, authenticated;
