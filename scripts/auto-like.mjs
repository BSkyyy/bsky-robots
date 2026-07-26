// scripts/auto-like.mjs
// Glue de Node para GitHub Actions: lee los Secrets, arma el cliente de
// Supabase con la service key (salta RLS) y ejecuta cada robot que le toque
// con lib/robot.js — el mismo motor que usa el panel en "modo local"
// (navegador), para que la lógica nunca diverja entre los dos sitios donde
// puede correr.
//
// Entorno (Secrets de GitHub):
//   SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_OWNER_ID
//   BSKY_ACCOUNTS  = JSON: [{"handle":"...","appPassword":"..."}]
//   FORCE=true     = ignora la cadencia (botón "Ejecutar ahora")
//   BSKY_SERVICE   = (opcional) https://bsky.social

import { processBot } from '../lib/robot.js';
import { supa } from '../lib/supa.js';

const {
  SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_OWNER_ID,
  BSKY_ACCOUNTS, BSKY_SERVICE, FORCE,
} = process.env;
const force = String(FORCE).toLowerCase() === 'true';

const log = (...a) => console.log(...a);
const fail = (m) => { console.error('❌ ' + m); process.exit(1); };

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) fail('Faltan SUPABASE_URL / SUPABASE_SERVICE_KEY.');
if (!SUPABASE_OWNER_ID) fail('Falta SUPABASE_OWNER_ID.');

const db = supa(SUPABASE_URL, SUPABASE_SERVICE_KEY);
const accounts = JSON.parse(BSKY_ACCOUNTS || '[]');
const credOf = (handle) => accounts.find((a) => a.handle.replace(/^@/, '').toLowerCase() === handle.replace(/^@/, '').toLowerCase());

(async () => {
  const bots = await db.select('bots', `owner=eq.${SUPABASE_OWNER_ID}&enabled=eq.true&select=*`);
  if (!bots.length) { log('Sin robots habilitados. Nada que hacer.'); return; }

  let any = false;
  for (const bot of bots) {
    const due = force || bot.run_requested_at || !bot.next_due_at || new Date(bot.next_due_at).getTime() <= Date.now();
    if (!due) { log(`⏳ @${bot.handle}: aún no toca.`); continue; }
    const cred = credOf(bot.handle);
    if (!cred) { log(`⚠️  @${bot.handle}: sin credenciales en BSKY_ACCOUNTS, lo salto.`); continue; }
    any = true;
    try { await processBot(bot, { ...cred, service: BSKY_SERVICE }, db, { force, onLog: log }); }
    catch (e) { log(`❌ @${bot.handle}: ${e.message}`); }
  }
  if (!any) log('Ningún robot tocaba esta vez.');
})().catch((e) => fail(e.message));
