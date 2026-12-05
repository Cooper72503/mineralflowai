-- Stage 2 could never queue a deep investigation: enqueue_campaign_investigation (049) returns a column named
-- investigation_id, and PL/pgSQL could not tell that output column from discovery_candidates.investigation_id, which
-- the body reads and updates ("column reference investigation_id is ambiguous"). Found by production campaign
-- afcdf110 (Fisher County), the first to reach stage 2. Same function, with the conflict resolved to the table column
-- and the references qualified; no behaviour change otherwise.

create or replace function public.enqueue_campaign_investigation(p_campaign uuid, p_token uuid, p_candidate uuid, p_kind text, p_request jsonb, p_title text, p_max_usd numeric)
returns table (outcome text, investigation_id uuid, retry_at timestamptz)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare uid uuid; jid uuid; k uuid;
begin
  select user_id into uid from discovery_campaigns where id = p_campaign and claim_token = p_token and status = 'running';
  if uid is null then raise exception 'Campaign claim lost'; end if;
  if not exists (select 1 from discovery_candidates c where c.id = p_candidate and c.campaign_id = p_campaign and c.investigation_id is null) then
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
  update discovery_candidates c set investigation_id = jid, deep_status = 'queued', updated_at = now() where c.id = p_candidate;
  return query select 'queued'::text, jid, null::timestamptz;
end $$;
revoke all on function public.enqueue_campaign_investigation(uuid, uuid, uuid, text, jsonb, text, numeric) from public, anon, authenticated;
grant execute on function public.enqueue_campaign_investigation(uuid, uuid, uuid, text, jsonb, text, numeric) to service_role;
