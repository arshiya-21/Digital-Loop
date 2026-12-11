/*! SandMan Digital Loop Studio — 27zt-flow-strips.js
 *  Moving sand on lines and belts without repainting the canvas.
 *
 *  Why: the flow was a dashed stroke whose dash offset moved (stroke-dashoffset). Every step of that repaints the
 *  line and everything under it — on a whole-plant view that is the whole screen of detailed drawings, ~12 times a
 *  second, and the GPU did little else (measured: 9 fps for 70 such lines over a busy drawing). A transform animation
 *  is moved by the compositor instead: nothing is restyled, laid out or repainted (same drawing: 60 fps).
 *
 *  How: each straight run of a flowing line becomes a window the size of the run (a clipping <svg>) holding a dashed
 *  line one dash period longer, which slides by one period, endlessly. The dash phase carries on from run to run, so
 *  the pattern flows round corners as before; the small rounded corners count as two straight pieces. The original
 *  path stays — it is what shows whenever the flow is not moving (design, stopped belt, line without flow) and it is
 *  hidden exactly while the strips show. A line with real curves (more than FLC_MAX_RUNS pieces) keeps its old flow. */

const FLC_SEL = '#cv .stream path.fl, #cv .blk .beltd, #cv .blk .sandflow';
const FLC_MAX_RUNS = 40;
const FLC_DASH_SHIFT = 24; // @keyframes dash: stroke-dashoffset 0 → -24 per cycle
const FLC_BASE = { fl: 1, beltd: 0.8, sandflow: 0.9 }; // the cycle each kind used (sandman-flowsheet.css)
const FLC_KF = new Set();

/* straight runs of an SVG path: M L H V Q Z (absolute or relative); null when it has other curves */
function flcRuns(d) {
  const tok = String(d).match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
  const subs = [];
  let cur = null, x = 0, y = 0, sx = 0, sy = 0, cmd = '', i = 0;
  const num = () => +tok[i++];
  const to = (nx, ny) => {
    if (cur && (nx !== x || ny !== y)) cur.push([nx, ny]);
    x = nx;
    y = ny;
  };
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++];
    const rel = cmd === cmd.toLowerCase(),
      C = cmd.toUpperCase();
    if (C === 'M') {
      const nx = num() + (rel ? x : 0), ny = num() + (rel ? y : 0);
      cur = [[nx, ny]];
      subs.push(cur);
      x = sx = nx;
      y = sy = ny;
      cmd = rel ? 'l' : 'L'; // further pairs are line-tos
    } else if (C === 'L') to(num() + (rel ? x : 0), num() + (rel ? y : 0));
    else if (C === 'H') to(num() + (rel ? x : 0), y);
    else if (C === 'V') to(x, num() + (rel ? y : 0));
    else if (C === 'Q') {
      // a rounded corner: through its control point
      const cx = num() + (rel ? x : 0), cy = num() + (rel ? y : 0), ex = num() + (rel ? x : 0), ey = num() + (rel ? y : 0);
      to(cx, cy);
      to(ex, ey);
    } else if (C === 'Z') {
      to(sx, sy);
      cmd = '';
    } else return null; // arcs, cubic curves: keep the old flow
    if (i < tok.length && !/[a-zA-Z]/.test(tok[i]) && !cmd) return null;
  }
  return subs.filter(s => s.length > 1);
}
function flcPeriod(dash) {
  const a = String(dash || '')
    .split(/[\s,]+/)
    .map(parseFloat)
    .filter(v => isFinite(v) && v >= 0);
  if (!a.length || a.every(v => v === 0)) return null;
  const p = (a.length % 2 ? 2 : 1) * a.reduce((s, v) => s + v, 0);
  return p > 0.5 ? +p.toFixed(2) : null;
}
function flcKeyframes(P) {
  const k = 'flc' + String(P).replace('.', '_');
  if (!FLC_KF.has(k)) {
    FLC_KF.add(k);
    document.getElementById('flcCss').insertAdjacentHTML('beforeend', `@keyframes ${k}{from{transform:translateX(0)}to{transform:translateX(${P}px)}}\n`);
  }
  return k;
}
function flcKind(p) {
  return p.classList.contains('fl') ? 'fl' : p.classList.contains('beltd') ? 'beltd' : 'sandflow';
}
function flcBuild(p, look) {
  const runs = flcRuns(p.getAttribute('d'));
  if (!runs) return null;
  const n = runs.reduce((s, r) => s + r.length - 1, 0);
  if (!n || n > FLC_MAX_RUNS) return null;
  const P = flcPeriod(look.dash);
  if (!P) return null;
  const kf = flcKeyframes(P),
    dur = +((P / FLC_DASH_SHIFT) * FLC_BASE[flcKind(p)]).toFixed(4),
    h = +(look.w + 1).toFixed(2),
    stroke = `stroke="${look.stroke}" stroke-width="${look.w}" stroke-dasharray="${look.dash}" stroke-linecap="${look.cap}" fill="none"`;
  let out = '';
  for (const pts of runs) {
    let cum = 0;
    for (let j = 1; j < pts.length; j++) {
      const [x1, y1] = pts[j - 1],
        [x2, y2] = pts[j],
        len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 0.3) continue;
      const deg = +((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI).toFixed(3);
      out +=
        `<g transform="translate(${+x1.toFixed(2)} ${+y1.toFixed(2)})${deg ? ` rotate(${deg})` : ''}">` +
        `<svg x="0" y="${-h / 2}" width="${+len.toFixed(2)}" height="${h}" overflow="hidden">` +
        `<path d="M${-P} ${h / 2}H${+len.toFixed(2)}" ${stroke} style="stroke-dashoffset:${+(cum % P).toFixed(2)};animation:${kf} calc(${dur}s / var(--drv, 1)) linear infinite"/>` +
        `</svg></g>`;
      cum += len;
    }
  }
  return out;
}
let flcQ = 0;
function flcSchedule() {
  if (!flcQ) flcQ = requestAnimationFrame(flcPass);
}
/* every read first (one style update), then the writes */
function flcPass() {
  flcQ = 0;
  const cv = document.getElementById('cv');
  if (!cv) return;
  const todo = [...cv.querySelectorAll(FLC_SEL)].filter(p => !p.closest('svg.smi') && p._flcD !== p.getAttribute('d'));
  if (!todo.length) return;
  const looks = todo.map(p => {
    const cs = getComputedStyle(p);
    return { stroke: cs.stroke, w: parseFloat(cs.strokeWidth) || 1, dash: cs.strokeDasharray, cap: cs.strokeLinecap };
  });
  todo.forEach((p, i) => {
    if (p._flc) p._flc.remove();
    p._flc = null;
    p._flcD = p.getAttribute('d');
    const html = flcBuild(p, looks[i]);
    if (!html) {
      p.classList.remove('flc-src');
      return;
    }
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('class', 'flc');
    g.innerHTML = html;
    p.after(g);
    p.classList.add('flc-src');
    p._flc = g;
  });
}
{
  const cv = document.getElementById('cv');
  if (cv) new MutationObserver(flcSchedule).observe(cv, { childList: true, subtree: true });
  setTimeout(flcSchedule, 0);
}
document.head.insertAdjacentHTML(
  'beforeend',
  `<style id="flcCss">
/* the strips show exactly when the old flow moved, and the old line steps aside meanwhile */
.flc{display:none;pointer-events:none}
.live .stream.flow > .flc,.live .blk.run .flc{display:inline}
.live .stream:is(.fx-particles,.fx-arrows,.fx-pulses,.fx-pipe3d,.fx-steel,.fx-granular,.fx-none,.k-data) > .flc{display:none}
.live .stream.flow:not(.fx-particles,.fx-arrows,.fx-pulses,.fx-pipe3d,.fx-steel,.fx-granular,.fx-none,.k-data) > path.fl.flc-src,
.live .blk.run .beltd.flc-src,.live .blk.run .sandflow.flc-src{display:none}
/* a smooth slide (zz-perf.css steps every animation on the lines to spare repaints — these repaint nothing) */
.live #Lstreams .flc path,.live .blk.run .flc path{animation-timing-function:linear!important}
.live .stream.rev .flc path{animation-direction:reverse}
#cv.live .blk.run[data-drv="stop"] .flc path{animation-play-state:paused}
</style>`,
);
