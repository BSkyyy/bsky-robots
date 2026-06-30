import {
  normalize, matchesAnyKeyword, shouldLike, warmupBudget, inActiveWindow, pickBudget,
} from '../lib/strategy.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } };

// normalize / keywords (acentos y mayúsculas)
ok(normalize('Diseño Gráfico') === 'diseno grafico', 'normalize quita acentos');
ok(matchesAnyKeyword('Soy fotógrafa de bodas', ['fotografa', 'diseño', 'running']), 'keyword sin tilde matchea bio con tilde');
ok(matchesAnyKeyword('Amante del RUNNING', ['running']), 'keyword case-insensitive');
ok(!matchesAnyKeyword('Cocina y viajes', ['fotografia', 'diseño']), 'sin keyword → no match');
ok(!matchesAnyKeyword('lo que sea', []), 'lista vacía → no match');

// shouldLike — orden de reglas
const base = { requireKeyword: false, keywords: [], skipIfFollows: true, skipDeadDays: 0, skipLowQuality: false };
const goodPost = { viewerLike: null, lastPostAt: new Date().toISOString(), text: 'hola' };

ok(shouldLike({ profile: { avatar: 'x', postsCount: 5 }, post: goodPost, rules: base }).like, 'caso normal → like');
ok(shouldLike({ profile: { viewerFollowedBy: true }, post: goodPost, rules: base }).reason === 'ya-te-sigue', 'salta a quien ya te sigue');
ok(shouldLike({ profile: { avatar: '', postsCount: 0 }, post: goodPost, rules: { ...base, skipLowQuality: true } }).reason === 'baja-calidad', 'salta baja calidad');
ok(shouldLike({ profile: { description: 'amo el running' }, post: goodPost, rules: { ...base, requireKeyword: true, keywords: ['running'] } }).like, 'relevancia en bio → like');
ok(shouldLike({ profile: { description: 'cocina' }, post: { ...goodPost, text: 'hoy salí a correr' }, rules: { ...base, requireKeyword: true, keywords: ['fotografia'] } }).reason === 'fuera-de-tema', 'sin keyword → fuera de tema');
ok(shouldLike({ profile: {}, post: null, rules: base }).reason === 'sin-posts', 'sin posts');
ok(shouldLike({ profile: {}, post: { viewerLike: 'at://like', lastPostAt: new Date().toISOString() }, rules: base }).reason === 'ya-tenia-like', 'ya tenía like (viewer.like)');
const old = new Date(Date.now() - 40 * 86400000).toISOString();
ok(shouldLike({ profile: {}, post: { viewerLike: null, lastPostAt: old }, rules: { ...base, skipDeadDays: 30 } }).reason === 'inactivo', 'salta inactivo (>30d)');

// warm-up
const start = new Date(Date.now() - 0 * 86400000).toISOString(); // día 1
const w1 = warmupBudget({ min: 40, max: 50 }, 5, start);
ok(w1.max < 50 && w1.min >= 5, `warm-up día 1 reduce presupuesto (${w1.min}-${w1.max})`);
const w0 = warmupBudget({ min: 40, max: 50 }, 0, null);
ok(w0.min === 40 && w0.max === 50, 'sin warm-up → presupuesto completo');

// ventana horaria (tz offset 0)
const at = (h) => Date.UTC(2026, 0, 1, h, 0, 0);
ok(inActiveWindow(at(12), 9, 23) === true, 'dentro de 9-23');
ok(inActiveWindow(at(3), 9, 23) === false, 'fuera de 9-23');
ok(inActiveWindow(at(2), 22, 6) === true, 'ventana que cruza medianoche (02h en 22-06)');
ok(inActiveWindow(at(12), null, null) === true, 'sin ventana → siempre');

// presupuesto aleatorio dentro de rango
let inRange = true;
for (let i = 0; i < 500; i++) { const b = pickBudget(40, 50); if (b < 40 || b > 50) inRange = false; }
ok(inRange, 'pickBudget siempre en [40,50]');

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
