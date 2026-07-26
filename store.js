// store.js — sesión de Supabase (login del panel) + cuenta/robot activo.
// Guardado en localStorage de este dispositivo.

const KEY = 'bskytools.session';

let s = { access_token: '', refresh_token: '', expires_at: 0, user: null, activeBot: '' };

export function load() {
  try { const r = localStorage.getItem(KEY); if (r) s = Object.assign(s, JSON.parse(r)); } catch {}
  return s;
}
function save() { localStorage.setItem(KEY, JSON.stringify(s)); }

export function setSession({ access_token, refresh_token, expires_at, expires_in, user }) {
  s.access_token = access_token;
  s.refresh_token = refresh_token;
  s.expires_at = expires_at || (Math.floor(Date.now() / 1000) + (expires_in || 3600));
  s.user = user ? { id: user.id, email: user.email } : s.user;
  save();
}
export function clear() { s = { access_token: '', refresh_token: '', expires_at: 0, user: null, activeBot: '' }; localStorage.removeItem(KEY); }

export const get = () => s;
export const isLoggedIn = () => !!s.access_token && !!s.user;
export const token = () => s.access_token;
export const userId = () => s.user?.id;
export const isExpired = () => !s.expires_at || (s.expires_at - 60) < Math.floor(Date.now() / 1000);

export function setActiveBot(id) { s.activeBot = id; save(); }
export const activeBot = () => s.activeBot;

// App Password de Bluesky para el "modo local" (emergencia). Aparte de la
// sesión: nunca se manda a Supabase ni a ningún servidor nuestro, solo se usa
// para hablar directo con la API de Bluesky desde este navegador.
const LOCAL_PW_KEY = 'bskytools.localPw';
function loadLocalPasswords() { try { return JSON.parse(localStorage.getItem(LOCAL_PW_KEY) || '{}'); } catch { return {}; } }
export function getLocalAppPassword(botId) { return loadLocalPasswords()[botId] || ''; }
export function setLocalAppPassword(botId, pw) {
  const m = loadLocalPasswords();
  if (pw) m[botId] = pw; else delete m[botId];
  localStorage.setItem(LOCAL_PW_KEY, JSON.stringify(m));
}
