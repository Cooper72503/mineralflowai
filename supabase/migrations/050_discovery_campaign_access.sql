-- Discovery campaigns are granted per account, not per deployment. A Brain operator may start campaigns only once
-- discovery_campaigns is set on their operator row; the deployment-wide DISCOVERY_CAMPAIGNS_ENABLED=false remains a
-- kill switch in the web app, and the worker processes campaigns only where its own DISCOVERY_CAMPAIGNS_ENABLED=true.
-- Granting is a service-role update (brain_operators is not readable or writable by users).

alter table public.brain_operators add column if not exists discovery_campaigns boolean not null default false;

-- Whether the signed-in user may start discovery campaigns.
create or replace function public.discovery_access() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from brain_operators where user_id = auth.uid() and discovery_campaigns);
$$;
revoke all on function public.discovery_access() from public, anon;
grant execute on function public.discovery_access() to authenticated;

-- Same as 049 except the access check: the operator row must carry the discovery grant.
create or replace function public.enqueue_discovery_campaign(p_key uuid, p_query text, p_spec jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); jid uuid; old_spec jsonb; deep integer; cands integer; budget numeric;
begin
  if uid is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from brain_operators where user_id = uid and discovery_campaigns) then raise exception 'Discovery campaigns are not enabled for this account'; end if;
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
