-- ProjectHandoff structured-data store (Supabase / Postgres).
--
-- The application keeps its CSV-table engine but stores each table as one row
-- here instead of a file in Google Drive. Uploaded attachments and CSV
-- snapshots continue to live in the team's Drive folder.
--
-- Run this once in the Supabase SQL editor.

create table if not exists public.ph_files (
  path text primary key,
  content text not null default '',
  revision bigint not null default 1,
  updated_at timestamptz not null default now()
);

-- The backend uses the service-role key, which bypasses RLS. Enabling RLS
-- without policies means the anon/authenticated keys can never read team data.
alter table public.ph_files enable row level security;

-- Helpful for listing backups if you ever route them here.
create index if not exists ph_files_updated_at_idx on public.ph_files (updated_at desc);

-- Optional: keep a lightweight audit of writes (uncomment to enable).
-- create table if not exists public.ph_file_writes (
--   id bigserial primary key,
--   path text not null,
--   revision bigint not null,
--   written_at timestamptz not null default now()
-- );
