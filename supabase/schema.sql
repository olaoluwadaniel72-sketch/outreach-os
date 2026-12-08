-- Outreach OS — Supabase Postgres Schema
-- Paste and run this once in Supabase Dashboard -> SQL Editor

create table if not exists public.leads (
  id bigint generated always as identity primary key,
  handle text unique not null,
  display_name text not null default '',
  profile_url text not null default '',
  account_type text not null default 'podcast',
  niche text not null default '',
  followers integer,
  posting_frequency text not null default '',
  bio text not null default '',
  recent_content_notes text not null default '',
  source text not null default 'manual',
  source_context text not null default '',
  person_group_id text,
  status text not null default 'new',
  is_outreach boolean not null default true,
  warmup_followed boolean not null default false,
  warmup_liked boolean not null default false,
  warmup_commented boolean not null default false,
  touch_stage integer not null default 0,
  first_contacted_at timestamptz,
  last_contacted_at timestamptz,
  next_followup_at date,
  draft_day0 text not null default '',
  draft_day3 text not null default '',
  draft_day7 text not null default '',
  draft_day14 text not null default '',
  ai_gap_analysis text not null default '',
  ai_fit_score integer,
  notes text not null default '',
  last_reply_snippet text not null default '',
  ig_thread_id text,
  owner_name text not null default 'Danny',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_leads_status on public.leads (status);
create index if not exists idx_leads_followup on public.leads (next_followup_at);
create index if not exists idx_leads_person_group on public.leads (person_group_id);
create index if not exists idx_leads_outreach on public.leads (is_outreach);
create index if not exists idx_leads_updated_at on public.leads (updated_at desc);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  lead_id bigint not null references public.leads(id) on delete cascade,
  direction text not null,
  touch_number integer,
  body text not null default '',
  sent_at timestamptz not null default now()
);

create index if not exists idx_messages_lead_id on public.messages (lead_id);
create index if not exists idx_messages_sent_at on public.messages (sent_at desc);

create table if not exists public.settings (
  key text primary key,
  value text not null default ''
);

-- Lock down all tables from public anon/client API access;
-- Express backend uses SUPABASE_SERVICE_ROLE_KEY behind TEAM_PASSCODE.
alter table public.leads enable row level security;
alter table public.messages enable row level security;
alter table public.settings enable row level security;

-- Explicitly grant server-side access to service_role (required on newer Supabase projects)
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.leads, public.messages, public.settings to service_role;
grant usage, select on all sequences in schema public to service_role;
