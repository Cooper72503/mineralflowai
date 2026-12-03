-- Discovery campaigns: a plain-language request ("find overlooked conventional oil opportunities in Fisher County")
-- parsed into a campaign spec, screened by the worker in stages, and ranked rock first.
--
--  stage 0  deterministic candidates from the TRRC bulk store (no TRRC query apps, no downloads, no model)
--  stage 1  formation profile and rock-first assessment per candidate (no model)
--  stage 2  deep investigations of the strongest candidates, one at a time, as ordinary Brain investigations
--           (brain_investigations) owned by the campaign's owner, under every rule of 045/047: operators only, one
--           active investigation, ten per 24 hours, at most $5 each; the campaign's budget is $5 per deep investigation
--  stage 3  candidates updated from the investigations' conclusions and ranked again
--
-- Campaigns and candidates are readable only by their owner. Only the worker (service role) writes them, through the
-- claim token of the campaign it holds. Written for WS-D; not applied.

create table if not exists public.discovery_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_key uuid not null,
  query text not null check (length(query) between 1 and 2000),
  spec_json jsonb not null check (jsonb_typeof(spec_json) = 'object'),
  status text not null default 'queued' check (status in ('queued','running','waiting','complete','failed')),
  phase text not null default 'screen' check (phase in ('screen','deep','rank','done')),
  stage text not null default 'Queued for screening',
  progress_json jsonb not null default '[]'::jsonb check (jsonb_typeof(progress_json) = 'array'),
  -- Stage summaries (counts, runtime, limitations, datasets); the candidates are rows below.
  stage0_json jsonb,
  stage1_json jsonb,
  deep_planned integer not null default 0 check (deep_planned between 0 and 5),
  deep_done integer not null default 0 check (deep_done >= 0),
  budget_usd numeric(6,2) not null default 0 check (budget_usd >= 0 and budget_usd <= 25),
  spent_usd numeric(10,4) not null default 0 check (spent_usd >= 0),
  notes_json jsonb not null default '[]'::jsonb check (jsonb_typeof(notes_json) = 'array'),
  error_summary text,
  claim_token uuid,
  lease_until timestamptz,
  next_check_at timestamptz,
  attempts integer not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, request_key)
);
alter table public.discovery_campaigns enable row level security;
drop policy if exists discovery_campaign_owner_read on public.discovery_campaigns;
create policy discovery_campaign_owner_read on public.discovery_campaigns for select to authenticated using (user_id = auth.uid());
revoke all on public.discovery_campaigns from anon, authenticated;
grant select on public.discovery_campaigns to authenticated;
grant all on public.discovery_campaigns to service_role;
create index if not exists discovery_campaign_queue on public.discovery_campaigns (status, next_check_at, created_at);
create index if not exists discovery_campaign_owner_recent on public.discovery_campaigns (user_id, created_at desc);

create table if not exists public.discovery_candidates (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.discovery_campaigns(id) on delete cascade,
  -- The campaign's owner, repeated so the read policy needs no join.
  user_id uuid not null references auth.users(id) on delete cascade,
  candidate_key text not null check (length(candidate_key) between 1 and 300),
  rank integer not null check (rank >= 1),
  opportunity_type text not null check (opportunity_type in ('bypassed_pay','untested_formation','residual_oil_zone','secondary_tertiary_recovery','plugged_redevelopment','marginal_optimization','reservoir_extension','infill')),
  formation text,
  classification text not null check (classification in ('supported_opportunity','research_lead','rejected')),
  rock_tier text not null check (rock_tier in ('R1_measured_subject','R2_measured_offsets','R3_hydrocarbons_no_rock','R4_regional_only','R5_none')),
  cost_tier text not null check (cost_tier in ('C1_recomplete_open_wellbore','C2_reenter_plugged_wellbore','C3_new_vertical','C4_new_horizontal','C_unknown')),
  economics_status text not null check (economics_status in ('assessed','not_assessable')),
  subject_json jsonb not null check (jsonb_typeof(subject_json) = 'object'),
  candidate_json jsonb not null check (jsonb_typeof(candidate_json) = 'object'),
  investigation_id uuid references public.brain_investigations(id) on delete set null,
  deep_status text not null default 'none' check (deep_status in ('none','queued','running','complete','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, candidate_key)
);
alter table public.discovery_candidates enable row level security;
drop policy if exists discovery_candidate_owner_read on public.discovery_candidates;
create policy discovery_candidate_owner_read on public.discovery_candidates for select to authenticated using (user_id = auth.uid());
revoke all on public.discovery_candidates from anon, authenticated;
grant select on public.discovery_candidates to authenticated;
grant all on public.discovery_candidates to service_role;
create index if not exists discovery_candidate_rank on public.discovery_candidates (campaign_id, rank);
create index if not exists discovery_candidate_investigation on public.discovery_candidates (investigation_id) where investigation_id is not null;

-- Queue a campaign for the signed-in user. Brain operators only (stage 2 spends on their behalf); one active campaign
-- per user; the budget is $5 per deep investigation, at most five; idempotent on the request key.
create or replace function public.enqueue_discovery_campaign(p_key uuid, p_query text, p_spec jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); jid uuid; old_spec jsonb; deep integer; cands integer; budget numeric;
begin
  if uid is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from brain_operators where user_id = uid) then raise exception 'Discovery campaigns are not enabled for this account'; end if;
  if jsonb_typeof(p_spec) <> 'object' or length(p_spec::text) > 20000 or length(coalesce(p_query, '')) not between 1 and 2000
    or jsonb_typeof(p_spec->'area') <> 'object' or jsonb_typeof(p_spec->'opportunityTypes') <> 'array' or jsonb_array_length(p_spec->'opportunityTypes') = 0
    or jsonb_typeof(p_spec->'limits') <> 'object' then raise exception 'Invalid campaign request'; end if;
  begin
    deep := (p_spec->'limits'->>'deepInvestigations')::integer;
    cands := (p_spec->'limits'->>'candidates')::integer;
    budget := (p_spec->'limits'->>'budgetUsd')::numeric;
  exception when others then raise exception 'Invalid campaign request';
  end;
  if deep is null or deep not between 0 and 5 or cands is null or cands not between 1 and 100
    or budget is null or budget <> deep * 5 then raise exception 'Invalid campaign limits'; end if;
  perform pg_advisory_xact_lock(hashtextextended('discovery:' || uid::text, 0));
  select id, spec_json into jid, old_spec from discovery_campaigns where user_id = uid and request_key = p_key;
  if jid is not null then
    if old_spec <> p_spec then raise exception 'Request key already used for a different campaign'; end if;
    return jid;
  end if;
  if (select count(*) from discovery_campaigns where user_id = uid and status in ('queued','running','waiting')) >= 1 then
    raise exception 'A campaign is already in progress; wait for it to finish'; end if;
  insert into discovery_campaigns (user_id, request_key, query, spec_json, deep_planned, budget_usd)
    values (uid, p_key, p_query, p_spec, deep, deep * 5) returning id into jid;
  return jid;
end $$;
revoke all on function public.enqueue_discovery_campaign(uuid, text, jsonb) from public, anon;
grant execute on function public.enqueue_discovery_campaign(uuid, text, jsonb) to authenticated;

-- The worker takes one campaign step at a time: a queued campaign, a waiting one whose next check is due, or a running
-- one whose lease expired (a crash; counted, and failed after three).
create or replace function public.claim_discovery_campaign() returns setof public.discovery_campaigns
language plpgsql security definer set search_path = public, pg_temp as $$
declare jid uuid;
begin
  update discovery_campaigns set status = 'failed', stage = 'Campaign interrupted',
      error_summary = coalesce(error_summary, 'The worker stopped responding three times; the stages completed so far are kept.'),
      claim_token = null, lease_until = null, finished_at = now(), updated_at = now()
    where status = 'running' and lease_until < now() and attempts >= 3;
  select id into jid from discovery_campaigns
    where status = 'queued' or (status = 'waiting' and coalesce(next_check_at, now()) <= now()) or (status = 'running' and lease_until < now())
    order by coalesce(next_check_at, created_at) for update skip locked limit 1;
  if jid is null then return; end if;
  return query update discovery_campaigns set
      attempts = case when status = 'running' then attempts + 1 else attempts end,
      status = 'running', claim_token = gen_random_uuid(), lease_until = now() + interval '15 minutes',
      started_at = coalesce(started_at, now()), updated_at = now()
    where id = jid returning *;
end $$;
revoke all on function public.claim_discovery_campaign() from public, anon, authenticated;
grant execute on function public.claim_discovery_campaign() to service_role;

-- Stage 2: queue one deep investigation for a campaign's candidate, as the campaign's owner, under 045/047's rules.
-- Returns 'queued' with the investigation, 'busy' when the owner already has an investigation queued or running,
-- 'daily_limit' with the time the 24-hour window next allows one, or 'not_operator'.
create or replace function public.enqueue_campaign_investigation(p_campaign uuid, p_token uuid, p_candidate uuid, p_kind text, p_request jsonb, p_title text, p_max_usd numeric)
returns table (outcome text, investigation_id uuid, retry_at timestamptz)
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid; jid uuid; k uuid;
begin
  select user_id into uid from discovery_campaigns where id = p_campaign and claim_token = p_token and status = 'running';
  if uid is null then raise exception 'Campaign claim lost'; end if;
  if not exists (select 1 from discovery_candidates where id = p_candidate and campaign_id = p_campaign and investigation_id is null) then
    raise exception 'Candidate not in this campaign or already investigated'; end if;
  if p_kind not in ('api','location','field') or jsonb_typeof(p_request) <> 'object' or length(p_request::text) > 6000
    or coalesce(p_request->>'kind', '') <> p_kind or length(coalesce(p_title, '')) not between 1 and 200
    or p_max_usd is null or p_max_usd < 0.5 or p_max_usd > 5 then raise exception 'Invalid investigation request'; end if;
  if not exists (select 1 from brain_operators where user_id = uid) then return query select 'not_operator'::text, null::uuid, null::timestamptz; return; end if;
  -- The same lock enqueue_brain_investigation takes, so the one-active and daily rules hold across both.
  perform pg_advisory_xact_lock(hashtextextended('brain:' || uid::text, 0));
  if exists (select 1 from brain_investigations where user_id = uid and status in ('queued','running')) then
    return query select 'busy'::text, null::uuid, null::timestamptz; return; end if;
  if (select count(*) from brain_investigations where user_id = uid and created_at > now() - interval '24 hours') >= 10 then
    return query select 'daily_limit'::text, null::uuid,
      (select min(created_at) + interval '24 hours' from (select created_at from brain_investigations where user_id = uid and created_at > now() - interval '24 hours' order by created_at desc limit 10) w);
    return;
  end if;
  k := md5('discovery:' || p_campaign::text || ':' || p_candidate::text)::uuid;
  insert into brain_investigations (user_id, request_key, kind, request_json, title, max_usd)
    values (uid, k, p_kind, p_request, p_title, round(p_max_usd, 2)) returning id into jid;
  update discovery_candidates set investigation_id = jid, deep_status = 'queued', updated_at = now() where id = p_candidate;
  return query select 'queued'::text, jid, null::timestamptz;
end $$;
revoke all on function public.enqueue_campaign_investigation(uuid, uuid, uuid, text, jsonb, text, numeric) from public, anon, authenticated;
grant execute on function public.enqueue_campaign_investigation(uuid, uuid, uuid, text, jsonb, text, numeric) to service_role;

-- Release the claim until the next check (stage 2 waiting on an investigation), or finish the campaign.
create or replace function public.finish_discovery_campaign(p_id uuid, p_token uuid, p_status text, p_stage text, p_next_check timestamptz) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_status not in ('waiting','complete','failed') or length(coalesce(p_stage, '')) not between 1 and 500
    or (p_status = 'waiting' and p_next_check is null) then raise exception 'Invalid campaign step'; end if;
  update discovery_campaigns set status = p_status, stage = p_stage, next_check_at = case when p_status = 'waiting' then p_next_check else null end,
      claim_token = null, lease_until = null, finished_at = case when p_status = 'waiting' then null else now() end, updated_at = now()
    where id = p_id and claim_token = p_token and status = 'running';
  return found;
end $$;
revoke all on function public.finish_discovery_campaign(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.finish_discovery_campaign(uuid, uuid, text, text, timestamptz) to service_role;
