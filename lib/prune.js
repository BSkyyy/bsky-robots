// lib/prune.js
// Deja de seguir a quien no te sigue de vuelta. Independiente del motor de
// likes/follows (lib/robot.js): no usa objetivos, cola ni Supabase — solo
// lee tu propia lista de follows y la cruza con quién te sigue a ti. Pensado
// para correr en el navegador (pestaña "🧹 Limpieza" del panel), un click y
// se ve en vivo.

import { createSession, getProfilesAuth, iterateMyFollows, unfollowAccount } from './bsky.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// `cred` = { handle, appPassword, service? }. pauseMinSec/pauseMaxSec: pausa
// ALEATORIA entre cada unfollow (nunca fija) — igual que el motor de likes/
// follows, para que el patrón de tráfico no parezca un script.
export async function pruneNonFollowers(cred, {
  onLog = () => {}, shouldStop = () => false, dryRun = true,
  pauseMinSec = 5, pauseMaxSec = 12,
} = {}) {
  const log = onLog;
  log(`🔑 @${cred.handle}: iniciando sesión…`);
  const session = await createSession({ identifier: cred.handle, password: cred.appPassword, service: cred.service });

  log('📋 leyendo a quién sigues…');
  const follows = [];
  for await (const f of iterateMyFollows(session)) {
    if (shouldStop()) break;
    follows.push(f);
  }
  log(`👥 sigues a ${follows.length} cuentas. Comprobando quién te sigue de vuelta…`);

  const result = { total: follows.length, unfollowed: 0, kept: 0, errors: 0 };
  for (const batch of chunk(follows, 25)) {
    if (shouldStop()) break;
    let profiles = [];
    try { profiles = await getProfilesAuth(session, batch.map((f) => f.subjectDid)); }
    catch (e) { log(`  perfiles: ${e.message}`); continue; }
    const byDid = new Map(profiles.map((p) => [p.did, p]));

    for (const f of batch) {
      if (shouldStop()) break;
      const p = byDid.get(f.subjectDid);
      if (!p) continue; // cuenta borrada/inaccesible: mejor no tocar

      if (p.viewer?.followedBy) { result.kept++; continue; } // te sigue de vuelta

      if (!dryRun) {
        try { await unfollowAccount(session, f.uri); }
        catch (e) { log(`  ⚠️ @${p.handle}: ${e.message}`); result.errors++; continue; }
      }
      result.unfollowed++;
      log(`  ${dryRun ? '🧪 dejaría de seguir a' : '👋 dejaste de seguir a'} @${p.handle}`);
      if (!dryRun) await sleep(Math.round((pauseMinSec + Math.random() * (pauseMaxSec - pauseMinSec)) * 1000));
    }
  }

  log(`📊 ${result.unfollowed} ${dryRun ? 'a quitar' : 'quitados'} · ${result.kept} mutuos (se quedan) · ${result.errors} errores`);
  return result;
}
