-- Migración: modo "seguir" (además de "dar like") — ejecutar UNA VEZ en el
-- SQL Editor de Supabase del proyecto hqjoumdhrolxiecgnlib.
-- Ver supabase/schema.sql para el esquema completo ya actualizado.

alter table bots add column if not exists action_mode text not null default 'like';

create table if not exists follows (
  id            bigint generated always as identity primary key,
  owner         uuid not null references auth.users(id) on delete cascade,
  bot_id        uuid not null references bots(id) on delete cascade,
  target_id     uuid references targets(id) on delete set null,
  subject_did   text not null,
  subject_handle text,
  follow_uri    text,
  created_at    timestamptz not null default now(),
  followed_back            boolean,
  followed_back_checked_at timestamptz,
  unique (bot_id, subject_did)
);
create index if not exists follows_bot_time on follows (bot_id, created_at);
create index if not exists follows_target on follows (target_id);
create index if not exists follows_followback on follows (bot_id, followed_back);

alter table follows enable row level security;
create policy "own_all_follows" on follows using (owner = auth.uid()) with check (owner = auth.uid());
