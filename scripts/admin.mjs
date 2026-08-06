// scripts/admin.mjs
// Utilidad de administración que corre DENTRO de GitHub Actions (donde viven
// los Secrets con la service key de Supabase). Sirve para diagnosticar por qué
// el robot no hace nada y para encender/apagar robots sin tener que entrar al
// panel. No imprime NUNCA credenciales: solo estado de negocio.
//
// Uso (workflow_dispatch → .github/workflows/admin.yml):
//   ACTION=status               → informe de robots, objetivos y últimos runs
//   ACTION=enable  BOT=handle   → enabled=true  (BOT vacío o "all" = todos)
//   ACTION=disable BOT=handle   → enabled=false
//   ACTION=due     BOT=handle   → borra next_due_at para que le toque ya

import { supa } from '../lib/supa.js';

const { SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_OWNER_ID, BSKY_ACCOUNTS } = process.env;
const ACTION = (process.env.ACTION || 'status').toLowerCase();
const BOT = (process.env.BOT || '').replace(/^@/, '').trim().toLowerCase();

const log = (...a) => console.log(...a);
const fail = (m) => { console.error('❌ ' + m); process.exit(1); };

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) fail('Faltan SUPABASE_URL / SUPABASE_SERVICE_KEY.');
if (!SUPABASE_OWNER_ID) fail('Falta SUPABASE_OWNER_ID.');

const db = supa(SUPABASE_URL, SUPABASE_SERVICE_KEY);
const known = (() => { try { return JSON.parse(BSKY_ACCOUNTS || '[]').map((a) => a.handle.replace(/^@/, '').toLowerCase()); } catch { return []; } })();
const when = (t) => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 16) + 'Z' : '—');
const matches = (bot) => !BOT || BOT === 'all' || bot.handle.replace(/^@/, '').toLowerCase() === BOT;

(async () => {
  const bots = await db.select('bots', `owner=eq.${SUPABASE_OWNER_ID}&select=*&order=handle.asc`);
  if (!bots.length) fail('No hay ningún robot creado para este owner.');

  if (ACTION === 'enable' || ACTION === 'disable') {
    const want = ACTION === 'enable';
    const targets = bots.filter(matches);
    if (!targets.length) fail(`Ningún robot coincide con "${BOT}".`);
    for (const b of targets) {
      const patch = { enabled: want };
      // Al encender, que le toque en la siguiente pasada del cron (si no, se
      // queda esperando a un next_due_at viejo o nulo).
      if (want) patch.next_due_at = null;
      await db.update('bots', patch, `id=eq.${b.id}`);
      log(`${want ? '✅ Encendido' : '⏸️  Apagado'} @${b.handle}`);
    }
  } else if (ACTION === 'due') {
    for (const b of bots.filter(matches)) {
      await db.update('bots', { next_due_at: null }, `id=eq.${b.id}`);
      log(`⏰ @${b.handle}: next_due_at borrado (le toca en la próxima pasada).`);
    }
  }

  // Informe (siempre, también después de encender/apagar)
  const fresh = await db.select('bots', `owner=eq.${SUPABASE_OWNER_ID}&select=*&order=handle.asc`);
  log('\n===== ROBOTS =====');
  for (const b of fresh) {
    const tg = await db.select('targets', `bot_id=eq.${b.id}&select=status`);
    const active = tg.filter((t) => t.status === 'active').length;
    const likes = await db.select('likes', `bot_id=eq.${b.id}&select=id&limit=1`).catch(() => []);
    log(`\n@${b.handle}  ${b.enabled ? '🟢 ENCENDIDO' : '🔴 APAGADO'}  ${b.dry_run ? '🧪 SIMULACIÓN' : '🚀 EN VIVO'}  modo=${b.action_mode}`);
    log(`  credenciales en BSKY_ACCOUNTS: ${known.includes(b.handle.replace(/^@/, '').toLowerCase()) ? 'sí' : 'NO ⚠️'}`);
    log(`  ritmo: ${b.likes_per_run_min}-${b.likes_per_run_max} por pasada · cada ${b.interval_minutes}m ±${b.jitter_minutes} · pausa ${b.pause_min_sec}-${b.pause_max_sec}s · scan ${b.max_scan_per_run}`);
    log(`  límites: tope diario=${b.daily_cap ?? 'sin tope'} · ventana=${b.active_hour_start ?? '—'}-${b.active_hour_end ?? '—'} (tz ${b.tz_offset_min}m) · warmup=${b.warmup_days}d desde ${when(b.warmup_start_at)}`);
    log(`  filtros: require_keyword=${b.require_keyword} (${b.keywords.length} palabras) · skip_if_follows=${b.skip_if_follows} · skip_dead_days=${b.skip_dead_days} · skip_low_quality=${b.skip_low_quality}`);
    log(`  objetivos: ${active} activos de ${tg.length} · último run ${when(b.last_run_at)} · próximo ${when(b.next_due_at)} · petición manual ${when(b.run_requested_at)}`);
    log(`  seguidores: ${b.followers_count ?? '—'} (medidos ${when(b.followers_count_at)}) · hay likes registrados: ${likes.length ? 'sí' : 'no'}`);
  }

  const runs = await db.select('runs', `owner=eq.${SUPABASE_OWNER_ID}&select=*&order=started_at.desc&limit=8`).catch(() => []);
  log('\n===== ÚLTIMAS EJECUCIONES =====');
  if (!runs.length) log('(ninguna registrada)');
  for (const r of runs) log(`  ${when(r.started_at)}  bot=${r.bot_id?.slice(0, 8)}  hechos=${r.liked ?? 0}  ya-estaban=${r.already ?? 0}  saltados=${r.skipped_rule ?? 0}  escaneados=${r.scanned ?? 0}  presupuesto=${r.budget ?? '—'}  (${r.trigger || '—'})`);
})().catch((e) => fail(e.message));
