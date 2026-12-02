-- TRRC statewide well-log catalog (from the Commission's monthly Well Log Lists) and
-- MineralFlow's library of acquired well-log files with their provenance.
--
-- trrc_well_log_lists: one row per published monthly list (URL, SHA-256, rows read, error).
-- trrc_well_logs:      one row per imaged log file TRRC lists (public record metadata).
-- log_library_files:      log files MineralFlow holds. owner_id null = a public record (e.g. a TRRC
--                      image retrieved by a person from the imaged-records portal, or bought through
--                      Energy-Depot), readable by every signed-in user; owner_id set = a private file
--                      (an operator's data), readable only by its owner.
-- Writes come only from the service role (catalog builder, importer, worker).

create table if not exists public.trrc_well_log_lists (
  url text primary key,
  month text not null,
  bytes integer,
  sha256 text,
  records integer not null default 0,
  skipped integer not null default 0,
  error text,
  catalog_built timestamptz not null
);

create table if not exists public.trrc_well_logs (
  id text primary key,                 -- TRRC's stored file name for the imaged log
  api10 text,
  district text,
  county text,
  county_code text,
  field_name text,
  field_number text,
  lease_number text,
  lease_name text,
  well_number text,
  operator text,
  operator_number text,
  permit_number text,
  survey text,
  section text,
  abstract text,
  block text,
  oil_gas_code text,
  top_ft real,
  bottom_ft real,
  total_depth_ft real,
  log_date date,                       -- date the log was run (TRRC "Document Date")
  scan_date date,
  image_mb real,
  description text,
  type_code smallint,
  type_label text,
  families text[] not null default '{}',
  format text not null,                -- las | tiff | pdf | other | unknown
  scales text[] not null default '{}',
  list_month text not null,            -- first monthly list that named it
  listed_in text[] not null default '{}',
  source_url text not null,
  source_sha256 text,
  source_file text,
  source_sheet text,
  source_row integer,
  catalog_built timestamptz not null
);
create index if not exists trrc_well_logs_api10 on public.trrc_well_logs (api10);
create index if not exists trrc_well_logs_county_code on public.trrc_well_logs (county_code);
create index if not exists trrc_well_logs_field on public.trrc_well_logs (upper(field_name) text_pattern_ops);
create index if not exists trrc_well_logs_families on public.trrc_well_logs using gin (families);
create index if not exists trrc_well_logs_las on public.trrc_well_logs (county_code) where format = 'las';

create table if not exists public.log_library_files (
  sha256 text primary key,
  name text not null,
  format text not null check (format in ('las', 'tiff', 'pdf', 'other')),
  bytes bigint not null,
  api10 text,
  catalog_id text,                     -- trrc_well_logs.id when the file is a TRRC imaged log (no FK: files may predate a catalog build)
  source_kind text not null check (source_kind in ('trrc_imaged_records_manual', 'energy_depot', 'trrc_records_request', 'operator', 'requester_upload', 'kgs', 'usgs', 'other')),
  source_detail jsonb not null,        -- who retrieved it, from where, when, under what terms, order or request numbers
  storage_path text not null,          -- object in the well-logs bucket
  owner_id uuid references auth.users (id) on delete cascade,
  acquired_at timestamptz not null default now()
);
create index if not exists log_library_files_api10 on public.log_library_files (api10);
create index if not exists log_library_files_catalog on public.log_library_files (catalog_id);

alter table public.trrc_well_log_lists enable row level security;
alter table public.trrc_well_logs enable row level security;
alter table public.log_library_files enable row level security;

drop policy if exists "well log lists read" on public.trrc_well_log_lists;
create policy "well log lists read" on public.trrc_well_log_lists for select to authenticated using (true);
drop policy if exists "well log catalog read" on public.trrc_well_logs;
create policy "well log catalog read" on public.trrc_well_logs for select to authenticated using (true);
drop policy if exists "log library read" on public.log_library_files;
create policy "log library read" on public.log_library_files for select to authenticated using (owner_id is null or owner_id = auth.uid());

insert into storage.buckets (id, name, public, file_size_limit)
values ('well-logs', 'well-logs', false, 262144000)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- public/<sha256>.<ext> for public records; <owner uid>/<sha256>.<ext> for private files.
drop policy if exists "well logs read" on storage.objects;
create policy "well logs read" on storage.objects for select to authenticated
  using (bucket_id = 'well-logs' and ((storage.foldername(name))[1] = 'public' or (storage.foldername(name))[1] = auth.uid()::text));
