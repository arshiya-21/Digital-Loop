/*
 * MACHINE STATUS ON THE LIVE COCKPIT (Digital Loop) — ORBIX's assets/orbix-mstat.js badge, without its red blinking
 *
 * In the publish view (whole loop and zoomed), equipment whose Animation is On / Off on a true/false tag
 * (Properties › Animation) gets a steady red badge under it — "⚠ Stopped · 12 min" — when that tag says
 * false / OFF, or sends no new data. Equipment without one shows nothing. Hover the badge for why. Its drawing stands still while the badge shows.
 *
 *  · The time is how long it has been stopped, counted from when this screen saw it stop.
 *  · A data attribute (data-mst), not a class: the studio rewrites a block's class on every update.
 *  · Design and Simulate show nothing: they have no plant to be stopped or silent.
 */
const MST_SINCE = {}; // machine id → { st, t }

/*
 * 'nodata' | 'stop' | 'run' | null — only for equipment whose Animation is On / Off on a true/false tag
 * (Properties › Animation, 27l-anim-data.js). That tag says running or not; other modes (Level,
 * moulds/hour, speed…) only move the drawing and never show the badge.
 *   · stop   — the tag is false / 0 / OFF / STOP, or its "Also stop when" condition holds.
 *   · nodata — no value, or no new record for "Data is old after" seconds. Shown as Stopped too
 *              (a machine that sends nothing is not producing); the hover says why.
 */
function mstState(b, now) {
  if (!b || typeof adCfg !== 'function' || typeof adDecide !== 'function') return null;
  const c = adCfg(b);
  if (!c || c.mode !== 'onoff') return null;
  const S = AD_STATE[b.id] && AD_STATE[b.id].st ? AD_STATE[b.id] : adDecide(b);
  if (!S) return null;
  if (S.st === 'nodata' || S.st === 'stale') return 'nodata';
  if (S.key === 'stop' || S.st === 'stoprule') return 'stop';
  return 'run';
}
function mstDur(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 1) return Math.max(1, Math.round(ms / 1000)) + ' s';
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min` : Math.floor(h / 24) + ' d';
}
function mstPaint() {
  if (typeof DOC === 'undefined' || !DOC || !Array.isArray(DOC.blocks)) return;
  const live = typeof PRESENT !== 'undefined' && !!PRESENT,
    now = Date.now(),
    NS = 'http://www.w3.org/2000/svg';
  // machines no longer on the drawing (deleted, or another loop opened) leave nothing behind
  Object.keys(MST_SINCE).forEach(id => B(id) || delete MST_SINCE[id]);
  DOC.blocks.forEach(b => {
    const st = live ? mstState(b, now) : null,
      down = st === 'stop' || st === 'nodata';
    // the clock counts from when it stopped running; going from "stopped" to "no data" does not restart it
    if (down && !MST_SINCE[b.id]) MST_SINCE[b.id] = { st, t: now };
    else if (down) MST_SINCE[b.id].st = st;
    else delete MST_SINCE[b.id];
    const g = document.getElementById('bk_' + b.id);
    if (!g) return;
    const bad = st === 'stop' || st === 'nodata',
      mv = bad ? (st === 'stop' ? 'stop' : 'nd') : null;
    if ((g.getAttribute('data-mst') || null) !== mv) mv ? g.setAttribute('data-mst', mv) : g.removeAttribute('data-mst');
    let bd = g.querySelector(':scope > .mst-b');
    if (!bad) {
      if (bd) bd.remove();
      return;
    }
    // time since this screen saw it stop running (false / OFF, or no data)
    const age = now - MST_SINCE[b.id].t;
    const txt = `⚠ Stopped · ${mstDur(age || 0)}`;
    const { W, H } = dims(b),
      fs = Math.max(8, Math.min(11, W / 13)),
      tw = txt.length * fs * 0.62 + fs * 1.4,
      th = fs * 1.7;
    if (!bd) {
      bd = document.createElementNS(NS, 'g');
      bd.setAttribute('class', 'mst-b');
      bd.innerHTML = '<title></title><rect rx="9"></rect><text text-anchor="middle"></text>';
      bd.setAttribute('pointer-events', 'all');
      g.appendChild(bd);
    }
    const why = st === 'nodata' ? `${b.name}: stopped — no live data from its animation tag (${mstDur(age || 0)})` : `${b.name}: stopped for ${mstDur(age || 0)} (its animation tag says stopped)`;
    if (bd.firstChild.textContent !== why) bd.firstChild.textContent = why;
    const r = bd.children[1],
      t = bd.lastChild,
      y = H + 10;
    // the size changes only when the text length or the machine's size does: no rewrite every second
    const geo = [W, H, fs, txt.length].join('|');
    if (bd.dataset.geo !== geo) {
      bd.dataset.geo = geo;
      r.setAttribute('x', W / 2 - tw / 2);
      r.setAttribute('y', y);
      r.setAttribute('width', tw);
      r.setAttribute('height', th);
      t.setAttribute('x', W / 2);
      t.setAttribute('y', y + th * 0.7);
      t.setAttribute('style', 'font-size:' + fs + 'px');
    }
    if (t.textContent !== txt) t.textContent = txt;
  });
}
setInterval(() => {
  if (document.hidden) return;
  try {
    mstPaint();
  } catch (e) {
    /* never let the status stop the screen; the next second tries again */
  }
}, 1000);

/* A full redraw of the drawing (renderCanvas rewrites every block) takes the badges, the alarm outlines and the
   start/stop rings with it; put them back at once instead of leaving them gone until the next second. */
{
  const rcPrev = renderCanvas;
  renderCanvas = function () {
    const r = rcPrev.apply(this, arguments);
    try {
      mstPaint();
      if (typeof mpHlPaint === 'function') mpHlPaint();
      if (typeof rcPaint === 'function') rcPaint(Date.now());
    } catch (e) {
      /* the 1 s loops try again */
    }
    return r;
  };
}
