-- ===========================================================================
--  Bsky Tools — esquema de base de datos (Supabase / Postgres)  ·  v2 (todo)
-- ===========================================================================
--  bots         → cada cuenta que da likes (un "robot"), con ritmo + reglas.
--  targets      → cuentas cuyos seguidores reciben like, en cola por robot.
--  likes        → un registro por like (memoria + analítica + follow-back).
--  exclusions   → DIDs/handles que nunca likear (por robot o globales).
--  suggestions  → objetivos "parecidos" propuestos (lookalikes).
--  runs         → historial de ejecuciones.
--  bot_daily    → foto diaria (seguidores, likes, follow-backs) para series.
--
--  Seguridad: cada fila tiene owner = usuario de Supabase Auth + RLS.
--  El robot usa la service key (salta RLS) y rellena owner.
--  Las contraseñas de Bluesky NO se guardan aquí (van en Secrets de GitHub).
-- ===========================================================================

-- ---- bots -----------------------------------------------------------------
create table if not exists bots (
  id           uuid primary key default gen_random_uuid(),
  owner        uuid not null references auth.users(id) on delete cascade,
  handle       text not null,
  did          text,
  display_name text,
  avatar       text,
  enabled      boolean not null default true,

  -- ritmo: rango de likes + frecuencia con jitter + pausa aleatoria
  likes_per_run_min int not null default 40,
  likes_per_run_max int not null default 50,
  interval_minutes  int not null default 60,
  jitter_minutes    int not null default 15,
  pause_min_sec     int not null default 3,
  pause_max_sec     int not null default 8,
  max_scan_per_run  int not null default 400,

  -- 🎯 relevancia: si require_keyword, solo likea si la bio/post contiene
  -- ALGUNA de estas palabras (lista larga permitida)
  keywords        text[] not null default '{}',
  require_keyword boolean not null default false,

  -- 🧹 calidad del gasto
  skip_if_follows  boolean not null default true,   -- saltar a quien ya te sigue
  skip_dead_days   int     not null default 0,      -- saltar si no postea hace N días (0=off)
  skip_low_quality boolean not null default false,  -- saltar sin avatar / 0 posts

  -- 🛡️ seguridad / control fino
  daily_cap        int,                              -- tope de likes al día (null=sin tope)
  active_hour_start int,                             -- ventana horaria (0-23, null=siempre)
  active_hour_end   int,
  tz_offset_min     int not null default 0,          -- offset del usuario para la ventana
  warmup_days      int not null default 0,           -- arranque suave en N días
  warmup_start_at  timestamptz,
  auto_priority    boolean not null default true,    -- 🧠 dar más presupuesto a lo que convierte
  no_overlap       boolean not null default true,    -- no likear a quien ya likeó otro robot tuyo
  dry_run          boolean not null default true,    -- 🧪 simulación: decide pero NO da el like
  action_mode      text not null default 'like',     -- 'like' o 'follow': misma cola de objetivos, distinta acción

  -- planificación + métricas propias
  last_run_at           timestamptz,
  next_due_at           timestamptz,
  run_requested_at      timestamptz,                  -- "Ejecutar ahora" (lo pone el panel)
  last_followback_at    timestamptz,
  followers_count       int,
  followers_count_at    timestamptz,
  created_at            timestamptz not null default now(),
  unique (owner, handle)
);

-- ---- targets --------------------------------------------------------------
create table if not exists targets (
  id              uuid primary key default gen_random_uuid(),
  owner           uuid not null references auth.users(id) on delete cascade,
  bot_id          uuid not null references bots(id) on delete cascade,
  handle          text not null,
  display_name    text,
  avatar          text,
  followers_count int default 0,
  priority        int not null default 0,        -- orden en la cola (auto_priority lo ajusta)
  status          text not null default 'active',-- active | paused | done
  cursor          text,
  liked           int not null default 0,
  handled         int not null default 0,
  rescan_at       timestamptz,
  created_at      timestamptz not null default now(),
  unique (bot_id, handle)
);
create index if not exists targets_bot on targets (bot_id, priority);

-- ---- likes (memoria + analítica) ------------------------------------------
create table if not exists likes (
  id            bigint generated always as identity primary key,
  owner         uuid not null references auth.users(id) on delete cascade,
  bot_id        uuid not null references bots(id) on delete cascade,
  target_id     uuid references targets(id) on delete set null,
  subject_did   text not null,
  subject_handle text,
  post_uri      text,
  created_at    timestamptz not null default now(),
  followed_back            boolean,
  followed_back_checked_at timestamptz,
  unfollowed               boolean default false,
  unique (bot_id, subject_did)
);
create index if not exists likes_bot_time on likes (bot_id, created_at);
create index if not exists likes_target on likes (target_id);
create index if not exists likes_followback on likes (bot_id, followed_back);
create index if not exists likes_owner_subject on likes (owner, subject_did);

-- ---- follows (memoria + analítica del modo "seguir") -----------------------
-- Misma forma que `likes`, para bots con action_mode = 'follow'. follow_uri
-- es el AT-URI del registro de follow (hace falta para poder dejar de
-- seguir más tarde con com.atproto.repo.deleteRecord).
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

-- ---- exclusions (no likear nunca) -----------------------------------------
create table if not exists exclusions (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null references auth.users(id) on delete cascade,
  bot_id     uuid references bots(id) on delete cascade,   -- null = vale para todos tus robots
  did        text,
  handle     text,
  reason     text,
  created_at timestamptz not null default now()
);
create index if not exists exclusions_owner on exclusions (owner);

-- ---- suggestions (lookalikes) ---------------------------------------------
create table if not exists suggestions (
  id            uuid primary key default gen_random_uuid(),
  owner         uuid not null references auth.users(id) on delete cascade,
  bot_id        uuid references bots(id) on delete cascade,
  handle        text not null,
  display_name  text,
  avatar        text,
  followers_count int,
  score         numeric,                         -- cuántos de tus buenos objetivos la siguen
  source        text,                            -- de qué objetivo salió
  status        text not null default 'new',     -- new | added | dismissed
  created_at    timestamptz not null default now(),
  unique (owner, handle)
);

-- ---- runs (historial) -----------------------------------------------------
create table if not exists runs (
  id          bigint generated always as identity primary key,
  owner       uuid not null references auth.users(id) on delete cascade,
  bot_id      uuid references bots(id) on delete cascade,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  liked       int default 0,
  already     int default 0,
  no_post     int default 0,
  skipped_rule int default 0,                    -- saltados por relevancia/calidad
  scanned     int default 0,
  budget      int,
  trigger     text                               -- 'schedule' | 'manual'
);
create index if not exists runs_bot_time on runs (bot_id, started_at desc);

-- ---- bot_daily (series temporales) ----------------------------------------
create table if not exists bot_daily (
  owner           uuid not null references auth.users(id) on delete cascade,
  bot_id          uuid not null references bots(id) on delete cascade,
  day             date not null,
  followers_count int,
  likes_given     int default 0,
  follow_backs    int default 0,
  primary key (bot_id, day)
);

-- ===========================================================================
--  Row Level Security: cada usuario solo ve/edita lo suyo
-- ===========================================================================
do $$
declare t text;
begin
  foreach t in array array['bots','targets','likes','follows','exclusions','suggestions','runs','bot_daily'] loop
    execute format('alter table %I enable row level security', t);
    execute format($f$create policy "own_all_%1$s" on %1$s using (owner = auth.uid()) with check (owner = auth.uid())$f$, t);
  end loop;
end $$;

-- ===========================================================================
--  Vistas de analítica para el panel
-- ===========================================================================

-- Conversión por objetivo: de la gente que likeamos, % que ya te sigue.
create or replace view target_conversion as
select
  t.id as target_id, t.bot_id, t.handle, t.display_name, t.owner,
  count(l.*)                                                          as likes_dados,
  count(l.*) filter (where l.followed_back)                          as follow_backs,
  round(100.0 * count(l.*) filter (where l.followed_back)
        / nullif(count(l.*) filter (where l.followed_back_checked_at is not null), 0), 1) as follow_back_pct
from targets t
left join likes l on l.target_id = t.id
group by t.id, t.bot_id, t.handle, t.display_name, t.owner;

-- Resumen por robot.
create or replace view bot_summary as
select
  b.id as bot_id, b.handle, b.owner,
  count(l.*)                                                          as likes_totales,
  count(l.*) filter (where l.created_at > now() - interval '24 hours') as likes_24h,
  count(l.*) filter (where l.created_at::date = current_date)         as likes_hoy,
  count(l.*) filter (where l.followed_back)                          as follow_backs,
  round(100.0 * count(l.*) filter (where l.followed_back)
        / nullif(count(l.*) filter (where l.followed_back_checked_at is not null), 0), 1) as follow_back_pct
from bots b
left join likes l on l.bot_id = b.id
group by b.id, b.handle, b.owner;

-- Las vistas respetan RLS del usuario que consulta (no exponen filas de otros).
alter view target_conversion set (security_invoker = on);
alter view bot_summary set (security_invoker = on);
grant select on target_conversion, bot_summary to anon, authenticated;
