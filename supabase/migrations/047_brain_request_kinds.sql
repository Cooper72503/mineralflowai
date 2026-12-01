-- Brain investigations of a subject named by what the requester has — an API number, an RRC lease (district + lease
-- number, oil or gas) or a location (latitude, longitude, radius) — each with a free-text objective. Widens the allowed
-- kinds on the table and in enqueue_brain_investigation; every other rule of 045 (operators only, one active run,
-- ten per day, 6,000-character request, idempotent request key) is unchanged.

alter table public.brain_investigations drop constraint if exists brain_investigations_kind_check;
alter table public.brain_investigations add constraint brain_investigations_kind_check
  check (kind in ('well','field','discover','prospect','api','lease','location'));

create or replace function public.enqueue_brain_investigation(p_key uuid, p_kind text, p_request jsonb, p_title text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); jid uuid; old_request jsonb;
begin
  if uid is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from brain_operators where user_id = uid) then raise exception 'Deep geological investigation is not enabled for this account'; end if;
  if p_kind not in ('well','field','discover','prospect','api','lease','location') or jsonb_typeof(p_request) <> 'object' or length(p_request::text) > 6000
    or coalesce(p_request->>'kind', '') <> p_kind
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
