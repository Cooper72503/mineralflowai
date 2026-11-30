-- Digital logs (LAS) a user attaches to a deep geological investigation.
-- Private bucket; each user reads and writes only their own folder (brain-uploads/<user id>/<sha256>.las).
-- The worker reads attached files with the service role when the investigation runs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brain-uploads', 'brain-uploads', false, 26214400, array['text/plain', 'application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "brain uploads owner select" on storage.objects;
create policy "brain uploads owner select" on storage.objects for select to authenticated
  using (bucket_id = 'brain-uploads' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "brain uploads owner insert" on storage.objects;
create policy "brain uploads owner insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'brain-uploads' and (storage.foldername(name))[1] = auth.uid()::text and public.brain_access());

drop policy if exists "brain uploads owner delete" on storage.objects;
create policy "brain uploads owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'brain-uploads' and (storage.foldername(name))[1] = auth.uid()::text);
