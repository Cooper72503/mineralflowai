-- Discovery campaigns: screening progress, so an interrupted screen resumes instead of starting again.
--
-- Stage 0's candidates are saved once stage 0 finishes (discovery_campaigns.screen_json), and stage 1 saves each batch
-- of profiled subjects as it finishes (discovery_screen_batches: the batch's subjects and their assessed candidates,
-- without formation profiles, as discovery_candidates stores them). When a worker restarts or loses the lease, the
-- next claim of the campaign reads them and profiles only the subjects not yet done; the ranking over all of them is
-- the same as an uninterrupted screen's. Both are deleted once the ranked candidates are stored.
--
-- The worker sets attempts back to 0 whenever it saves progress, so claim_discovery_campaign's three-attempt limit
-- (049) counts interruptions without progress: a deterministic failure still stops after three tries, while worker
-- deploys during a long screen no longer fail it.
--
-- Written for the performance work of 2026-12-03 (lib/intelligence/discovery/campaign.ts, job.ts); not applied.
-- Only the worker (service role) reads or writes these.

alter table public.discovery_campaigns add column if not exists screen_json jsonb
  check (screen_json is null or jsonb_typeof(screen_json) = 'object');

create table if not exists public.discovery_screen_batches (
  campaign_id uuid not null references public.discovery_campaigns(id) on delete cascade,
  batch integer not null check (batch >= 0),
  subject_keys jsonb not null check (jsonb_typeof(subject_keys) = 'array'),
  candidates_json jsonb not null check (jsonb_typeof(candidates_json) = 'array'),
  profiles_built integer not null default 0 check (profiles_built >= 0),
  profiles_failed integer not null default 0 check (profiles_failed >= 0),
  runtime_ms integer not null default 0 check (runtime_ms >= 0),
  created_at timestamptz not null default now(),
  primary key (campaign_id, batch)
);
alter table public.discovery_screen_batches enable row level security;
revoke all on public.discovery_screen_batches from anon, authenticated;
grant all on public.discovery_screen_batches to service_role;
