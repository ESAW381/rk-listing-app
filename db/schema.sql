-- Rug & Kilim listing app schema. Plain Postgres: runs on Supabase or any Postgres 14+.
-- Safe to run repeatedly.

create table if not exists batches (
  id            bigserial primary key,
  header        text not null,
  shoot_date    date,
  photo_count   int,
  team          text,
  source_file   text,
  imported_by   text not null,
  imported_at   timestamptz not null default now()
);
-- one row per batch header: re-importing a doc updates the batch instead of duplicating it
create unique index if not exists batches_header_uq on batches(header);

create table if not exists skus (
  sku             text primary key,
  batch_id        bigint references batches(id) on delete set null,
  doc_index       int not null default 0,      -- position in the batch doc
  record          jsonb not null,          -- normalised SkuRecord
  thumbnail       bytea,                   -- reference photo embedded in the doc
  thumbnail_mime  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists skus_batch_idx on skus(batch_id);

-- Every SKU folder found in the Drive master folder (a SKU can appear in more than one shoot).
create table if not exists drive_index (
  sku           text not null,
  folder_id     text not null,
  path          text not null,
  shoot_folder  text not null,
  indexed_at    timestamptz not null default now(),
  primary key (sku, folder_id)
);

-- Photos/videos listed from the chosen SKU folder.
create table if not exists sku_media (
  sku         text primary key,
  folder_id   text not null,
  path        text not null,
  media       jsonb not null,
  checked_at  timestamptz not null default now()
);

-- VWJ: Josh confirms the price before anything uploads.
create table if not exists price_approvals (
  sku          text primary key,
  usd          numeric not null,
  doc_price    numeric,
  approved_by  text not null,
  approved_at  timestamptz not null default now(),
  note         text
);

-- A reviewer clears a blocking flag (e.g. a typo in dimensions) with a note.
create table if not exists flag_resolutions (
  sku          text not null,
  code         text not null,
  resolved_by  text not null,
  note         text not null default '',
  resolved_at  timestamptz not null default now(),
  primary key (sku, code)
);

-- Who uploaded the SKU to which platform. source = 'doc' (imported from the status line) or 'app'.
create table if not exists platform_status (
  sku          text not null,
  platform     text not null,
  status       text not null default 'uploaded',
  uploaded_by  text not null,
  uploaded_at  timestamptz,
  external_url text,
  source       text not null default 'app',
  primary key (sku, platform)
);

-- Reviewer edits to a generated listing field.
create table if not exists overrides (
  sku         text not null,
  platform    text not null,
  field_key   text not null,
  value       text not null,
  updated_by  text not null,
  updated_at  timestamptz not null default now(),
  primary key (sku, platform, field_key)
);

-- Append-only activity log.
create table if not exists events (
  id      bigserial primary key,
  sku     text,
  actor   text not null,
  action  text not null,
  detail  jsonb not null default '{}'::jsonb,
  at      timestamptz not null default now()
);
create index if not exists events_sku_idx on events(sku, at desc);

create table if not exists app_state (
  key    text primary key,
  value  jsonb not null
);

-- upgrades for databases created by earlier versions
alter table skus add column if not exists doc_index int not null default 0;

-- Marketplace API connections. `secret` is AES-256-GCM encrypted JSON (key derived from APP_SECRET);
-- `meta` holds non-secret settings (shop id, chosen shipping profile, ...).
create table if not exists connections (
  platform    text primary key,
  secret      bytea,
  meta        jsonb not null default '{}',
  updated_by  text not null,
  updated_at  timestamptz not null default now()
);

-- What the marketplace said when we uploaded through its API.
alter table platform_status add column if not exists external_id text;
alter table platform_status add column if not exists external_state text;

-- Upload queue for "Upload all": server jobs (Etsy, Amazon) run by the app; extension jobs (1stDibs, Chairish)
-- are claimed by the Chrome extension running in a VA's browser.
create table if not exists upload_jobs (
  id           bigserial primary key,
  sku          text not null references skus(sku) on delete cascade,
  platform     text not null,
  runner       text not null check (runner in ('server','extension')),
  status       text not null default 'queued' check (status in ('queued','running','needs_review','done','failed','cancelled')),
  message      text,
  url          text,
  attempts     int not null default 0,
  created_by   text not null,
  claimed_by   text,
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  finished_at  timestamptz
);
create unique index if not exists upload_jobs_one_active on upload_jobs (sku, platform) where status in ('queued','running','needs_review');
create index if not exists upload_jobs_queue on upload_jobs (runner, status, id);

-- Batch docs imported by Drive link remember the file, so "Refresh data" can re-check it for edits.
alter table batches add column if not exists source_drive_id text;
alter table batches add column if not exists checked_at timestamptz;

-- What the batch docs say is uploaded: a SKU's status line ("Chairish (S), Website (S), 1stDibs (S)").
-- first_seen = when the app first saw that mark (the doc has no dates). backfilled = marks already in the docs
-- when tracking began, so their date is only "before tracking started".
create table if not exists doc_uploads (
  sku         text not null,
  platform    text not null,
  member      text,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  removed_at  timestamptz,
  backfilled  boolean not null default false,
  primary key (sku, platform)
);
create index if not exists doc_uploads_first_seen on doc_uploads (first_seen);
insert into doc_uploads (sku, platform, member, first_seen, last_seen, backfilled)
  select s.sku, e->>'platform', e->>'member', s.created_at, now(), true
  from skus s, jsonb_array_elements(s.record->'statusHistory') e
  where e->>'platform' is not null
  on conflict (sku, platform) do nothing;
insert into app_state (key, value) values ('doc_uploads_since', jsonb_build_object('at', now())) on conflict (key) do nothing;
