-- Deep geological investigations by the MineralFlow Brain, queued from Mineral Finder and run by the worker.
-- Inference credentials stay on the worker. Each investigation is capped at $5 (enforced here and by the worker's
-- spending meter); a user may have one active investigation and at most ten in 24 hours; only accounts listed in
-- brain_operators may start one. Results are readable only by their owner.

create table if not exists public.brain_operators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now(),
  note text
);
alter table public.brain_operators enable row level security;
revoke all on public.brain_operators from anon, authenticated;
grant all on public.brain_operators to service_role;

create table if not exists public.brain_investigations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_key uuid not null,
  kind text not null check (kind in ('well','field','discover','prospect')),
  request_json jsonb not null check (jsonb_typeof(request_json) = 'object'),
  title text not null check (length(title) between 1 and 200),
  status text not null default 'queued' check (status in ('queued','running','complete','failed')),
  stage text not null default 'Queued for the investigation worker',
  progress_json jsonb not null default '[]'::jsonb check (jsonb_typeof(progress_json) = 'array'),
  turns integer not null default 0,
  cost_usd numeric(10,4) not null default 0 check (cost_usd >= 0),
  max_usd numeric(6,2) not null default 5 check (max_usd > 0 and max_usd <= 5),
  model text,
  outcome text,
  result_json jsonb,
  audit_md text,
  documents_json jsonb not null default '[]'::jsonb check (jsonb_typeof(documents_json) = 'array'),
  error_summary text,
  claim_token uuid,
  lease_until timestamptz,
  attempts integer not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, request_key)
);
alter table public.brain_investigations enable row level security;
drop policy if exists brain_owner_read on public.brain_investigations;
create policy brain_owner_read on public.brain_investigations for select to authenticated using (user_id = auth.uid());
revoke all on public.brain_investigations from anon, authenticated;
grant select on public.brain_investigations to authenticated;
grant all on public.brain_investigations to service_role;
create index if not exists brain_queue on public.brain_investigations (status, created_at);
create index if not exists brain_owner_recent on public.brain_investigations (user_id, created_at desc);

-- Whether the signed-in user may start investigations.
create or replace function public.brain_access() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from brain_operators where user_id = auth.uid());
$$;
revoke all on function public.brain_access() from public, anon;
grant execute on function public.brain_access() to authenticated;

create or replace function public.enqueue_brain_investigation(p_key uuid, p_kind text, p_request jsonb, p_title text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); jid uuid; old_request jsonb;
begin
  if uid is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from brain_operators where user_id = uid) then raise exception 'Deep geological investigation is not enabled for this account'; end if;
  if p_kind not in ('well','field','discover','prospect') or jsonb_typeof(p_request) <> 'object' or length(p_request::text) > 6000
    or length(coalesce(p_title, '')) not between 1 and 200 then raise exception 'Invalid investigation request'; end if;
  perform pg_advisory_xact_lock(hashtextextended('brain:' || uid::text, 0));
  select id, request_json into jid, old_request from brain_investigations where user_id = uid and request_key = p_key;
  if jid is not null then
    if old_request <> p_request then raise exception 'Request key already used for a different investigation'; end if;
    return jid;
  end if;
  if (select count(*) from brain_investigations where user_id = uid and status in ('queued','running')) >= 1 then
    raise exception 'An investigation is already in progress; wait for it to finish'; end if;
  if (select count(*) from brain_investigations where user_id = uid and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'Daily limit reached: ten investigations per 24 hours'; end if;
  insert into brain_investigations (user_id, request_key, kind, request_json, title) values (uid, p_key, p_kind, p_request, p_title) returning id into jid;
  return jid;
end $$;
revoke all on function public.enqueue_brain_investigation(uuid, text, jsonb, text) from public, anon;
grant execute on function public.enqueue_brain_investigation(uuid, text, jsonb, text) to authenticated;

-- One run at a time per worker poll. A run whose lease expired is resumed once with the budget it has left;
-- after two attempts, or with under $0.50 left, it fails rather than spend again.
create or replace function public.claim_brain_investigation() returns setof public.brain_investigations
language plpgsql security definer set search_path = public, pg_temp as $$
declare jid uuid;
begin
  update brain_investigations set status = 'failed', stage = 'Investigation interrupted',
      error_summary = coalesce(error_summary, 'The worker stopped responding and the retry limit or budget was reached; partial results are kept.'),
      claim_token = null, lease_until = null, finished_at = now(), updated_at = now()
    where status = 'running' and lease_until < now() and (attempts >= 2 or max_usd - cost_usd < 0.5);
  select id into jid from brain_investigations
    where (status = 'queued' or (status = 'running' and lease_until < now())) and attempts < 2 and max_usd - cost_usd >= 0.5
    order by created_at for update skip locked limit 1;
  if jid is null then return; end if;
  return query update brain_investigations set status = 'running', claim_token = gen_random_uuid(), lease_until = now() + interval '10 minutes',
      attempts = attempts + 1, stage = 'Starting the investigation', started_at = coalesce(started_at, now()), error_summary = null, updated_at = now()
    where id = jid returning *;
end $$;
revoke all on function public.claim_brain_investigation() from public, anon, authenticated;
grant execute on function public.claim_brain_investigation() to service_role;

create or replace function public.finish_brain_investigation(p_id uuid, p_token uuid, p_outcome text, p_result jsonb, p_audit text, p_documents jsonb, p_cost numeric, p_turns integer, p_model text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_outcome not in ('concluded','no_finding','refused','turn_limit','truncated','model_error') or jsonb_typeof(p_result) <> 'object' or jsonb_typeof(p_documents) <> 'array' then
    raise exception 'Invalid investigation result'; end if;
  update brain_investigations set status = case when p_outcome = 'concluded' then 'complete' else 'failed' end,
      stage = case when p_outcome = 'concluded' then 'Investigation complete; review the evidence and limitations' else 'Investigation ended without an accepted finding; the audit is kept' end,
      outcome = p_outcome, result_json = p_result, audit_md = p_audit, documents_json = p_documents, cost_usd = p_cost, turns = p_turns, model = p_model,
      claim_token = null, lease_until = null, finished_at = now(), updated_at = now()
    where id = p_id and claim_token = p_token and status = 'running';
  return found;
end $$;
revoke all on function public.finish_brain_investigation(uuid, uuid, text, jsonb, text, jsonb, numeric, integer, text) from public, anon, authenticated;
grant execute on function public.finish_brain_investigation(uuid, uuid, text, jsonb, text, jsonb, numeric, integer, text) to service_role;

-- Retrieved documents (filings, log scans, header images), stored per owner and investigation.
insert into storage.buckets (id, name, public) values ('brain-documents', 'brain-documents', false) on conflict (id) do nothing;
drop policy if exists "brain documents owner select" on storage.objects;
create policy "brain documents owner select" on storage.objects for select to authenticated
  using (bucket_id = 'brain-documents' and (storage.foldername(name))[1] = auth.uid()::text);
