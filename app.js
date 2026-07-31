import { SUPABASE_URL, SUPABASE_ANON } from './supabase-config.js';
import { supa, signInPassword, refreshToken } from './lib/supa.js';
import { findBigFollowers, getProfile } from './lib/bsky.js';
import { processBot } from './lib/robot.js';
import { pruneNonFollowers } from './lib/prune.js';
import { barChart, lineChart } from './charts.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString('es-ES');
function el(tag, props = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v; else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, ''); else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const c of [].concat(kids)) { if (c == null) continue; n.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return n;
}
const av = (url, cls = 'avatar') => url ? el('img', { class: cls, src: url, loading: 'lazy', alt: '' }) : el('div', { class: cls });
let toastT; const toast = (m) => { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2800); };

let bots = [], active = null, targets = [], summary = null, discoverResults = [], keywords = [];
let rangeDays = 30, fbItems = [], fbOffset = 0, fbDone = false;
const db = () => supa(SUPABASE_URL, SUPABASE_ANON, store.token());

// "Hoy" en la zona horaria DEL ROBOT (tz_offset_min), no en UTC del navegador
// ni del servidor: si no, "likes hoy" puede no coincidir con lo que ves.
function localDayStr(tzOffsetMin, when = Date.now()) {
  const shifted = new Date(when + (tzOffsetMin || 0) * 60000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}
function lastNDays(n, tzOffsetMin) {
  const days = [];
  for (let i = n - 1; i >= 0; i--) days.push(localDayStr(tzOffsetMin, Date.now() - i * 86400000));
  return days;
}
function fillZero(rows, days, key) {
  const map = new Map(rows.map((r) => [r.day, r[key]]));
  return days.map((day) => ({ day, value: map.has(day) ? Number(map.get(day)) || 0 : 0 }));
}
function fillCarry(rows, days, key) {
  const map = new Map(rows.map((r) => [r.day, r[key]]));
  let last = null;
  return days.map((day) => { if (map.has(day) && map.get(day) != null) last = Number(map.get(day)); return { day, value: last }; });
}

// ---- auth ----
async function ensureAuth() {
  if (store.isLoggedIn() && store.isExpired() && store.get().refresh_token) {
    try { const d = await refreshToken(SUPABASE_URL, SUPABASE_ANON, store.get().refresh_token); store.setSession(d); } catch { store.clear(); }
  }
}
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('loginBtn'), err = $('loginError'); err.hidden = true; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Entrando…';
  try { const d = await signInPassword(SUPABASE_URL, SUPABASE_ANON, $('email').value.trim(), $('password').value); store.setSession(d); $('password').value = ''; await boot(); }
  catch (ex) { err.textContent = ex.message; err.hidden = false; } finally { btn.disabled = false; btn.textContent = 'Entrar'; }
});
$('logoutBtn').addEventListener('click', () => { store.clear(); showLogin(); });

function showLogin() { $('loginView').hidden = false; $('appView').hidden = true; $('bottomBar').hidden = true; $('logoutBtn').hidden = true; }

async function boot() {
  store.load(); await ensureAuth();
  if (!store.isLoggedIn()) return showLogin();
  $('loginView').hidden = true; $('appView').hidden = false; $('bottomBar').hidden = false; $('logoutBtn').hidden = false;
  await loadBots();
}

async function loadBots() {
  try { bots = await db().select('bots', `owner=eq.${store.userId()}&order=created_at.asc&select=*`); }
  catch (e) { toast('Error: ' + e.message); bots = []; }
  if (!bots.length) { renderAcctBar(); renderEmptyNoBots(); return; }
  if (!store.activeBot() || !bots.find((b) => b.id === store.activeBot())) store.setActiveBot(bots[0].id);
  active = bots.find((b) => b.id === store.activeBot());
  renderAcctBar();
  await loadActiveData();
  renderAll();
}

let dailyRows = [];
async function loadActiveData() {
  try {
    targets = await db().select('targets', `bot_id=eq.${active.id}&order=priority.asc&select=*`);
    const conv = await db().select('target_conversion', `bot_id=eq.${active.id}&select=*`).catch(() => []);
    const cmap = new Map(conv.map((c) => [c.target_id, c]));
    targets.forEach((t) => { t._conv = cmap.get(t.id); });
    if (active.action_mode === 'follow') {
      // bot_summary es una vista solo sobre `likes`; en modo follow lo
      // calculamos aquí mismo desde `follows`, con la misma forma de campos.
      const rows = await db().selectAll('follows', `bot_id=eq.${active.id}&select=followed_back,followed_back_checked_at,created_at`).catch(() => []);
      const checked = rows.filter((r) => r.followed_back_checked_at).length;
      const back = rows.filter((r) => r.followed_back).length;
      const dayAgo = Date.now() - 86400000;
      summary = {
        likes_totales: rows.length,
        likes_24h: rows.filter((r) => new Date(r.created_at).getTime() > dayAgo).length,
        follow_back_pct: checked ? Math.round((100 * back) / checked * 10) / 10 : null,
      };
    } else {
      const sum = await db().select('bot_summary', `bot_id=eq.${active.id}&select=*`).catch(() => []);
      summary = sum[0] || {};
    }
    const since = localDayStr(active.tz_offset_min, Date.now() - 90 * 86400000);
    dailyRows = await db().select('bot_daily', `bot_id=eq.${active.id}&day=gte.${since}&order=day.asc&select=day,followers_count,likes_given,follow_backs`).catch(() => []);
    fbItems = []; fbOffset = 0; fbDone = false;
  } catch (e) { toast('Error datos: ' + e.message); }
}
function likesHoy() {
  const today = localDayStr(active?.tz_offset_min);
  return dailyRows.find((r) => r.day === today)?.likes_given || 0;
}

// ---- selector de cuenta (arriba) ----
function renderAcctBar() {
  const bar = $('acctBar');
  bar.replaceChildren(
    ...bots.map((b) => el('button', { class: 'acctpill' + (b.id === store.activeBot() ? ' active' : ''), onclick: () => switchBot(b.id) }, [
      av(b.avatar, 'av'), '@' + b.handle.replace(/\.bsky\.social$/, ''),
    ])),
    el('button', { class: 'acctpill add', onclick: addBot }, '+ cuenta'),
  );
}
async function switchBot(id) { store.setActiveBot(id); active = bots.find((b) => b.id === id); renderAcctBar(); await loadActiveData(); renderAll(); }

async function addBot() {
  const h = prompt('Handle de la otra cuenta (debe estar también en el secret BSKY_ACCOUNTS de GitHub):');
  if (!h) return;
  const handle = h.replace(/^@/, '').trim();
  try {
    let avatar = '', dn = handle; try { const p = await getProfile(handle); avatar = p?.avatar || ''; dn = p?.displayName || handle; } catch {}
    const [b] = await db().insert('bots', [{ owner: store.userId(), handle, display_name: dn, avatar, warmup_start_at: new Date().toISOString() }]);
    toast('✓ Cuenta añadida. Recuerda meter su contraseña en BSKY_ACCOUNTS.');
    await loadBots(); store.setActiveBot(b.id); await switchBot(b.id);
  } catch (e) { toast('No se pudo: ' + e.message); }
}

function renderEmptyNoBots() {
  $('hero').innerHTML = ''; $('targetList').replaceChildren(); $('emptyMonitor').hidden = false;
  $('emptyMonitor').innerHTML = '<div class="empty-emoji">🤖</div><p>No hay robots. Añade una cuenta arriba.</p>';
}

// ---- navegación ----
function goToView(view) {
  document.querySelectorAll('.seg').forEach((s) => s.classList.toggle('active', s.dataset.view === view));
  document.querySelectorAll('.screen').forEach((s) => s.hidden = s.dataset.screen !== view);
  if (view === 'analytics') renderAnalytics();
  if (view === 'sos') renderSOS();
  if (view === 'prune') renderPrune();
}
document.querySelectorAll('.seg').forEach((seg) => seg.addEventListener('click', () => goToView(seg.dataset.view)));

function renderAll() {
  renderMonitor(); renderSettings(); renderBottom();
  const analyticsScreen = document.querySelector('.screen[data-screen="analytics"]');
  if (analyticsScreen && !analyticsScreen.hidden) renderAnalytics();
}

// ---- monitor ----
function renderMonitor() {
  if (!active) return;
  const followMode = active.action_mode === 'follow';
  const actionWord = followMode ? 'follows' : 'likes';
  $('dryBanner').hidden = !active.dry_run;
  $('dryBanner').textContent = followMode
    ? '🧪 Modo simulación: el robot decide a quién seguiría pero no lo hace. Apágalo en Ajustes para ir en vivo.'
    : '🧪 Modo simulación: el robot decide a quién daría like pero no lo da. Apágalo en Ajustes para ir en vivo.';
  const next = nextRunText();
  $('hero').replaceChildren(
    el('div', { class: 'big' }, [fmt(summary?.likes_totales || 0), ' ', el('small', {}, actionWord + ' · @' + active.handle.replace(/\.bsky\.social$/, ''))]),
    el('div', { class: 'sub' }, summary?.follow_back_pct != null ? `${summary.follow_back_pct}% te siguen ya · hoy ${fmt(likesHoy())} ${actionWord}` : 'Aún sin datos de conversión.'),
    el('div', { class: 'pills' }, [
      el('span', { class: 'pill' }, `🎯 ${targets.length} objetivos`),
      el('span', { class: 'pill' }, `⚡ ${active.likes_per_run_min}–${active.likes_per_run_max} ${fmtIv(active.interval_minutes)}`),
      el('span', { class: 'pill' }, `⏱️ ${next}`),
    ]),
  );
  $('emptyMonitor').hidden = targets.length > 0;
  $('targetList').replaceChildren(...targets.map(targetCard));
  renderFeed();
}

function targetCard(t) {
  const total = t.followers_count || 0;
  const pct = total ? Math.min(100, Math.round((t.handled / total) * 100)) : 0;
  const fb = t._conv?.follow_back_pct;
  const actions = [];
  if (t.status === 'done') actions.push(el('button', { class: 'btn small', onclick: () => rescan(t) }, '↻ Buscar nuevos'));
  actions.push(el('button', { class: 'btn small icon', onclick: () => removeTarget(t), title: 'Quitar' }, '🗑'));
  return el('div', { class: 'camp' }, [
    el('div', { class: 'camp-top' }, [
      av(t.avatar),
      el('div', { class: 'camp-id' }, [el('div', { class: 'camp-name' }, t.display_name || t.handle), el('div', { class: 'camp-handle' }, '@' + t.handle + ' · ' + fmt(total) + ' seg.')]),
      el('span', { class: 'chip ' + (t.status === 'done' ? 'done' : 'queued') }, t.status === 'done' ? 'Completada' : 'En cola'),
    ]),
    el('div', { class: 'bar' }, el('i', { style: 'width:' + pct + '%' })),
    el('div', { class: 'camp-meta' }, [
      el('span', {}, [el('b', {}, fmt(t.liked || 0)), active?.action_mode === 'follow' ? ' follows' : ' likes']),
      fb != null ? el('span', { class: 'fb' }, [el('b', {}, fb + '%'), ' te siguen']) : el('span', {}, ''),
      el('span', {}, total ? `faltan ~${fmt(Math.max(0, total - t.handled))}` : ''),
    ]),
    el('div', { class: 'camp-actions' }, actions),
  ]);
}

async function renderFeed() {
  const wrap = $('followFeed'); wrap.replaceChildren();
  let rows = [];
  try { rows = await db().select('likes', `bot_id=eq.${active.id}&followed_back=is.true&order=followed_back_checked_at.desc&limit=5&select=subject_handle`); } catch {}
  if (!rows.length) return;
  wrap.append(el('div', { class: 'feedcard' }, [
    el('h2', {}, '🔔 Te siguieron tras el like'),
    ...rows.map((r) => el('div', { class: 'feedrow' }, [av('', 'avatar'),
      el('a', { href: 'https://bsky.app/profile/' + r.subject_handle, target: '_blank', rel: 'noopener', style: 'font-weight:700;color:var(--brand);text-decoration:none' }, '@' + r.subject_handle)])),
    el('span', { class: 'feedmore', onclick: () => goToView('analytics') }, 'Ver todos en Analítica →'),
  ]));
}

// ---- analítica ----
$('rangeBar').addEventListener('click', (e) => {
  const btn = e.target.closest('.rangebtn'); if (!btn) return;
  rangeDays = +btn.dataset.days;
  document.querySelectorAll('.rangebtn').forEach((b) => b.classList.toggle('active', b === btn));
  renderCharts();
});

function renderCharts() {
  const days = lastNDays(rangeDays, active?.tz_offset_min);
  const likesPts = fillZero(dailyRows, days, 'likes_given');
  const followersPts = fillCarry(dailyRows, days, 'followers_count');
  const fbPts = fillCarry(dailyRows, days, 'follow_backs');
  $('likesChartTotal').textContent = fmt(likesPts.reduce((s, p) => s + p.value, 0)) + ' likes';
  barChart($('likesChart'), likesPts);
  const lastFollowers = [...followersPts].reverse().find((p) => p.value != null)?.value;
  $('followersChartTotal').innerHTML = lastFollowers != null ? `${fmt(lastFollowers)} <small>seguidores ahora</small>` : '—';
  lineChart($('followersChart'), followersPts);
  const lastFb = [...fbPts].reverse().find((p) => p.value != null)?.value;
  $('fbChartTotal').innerHTML = lastFb != null ? `${fmt(lastFb)} <small>en total</small>` : '—';
  lineChart($('fbChart'), fbPts);
}

async function loadFbPage() {
  if (fbDone) return;
  let rows = [];
  try {
    rows = await db().select('likes', `bot_id=eq.${active.id}&followed_back=is.true&order=followed_back_checked_at.desc&limit=50&offset=${fbOffset}&select=subject_handle,followed_back_checked_at`);
  } catch (e) { toast('Error: ' + e.message); return; }
  fbItems.push(...rows); fbOffset += rows.length;
  if (rows.length < 50) fbDone = true;
  renderFbList();
}
function renderFbList() {
  $('fbEmpty').hidden = fbItems.length > 0;
  $('fbLoadMore').hidden = fbDone;
  $('fbList').replaceChildren(...fbItems.map((r) => el('div', { class: 'fbrow' }, [
    av('', 'avatar'),
    el('a', { href: 'https://bsky.app/profile/' + r.subject_handle, target: '_blank', rel: 'noopener' }, '@' + r.subject_handle),
    el('span', { class: 'when' }, r.followed_back_checked_at ? new Date(r.followed_back_checked_at).toLocaleDateString('es-ES') : ''),
  ])));
}
$('fbLoadMore').addEventListener('click', loadFbPage);

async function renderRunsLog() {
  let rows = [];
  try { rows = await db().select('runs', `bot_id=eq.${active.id}&order=started_at.desc&limit=10&select=started_at,trigger,liked,already,skipped_rule,no_post,scanned,budget`); } catch {}
  if (!rows.length) { $('runsList').innerHTML = '<p class="muted tiny">Aún no hay ejecuciones registradas.</p>'; return; }
  $('runsList').replaceChildren(...rows.map((r) => el('div', { class: 'runrow' }, [
    el('div', { class: 'when' }, new Date(r.started_at).toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' · ' + (r.trigger === 'manual' ? 'manual' : 'programado')),
    el('div', { class: 'figs' }, [el('b', {}, `❤️ ${r.liked}`), ` · ⏭️ ${r.already} ya · `, el('span', { class: r.skipped_rule > 0 ? 'warn-fig' : '' }, `🚫 ${r.skipped_rule} filtrados`), ` · ${r.no_post} sin posts · ${r.scanned}/${r.budget ?? '?'} revisados`]),
  ])));
}

async function renderAnalytics() {
  renderCharts();
  if (!fbItems.length && !fbDone) await loadFbPage(); else renderFbList();
  await renderRunsLog();
}

// ---- bottom ----
function nextRunText() {
  if (active?.dry_run) return 'simulación';
  if (!active?.next_due_at) return 'a la espera';
  const m = Math.round((new Date(active.next_due_at).getTime() - Date.now()) / 60000);
  return m <= 0 ? 'lista ya' : `~${m} min`;
}
function renderBottom() {
  $('bbStatus').innerHTML = active ? `@${active.handle.replace(/\.bsky\.social$/, '')} · ${active.dry_run ? '<b>simulación</b>' : '<b>en vivo</b>'} · próxima ${nextRunText()}` : '—';
}
$('runNowBtn').addEventListener('click', async () => {
  if (!active) return; const btn = $('runNowBtn'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>';
  try { await db().update('bots', { run_requested_at: new Date().toISOString() }, `id=eq.${active.id}`); toast('🚀 Pedido. El robot lo hará en ≤30 min.'); }
  catch (e) { toast('Error: ' + e.message); } finally { btn.disabled = false; btn.textContent = '⚡ Ejecutar ahora'; }
});

// ---- descubrir ----
let discoverStop = false;
$('seedSearch').addEventListener('click', async () => {
  const seed = $('seed').value.trim(); if (!seed) return $('seed').focus();
  const min = Math.max(0, +$('seedMin').value || 2000);
  discoverStop = false; $('seedSearch').hidden = true; $('seedStop').hidden = false; const st = $('seedStatus'); st.hidden = false; discoverResults = []; renderResults();
  try {
    const r = await findBigFollowers(seed, { minFollowers: min, shouldStop: () => discoverStop, onProgress: (p) => {
      st.textContent = p.phase === 'recogiendo' ? `Recogiendo… ${p.total}` : `Analizando ${p.processed}/${p.total} · +${fmt(min)}: ${p.found}`; } });
    discoverResults = r; st.innerHTML = `✅ <b>${r.length}</b> cuentas con +${fmt(min)} followers.`; renderResults();
  } catch (e) { st.innerHTML = `<span style="color:var(--err)">${e.message}</span>`; } finally { $('seedSearch').hidden = false; $('seedStop').hidden = true; }
});
$('seedStop').addEventListener('click', () => { discoverStop = true; $('seedStop').hidden = true; });
$('directAdd').addEventListener('click', async () => {
  const t = $('directTarget').value.trim(); if (!t) return $('directTarget').focus();
  try { const p = await getProfile(t); if (!p) throw new Error('No encontrada'); await addTarget({ handle: p.handle, displayName: p.displayName || p.handle, followersCount: p.followersCount || 0, avatar: p.avatar || '' }); $('directTarget').value = ''; }
  catch (e) { toast('No se pudo: ' + e.message); }
});
function renderResults() {
  $('seedResults').replaceChildren(...discoverResults.filter((r) => !r._excluded).map((r) => {
    const added = targets.some((t) => t.handle.toLowerCase() === r.handle.toLowerCase());
    return el('div', { class: 'res' }, [av(r.avatar), el('div', { class: 'res-id' }, [el('div', { class: 'res-name' }, r.displayName), el('div', { class: 'res-sub' }, '@' + r.handle + ' · ' + fmt(r.followersCount) + ' followers')]),
      el('button', { class: 'res-exclude', title: 'Excluir: nunca dar like a esta cuenta', onclick: () => excludeAccount(r) }, '🚫'),
      el('button', { class: 'btn small res-add' + (added ? ' added' : ''), onclick: (e) => { addTarget(r); e.currentTarget.textContent = '✓'; e.currentTarget.classList.add('added'); } }, added ? '✓' : '+ Añadir')]);
  }));
}
async function excludeAccount(r) {
  try {
    await db().insert('exclusions', [{ owner: store.userId(), bot_id: active.id, handle: r.handle, reason: 'excluido desde Descubrir' }]);
    r._excluded = true; renderResults(); toast('🚫 @' + r.handle + ' excluida (no recibirá likes de esta cuenta)');
  } catch (e) { toast('Error: ' + e.message); }
}
async function addTarget(r) {
  const handle = r.handle.replace(/^@/, '');
  if (targets.some((t) => t.handle.toLowerCase() === handle.toLowerCase())) return toast('Ya estaba');
  try {
    await db().insert('targets', [{ owner: store.userId(), bot_id: active.id, handle, display_name: r.displayName || handle, avatar: r.avatar || '', followers_count: r.followersCount || 0 }]);
    toast('✓ @' + handle + ' en cola'); await loadActiveData(); renderMonitor();
  } catch (e) { toast('Error: ' + e.message); }
}
async function removeTarget(t) { if (!confirm('¿Quitar @' + t.handle + '?')) return; try { await db().remove('targets', `id=eq.${t.id}`); await loadActiveData(); renderMonitor(); } catch (e) { toast(e.message); } }
async function rescan(t) { try { await db().update('targets', { status: 'active', cursor: null, rescan_at: new Date().toISOString() }, `id=eq.${t.id}`); toast('↻ Buscará nuevos'); await loadActiveData(); renderMonitor(); } catch (e) { toast(e.message); } }

// ---- ajustes ----
function renderSettings() {
  if (!active) return;
  $('intervalMinutes').value = active.interval_minutes; $('jitterMinutes').value = active.jitter_minutes;
  $('likesMin').value = active.likes_per_run_min; $('likesMaxN').value = active.likes_per_run_max; $('likesMax').value = active.likes_per_run_max;
  $('pauseMin').value = active.pause_min_sec; $('pauseMax').value = active.pause_max_sec;
  $('requireKeyword').checked = active.require_keyword; keywords = active.keywords || []; renderKw();
  $('skipIfFollows').checked = active.skip_if_follows; $('skipLowQuality').checked = active.skip_low_quality; $('noOverlap').checked = active.no_overlap;
  $('skipDeadDays').value = active.skip_dead_days; $('dailyCap').value = active.daily_cap ?? 0;
  $('hourStart').value = active.active_hour_start ?? 8; $('hourEnd').value = active.active_hour_end ?? 23;
  $('dryRun').checked = active.dry_run; $('botEnabled').checked = active.enabled;
  $('followMode').checked = active.action_mode === 'follow';
  drawZones(); updateLabels();
}
function pctOf(v, lo, hi) { return Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100)); }
function drawZones() {
  // frecuencia: rojo <30, ámbar 30-60, verde >=60 (más espaciado = más seguro)
  const ia = pctOf(30, 15, 360), ib = pctOf(60, 15, 360);
  $('intervalZones').style.background = `linear-gradient(90deg, rgba(226,59,80,.55) 0 ${ia}%, rgba(224,162,26,.5) ${ia}% ${ib}%, rgba(24,169,87,.5) ${ib}% 100%)`;
  // likes: verde <=50, ámbar 50-90, rojo >90
  const la = pctOf(50, 5, 150), lb = pctOf(90, 5, 150);
  $('likesZones').style.background = `linear-gradient(90deg, rgba(24,169,87,.5) 0 ${la}%, rgba(224,162,26,.5) ${la}% ${lb}%, rgba(226,59,80,.55) ${lb}% 100%)`;
}
function updateLabels() {
  const iv = +$('intervalMinutes').value, jit = +$('jitterMinutes').value, lmin = +$('likesMin').value, lmax = +$('likesMaxN').value, pmin = +$('pauseMin').value, pmax = +$('pauseMax').value;
  $('intervalLabel').textContent = fmtIv(iv); $('jitterLabel').textContent = jit > 0 ? `±${jit} min` : 'exacto';
  $('likesLabel').textContent = `${lmin}–${lmax}`; $('pauseLabel').textContent = `${pmin}–${pmax}`;
  const perHour = Math.round(((lmin + lmax) / 2 * 60) / iv);
  const v = $('verdict'); let cls = 'safe', txt = `Ritmo humano: ~${perHour} likes/h. Vas seguro.`;
  if (perHour > 90 || pmin < 3) { cls = 'risk'; txt = `~${perHour} likes/h: ALTO, riesgo de que te marquen como bot. Baja el ritmo.`; }
  else if (perHour > 50 || pmin < 5) { cls = 'warn'; txt = `~${perHour} likes/h: aceptable pero con cuidado.`; }
  v.className = 'verdict ' + cls; v.replaceChildren(el('span', { class: 'dot' }), txt);
}
['intervalMinutes', 'jitterMinutes', 'likesMin', 'likesMaxN', 'pauseMin', 'pauseMax'].forEach((id) => $(id).addEventListener('input', () => {
  if (id === 'likesMaxN') $('likesMax').value = $('likesMaxN').value; updateLabels();
}));
$('likesMax').addEventListener('input', () => { $('likesMaxN').value = $('likesMax').value; if (+$('likesMin').value > +$('likesMax').value) $('likesMin').value = $('likesMax').value; updateLabels(); });

function renderKw() {
  $('kwList').replaceChildren(...keywords.map((k, i) => el('span', { class: 'kw' }, [k, el('b', { onclick: () => { keywords.splice(i, 1); renderKw(); } }, '✕')])));
}
$('kwAdd').addEventListener('click', () => { const v = $('kwInput').value.trim(); if (v && !keywords.includes(v)) { keywords.push(v); $('kwInput').value = ''; renderKw(); } });
$('kwInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('kwAdd').click(); } });

async function patchBot(patch, msgEl) {
  try { const [b] = await db().update('bots', patch, `id=eq.${active.id}`); Object.assign(active, b); bots = bots.map((x) => x.id === active.id ? active : x); renderAcctBar(); renderMonitor(); renderBottom();
    if (msgEl) { msgEl.textContent = '✓ Guardado'; msgEl.hidden = false; setTimeout(() => msgEl.hidden = true, 2200); } else toast('✓ Guardado'); }
  catch (e) { toast('Error: ' + e.message); }
}
$('saveRhythm').addEventListener('click', () => {
  const lmin = Math.max(1, +$('likesMin').value || 25), lmax = Math.max(lmin, +$('likesMaxN').value || 40);
  const pmin = Math.max(1, +$('pauseMin').value || 6), pmax = Math.max(pmin, +$('pauseMax').value || 18);
  $('likesMaxN').value = lmax; $('pauseMax').value = pmax;
  patchBot({ interval_minutes: +$('intervalMinutes').value, jitter_minutes: Math.max(0, +$('jitterMinutes').value || 0), likes_per_run_min: lmin, likes_per_run_max: lmax, pause_min_sec: pmin, pause_max_sec: pmax }, $('rhythmMsg'));
});
$('saveKeywords').addEventListener('click', () => patchBot({ keywords, require_keyword: $('requireKeyword').checked }));
$('saveQuality').addEventListener('click', () => patchBot({
  skip_if_follows: $('skipIfFollows').checked, skip_low_quality: $('skipLowQuality').checked, no_overlap: $('noOverlap').checked,
  skip_dead_days: Math.max(0, +$('skipDeadDays').value || 0), daily_cap: (+$('dailyCap').value || 0) || null,
  active_hour_start: +$('hourStart').value, active_hour_end: +$('hourEnd').value,
}));
$('dryRun').addEventListener('change', () => patchBot({ dry_run: $('dryRun').checked }));
$('botEnabled').addEventListener('change', () => patchBot({ enabled: $('botEnabled').checked }));
$('followMode').addEventListener('change', () => patchBot({ action_mode: $('followMode').checked ? 'follow' : 'like' }));
$('panicBtn').addEventListener('click', async () => { if (!confirm('¿Parar TODOS los robots?')) return; try { await db().update('bots', { enabled: false }, `owner=eq.${store.userId()}`); toast('🛑 Todos parados'); await loadBots(); } catch (e) { toast(e.message); } });
$('deleteBotBtn').addEventListener('click', async () => { if (!confirm('¿Eliminar @' + active.handle + ' del panel? (No borra la cuenta de Bluesky)')) return; try { await db().remove('bots', `id=eq.${active.id}`); store.setActiveBot(''); await loadBots(); } catch (e) { toast(e.message); } });

// ---- SOS: modo local (emergencia), UNA tarjeta por cuenta, independientes ----
// Estado por bot (no global): así se puede correr guyfroms Y softtguy a la
// vez, o cambiar de cuenta activa arriba, sin que una ejecución interfiera
// con otra ni con lo que se ve en Ajustes/Monitor.
const sosState = new Map(); // bot.id -> { running, stopFlag }
function sosStateOf(id) {
  if (!sosState.has(id)) sosState.set(id, { running: false, stopFlag: false });
  return sosState.get(id);
}

// Si el panel tiene esta cuenta configurada en el servidor (api/local-creds),
// no hace falta teclear nada: se pide sola, autorizado con la sesión actual.
async function fetchServerAppPassword(handle) {
  try {
    const r = await fetch('/api/local-creds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + store.token() },
      body: JSON.stringify({ handle }),
    });
    if (!r.ok) return '';
    return (await r.json()).appPassword || '';
  } catch { return ''; }
}

function renderSOS() {
  $('sosList').replaceChildren(...bots.map(sosCard));
}

function sosCard(bot) {
  const st = sosStateOf(bot.id);
  const pwInput = el('input', { type: 'password', placeholder: 'xxxx-xxxx-xxxx-xxxx', autocomplete: 'off', value: store.getLocalAppPassword(bot.id) });
  pwInput.addEventListener('input', () => store.setLocalAppPassword(bot.id, pwInput.value.trim()));

  const runBtn = el('button', { class: 'btn primary' }, st.running ? '⏳ Ejecutando…' : '▶️ Ejecutar aquí');
  runBtn.disabled = st.running;
  const stopBtn = el('button', { class: 'btn' }, '⏹ Parar');
  stopBtn.hidden = !st.running;
  const statusEl = el('div', { class: 'muted tiny mt' }); statusEl.hidden = true;
  const logEl = el('pre', { class: 'locallog' }); logEl.hidden = true;
  const appendLog = (msg) => { logEl.hidden = false; logEl.textContent += (logEl.textContent ? '\n' : '') + msg; logEl.scrollTop = logEl.scrollHeight; };

  runBtn.addEventListener('click', async () => {
    if (st.running) return;
    let pw = pwInput.value.trim();
    if (!pw) pw = await fetchServerAppPassword(bot.handle);
    if (!pw) { toast('Falta la App Password de @' + bot.handle); pwInput.focus(); return; }
    store.setLocalAppPassword(bot.id, pw); pwInput.value = pw;

    st.running = true; st.stopFlag = false;
    runBtn.disabled = true; runBtn.textContent = '⏳ Ejecutando…';
    stopBtn.hidden = false; stopBtn.disabled = false; stopBtn.textContent = '⏹ Parar';
    logEl.hidden = false; logEl.textContent = '';
    statusEl.hidden = false; statusEl.textContent = 'Corriendo en este navegador…';

    try {
      const run = await processBot(bot, { handle: bot.handle, appPassword: pw }, db(), {
        onLog: appendLog, shouldStop: () => st.stopFlag,
      });
      statusEl.textContent = run
        ? `✅ ${run.liked} likes · ${run.already} ya · ${run.skipped_rule} filtrados · ${run.no_post} sin posts`
        : '🌙 Fuera de la ventana horaria: no ha hecho nada.';
      toast('✓ @' + bot.handle + ' terminado en local');
      if (active && active.id === bot.id) { await loadActiveData(); renderAll(); }
    } catch (e) {
      appendLog('❌ ' + e.message);
      statusEl.textContent = '❌ Error: ' + e.message;
      toast('Error en @' + bot.handle + ': ' + e.message);
    } finally {
      st.running = false;
      runBtn.disabled = false; runBtn.textContent = '▶️ Ejecutar aquí';
      stopBtn.hidden = true;
    }
  });
  stopBtn.addEventListener('click', () => {
    st.stopFlag = true; stopBtn.disabled = true; stopBtn.textContent = '⏳ Deteniendo…';
    statusEl.textContent = 'Deteniendo… (termina el like en curso primero)';
  });

  return el('div', { class: 'card emergency' }, [
    el('div', { class: 'camp-top' }, [
      av(bot.avatar),
      el('div', { class: 'camp-id' }, [el('div', { class: 'camp-name' }, bot.display_name || bot.handle), el('div', { class: 'camp-handle' }, '@' + bot.handle)]),
    ]),
    el('label', { class: 'small mt' }, ['App Password de Bluesky', pwInput]),
    el('div', { class: 'row mt' }, [runBtn, stopBtn]),
    statusEl, logEl,
  ]);
}

// ---- LIMPIEZA: unfollow a quien no te sigue de vuelta, por cuenta ----
const pruneState = new Map(); // bot.id -> { running, stopFlag }
function pruneStateOf(id) {
  if (!pruneState.has(id)) pruneState.set(id, { running: false, stopFlag: false });
  return pruneState.get(id);
}

function renderPrune() {
  $('pruneList').replaceChildren(...bots.map(pruneCard));
}

function pruneCard(bot) {
  const st = pruneStateOf(bot.id);
  const pwInput = el('input', { type: 'password', placeholder: 'xxxx-xxxx-xxxx-xxxx', autocomplete: 'off', value: store.getLocalAppPassword(bot.id) });
  pwInput.addEventListener('input', () => store.setLocalAppPassword(bot.id, pwInput.value.trim()));

  const dryInput = el('input', { type: 'checkbox' }); dryInput.checked = true;
  const pauseMinInput = el('input', { type: 'number', min: '1', max: '120', value: '5' });
  const pauseMaxInput = el('input', { type: 'number', min: '1', max: '300', value: '12' });

  const runBtn = el('button', { class: 'btn primary' }, st.running ? '⏳ Ejecutando…' : '▶️ Empezar');
  runBtn.disabled = st.running;
  const stopBtn = el('button', { class: 'btn' }, '⏹ Parar');
  stopBtn.hidden = !st.running;
  const statusEl = el('div', { class: 'muted tiny mt' }); statusEl.hidden = true;
  const logEl = el('pre', { class: 'locallog' }); logEl.hidden = true;
  const appendLog = (msg) => { logEl.hidden = false; logEl.textContent += (logEl.textContent ? '\n' : '') + msg; logEl.scrollTop = logEl.scrollHeight; };

  runBtn.addEventListener('click', async () => {
    if (st.running) return;
    let pw = pwInput.value.trim();
    if (!pw) pw = await fetchServerAppPassword(bot.handle);
    if (!pw) { toast('Falta la App Password de @' + bot.handle); pwInput.focus(); return; }
    store.setLocalAppPassword(bot.id, pw); pwInput.value = pw;

    const dry = dryInput.checked;
    if (!dry && !confirm(`¿Seguro? Vas a dejar de seguir DE VERDAD a quien no te siga de vuelta en @${bot.handle}.`)) return;

    st.running = true; st.stopFlag = false;
    runBtn.disabled = true; runBtn.textContent = '⏳ Ejecutando…';
    stopBtn.hidden = false; stopBtn.disabled = false; stopBtn.textContent = '⏹ Parar';
    logEl.hidden = false; logEl.textContent = '';
    statusEl.hidden = false; statusEl.textContent = 'Corriendo en este navegador…';

    const pauseMin = Math.max(1, +pauseMinInput.value || 5);
    const pauseMax = Math.max(pauseMin, +pauseMaxInput.value || 12);
    pauseMinInput.value = pauseMin; pauseMaxInput.value = pauseMax;

    try {
      const r = await pruneNonFollowers({ handle: bot.handle, appPassword: pw }, {
        onLog: appendLog, shouldStop: () => st.stopFlag, dryRun: dry,
        pauseMinSec: pauseMin, pauseMaxSec: pauseMax,
      });
      statusEl.textContent = `✅ ${r.unfollowed} ${dry ? 'a quitar' : 'quitados'} · ${r.kept} mutuos · ${r.total} en total`;
      toast('✓ @' + bot.handle + ' terminado');
    } catch (e) {
      appendLog('❌ ' + e.message);
      statusEl.textContent = '❌ Error: ' + e.message;
      toast('Error en @' + bot.handle + ': ' + e.message);
    } finally {
      st.running = false;
      runBtn.disabled = false; runBtn.textContent = '▶️ Empezar';
      stopBtn.hidden = true;
    }
  });
  stopBtn.addEventListener('click', () => {
    st.stopFlag = true; stopBtn.disabled = true; stopBtn.textContent = '⏳ Deteniendo…';
    statusEl.textContent = 'Deteniendo…';
  });

  return el('div', { class: 'card emergency' }, [
    el('div', { class: 'camp-top' }, [
      av(bot.avatar),
      el('div', { class: 'camp-id' }, [el('div', { class: 'camp-name' }, bot.display_name || bot.handle), el('div', { class: 'camp-handle' }, '@' + bot.handle)]),
    ]),
    el('label', { class: 'small mt' }, ['App Password de Bluesky', pwInput]),
    el('label', { class: 'switch' }, [dryInput, el('span', {}, 'Simular primero (no quita a nadie de verdad)')]),
    el('div', { class: 'setting-head mt' }, 'Pausa entre unfollows (s)'),
    el('div', { class: 'row two' }, [
      el('label', { class: 'small' }, ['Mín', pauseMinInput]),
      el('label', { class: 'small' }, ['Máx', pauseMaxInput]),
    ]),
    el('p', { class: 'muted tiny' }, 'Aleatoria dentro de este rango en cada unfollow, para que no parezca un script.'),
    el('div', { class: 'row mt' }, [runBtn, stopBtn]),
    statusEl, logEl,
  ]);
}

function fmtIv(m) { return m < 60 ? `cada ${m} min` : (m % 60 === 0 ? `cada ${m / 60} h` : `cada ${Math.floor(m / 60)}h ${m % 60}m`); }

if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
boot();
