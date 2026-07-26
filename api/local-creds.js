// api/local-creds.js — función serverless de Vercel (Node).
// Le da al panel la App Password de Bluesky de un robot para el "modo local",
// para que el usuario no tenga que teclearla en cada dispositivo. El valor
// real vive SOLO en una variable de entorno de Vercel (BSKY_ACCOUNTS, mismo
// formato que el Secret de GitHub) — nunca en el código ni en lo que se
// manda al navegador antes de esto.
//
// Autorización: se exige el token de sesión de Supabase del propio panel, y
// se comprueba que el handle pedido es uno de SUS robots consultando la
// tabla `bots` con ESE token (respeta RLS: solo ve sus propias filas) — así
// no hace falta guardar aquí ninguna service key ni ID de usuario a mano.

import { SUPABASE_URL, SUPABASE_ANON } from '../supabase-config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const handle = String(req.body?.handle || '').replace(/^@/, '').trim().toLowerCase();
  if (!token || !handle) return res.status(400).json({ error: 'faltan datos' });

  const check = await fetch(
    `${SUPABASE_URL}/rest/v1/bots?handle=eq.${encodeURIComponent(handle)}&select=id`,
    { headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${token}` } },
  );
  if (!check.ok) return res.status(401).json({ error: 'sesión inválida' });
  const rows = await check.json();
  if (!rows.length) return res.status(403).json({ error: 'no es uno de tus robots' });

  let accounts = [];
  try { accounts = JSON.parse(process.env.BSKY_ACCOUNTS || '[]'); } catch { /* ignora */ }
  const cred = accounts.find((a) => (a.handle || '').replace(/^@/, '').toLowerCase() === handle);
  if (!cred?.appPassword) return res.status(404).json({ error: 'sin credencial configurada para este robot' });

  return res.status(200).json({ appPassword: cred.appPassword });
}
