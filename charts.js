// charts.js — gráficas mínimas en SVG puro (sin dependencias), un color por
// gráfica (una sola serie cada vez, así que no hace falta leyenda).

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
const fmtDay = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
function niceMax(max) {
  if (max <= 0) return 4;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  const n = max / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * p;
}
function emptyNote(msg) {
  const d = document.createElement('div'); d.className = 'chart-empty'; d.textContent = msg || 'Aún no hay datos suficientes'; return d;
}
function tooltip(container) {
  let elx;
  return {
    show(e, label, value) {
      if (!elx) { elx = document.createElement('div'); elx.className = 'chart-tip'; container.style.position = 'relative'; container.append(elx); }
      const v = document.createElement('b'); v.textContent = value;
      const l = document.createElement('span'); l.textContent = ' ' + label;
      elx.replaceChildren(v, l); elx.hidden = false; this.move(e);
    },
    move(e) {
      if (!elx) return;
      const box = container.getBoundingClientRect();
      let left = e.clientX - box.left + 12, top = e.clientY - box.top - 34;
      left = Math.max(4, Math.min(left, box.width - 90));
      elx.style.left = left + 'px'; elx.style.top = Math.max(0, top) + 'px';
    },
    hide() { if (elx) elx.hidden = true; },
  };
}

// Barras: magnitud por período (ej. likes dados por día).
export function barChart(container, points, { color = 'var(--brand)', height = 140, valueFmt = (v) => String(v) } = {}) {
  container.replaceChildren();
  if (!points.length) { container.append(emptyNote()); return; }
  const W = 600, H = height, padL = 8, padR = 8, padT = 12, padB = 22;
  const max = niceMax(Math.max(...points.map((p) => p.value), 1));
  const n = points.length, slot = (W - padL - padR) / n, barW = Math.min(24, slot * 0.6);
  const baseY = H - padB;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height, preserveAspectRatio: 'none', role: 'img' });
  svg.append(svgEl('line', { x1: padL, x2: W - padR, y1: baseY, y2: baseY, stroke: 'var(--line)', 'stroke-width': 1 }));
  const tip = tooltip(container);
  points.forEach((p, i) => {
    const x = padL + i * slot + (slot - barW) / 2;
    const h = max > 0 ? Math.max((p.value / max) * (H - padT - padB), p.value > 0 ? 2 : 0) : 0;
    const y = baseY - h;
    const rect = svgEl('rect', { x: x.toFixed(1), y: y.toFixed(1), width: barW.toFixed(1), height: Math.max(h, 0).toFixed(1), rx: 4, ry: 4, fill: color, class: 'chart-mark' });
    rect.addEventListener('pointerenter', (e) => tip.show(e, fmtDay(p.day), valueFmt(p.value)));
    rect.addEventListener('pointermove', (e) => tip.move(e));
    rect.addEventListener('pointerleave', () => tip.hide());
    svg.append(rect);
    if (i === 0 || i === n - 1) {
      const t = svgEl('text', { x: (x + barW / 2).toFixed(1), y: H - 6, 'text-anchor': i === 0 ? 'start' : 'end', class: 'chart-axis' });
      t.textContent = fmtDay(p.day);
      svg.append(t);
    }
  });
  container.append(svg);
}

// Línea: tendencia en el tiempo (ej. seguidores, follow-backs acumulados).
export function lineChart(container, points, { color = 'var(--brand)', height = 140, valueFmt = (v) => String(v) } = {}) {
  container.replaceChildren();
  const clean = points.filter((p) => p.value != null);
  if (clean.length < 2) { container.append(emptyNote()); return; }
  const W = 600, H = height, padL = 8, padR = 8, padT = 14, padB = 22;
  const max = niceMax(Math.max(...clean.map((p) => p.value), 1));
  const n = clean.length, stepX = (W - padL - padR) / (n - 1);
  const yOf = (v) => padT + (1 - v / max) * (H - padT - padB);
  const pts = clean.map((p, i) => [padL + i * stepX, yOf(p.value)]);
  const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const areaD = `${d} L${pts[pts.length - 1][0].toFixed(1)},${H - padB} L${pts[0][0].toFixed(1)},${H - padB} Z`;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height, preserveAspectRatio: 'none', role: 'img' });
  svg.append(svgEl('line', { x1: padL, x2: W - padR, y1: H - padB, y2: H - padB, stroke: 'var(--line)', 'stroke-width': 1 }));
  svg.append(svgEl('path', { d: areaD, fill: color, opacity: 0.1, stroke: 'none' }));
  svg.append(svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  const last = pts[pts.length - 1];
  svg.append(svgEl('circle', { cx: last[0].toFixed(1), cy: last[1].toFixed(1), r: 4, fill: color, stroke: 'var(--card)', 'stroke-width': 2 }));
  const cross = svgEl('line', { x1: 0, x2: 0, y1: padT, y2: H - padB, stroke: 'var(--line)', 'stroke-width': 1, opacity: 0 });
  svg.append(cross);
  const tip = tooltip(container);
  const hit = svgEl('rect', { x: padL, y: 0, width: (W - padL - padR).toFixed(1), height: H, fill: 'transparent' });
  hit.addEventListener('pointermove', (e) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const idx = Math.max(0, Math.min(n - 1, Math.round((relX - padL) / stepX)));
    cross.setAttribute('x1', pts[idx][0]); cross.setAttribute('x2', pts[idx][0]); cross.setAttribute('opacity', 1);
    tip.show(e, fmtDay(clean[idx].day), valueFmt(clean[idx].value));
    tip.move(e);
  });
  hit.addEventListener('pointerleave', () => { cross.setAttribute('opacity', 0); tip.hide(); });
  svg.append(hit);
  [0, n - 1].forEach((i) => {
    const t = svgEl('text', { x: pts[i][0].toFixed(1), y: H - 6, 'text-anchor': i === 0 ? 'start' : 'end', class: 'chart-axis' });
    t.textContent = fmtDay(clean[i].day);
    svg.append(t);
  });
  container.append(svg);
}
