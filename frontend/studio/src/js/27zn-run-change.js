/*
 * START / STOP HIGHLIGHT (Digital Loop)
 *
 * When a machine starts or stops, the publish view rings it in red so the
 * operator's eye goes straight to it.
 *
 *  · Watches every status lamp whose signal means "running" (Belt P-1, Disa 1,
 *    Motor …) — the same running / fault split the reports use (rptLampKind).
 *    Fault lamps are not watched here: a fault already raises an alarm.
 *  · A change from running to stopped, or stopped to running, rings the lamp
 *    and its equipment (the block with the lamp's name, else the nearest one)
 *    with a flashing red ring for RC_HOLD_MS, and says so in a toast.
 *  · The first reading only sets the starting state, and a reading with no
 *    value (no data) is ignored, so opening the screen or a gap in the data
 *    never looks like a stop.
 *  · Publish view only: Design and Simulate redraw and change states all the
 *    time, and a ring there would be noise.
 *  · The ring is put back every second while it lasts, because the canvas may
 *    redraw a block's group and drop anything added to it.
 */
const RC_HOLD_MS = 60e3;
const RC = { prev: {}, hot: {} };

function rcRunLamps() {
  if (typeof rptLampKind !== 'function' || !DOC || !Array.isArray(DOC.blocks)) return [];
  return DOC.blocks.filter(b => b.type === 'statusLamp' && (b.tags || [])[0] && rptLampKind(b) === 'run');
}
function rcName(l) {
  return typeof rptLampLabel === 'function' ? rptLampLabel(l) : l.name || 'Machine';
}
function rcCentre(b) {
  const { W, H } = dims(b);
  return { x: b.x + W / 2, y: b.y + H / 2 };
}
/* The equipment a lamp speaks for: the block carrying the lamp's name, else the nearest equipment. */
function rcEquipFor(l) {
  const name = String(rcName(l)).trim().toLowerCase(),
    eqs = DOC.blocks.filter(b => b !== l && EQ[b.type] && !EQ[b.type].widget && b.type !== 'statusLamp');
  const same = name && eqs.find(b => String(b.name || '').trim().toLowerCase() === name);
  if (same) return same;
  const c = rcCentre(l);
  let best = null,
    bd = 260;
  eqs.forEach(b => {
    const p = rcCentre(b),
      { W, H } = dims(b),
      d = Math.hypot(p.x - c.x, p.y - c.y) - Math.max(W, H) / 2;
    if (d < bd) (bd = d), (best = b);
  });
  return best;
}
function rcValue(l) {
  const raw = typeof lampRaw === 'function' ? lampRaw(l) : (VAL[l.tags[0].id] || {}).v;
  return raw == null || raw === '' ? null : lampBool(raw);
}
/* Put the ring on every highlighted block that still has time left; take it off the rest. */
function rcPaint(now) {
  Object.entries(RC.hot).forEach(([id, h]) => {
    const old = document.getElementById('rc_' + id);
    if (now > h.until || !B(id)) {
      if (old) old.remove();
      delete RC.hot[id];
      return;
    }
    if (old) return;
    const b = B(id),
      g = document.getElementById('bk_' + id);
    if (!g) return;
    const { W, H } = dims(b),
      r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    Object.entries({ id: 'rc_' + id, class: 'rc-ring', x: -12, y: -12, width: W + 24, height: H + 24, rx: 10 }).forEach(([k, v]) => r.setAttribute(k, v));
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    t.textContent = `${h.what} ${h.on ? 'started' : 'stopped'} at ${hms(new Date(h.at))}`;
    r.appendChild(t);
    g.appendChild(r);
  });
}
function rcTick() {
  if (typeof DOC === 'undefined' || !DOC) return;
  const live = typeof PRESENT !== 'undefined' && !!PRESENT,
    now = Date.now(),
    seen = {},
    changed = [];
  rcRunLamps().forEach(l => {
    seen[l.id] = 1;
    // outside the publish view nothing is remembered: values seen in Simulate must not count as
    // "was running" when the publish view opens (a start or stop that never happened)
    if (!live) return void delete RC.prev[l.id];
    const on = rcValue(l),
      was = RC.prev[l.id];
    if (on == null) return;
    if (live && was != null && was !== on) changed.push({ l, on });
    RC.prev[l.id] = on;
  });
  Object.keys(RC.prev).forEach(id => seen[id] || delete RC.prev[id]);
  if (!live) {
    // Leaving the publish view takes every ring away.
    Object.keys(RC.hot).forEach(id => (RC.hot[id].until = 0));
  }
  changed.forEach(({ l, on }) => {
    const h = { until: now + RC_HOLD_MS, at: now, on, what: rcName(l) };
    [l, rcEquipFor(l)].filter(Boolean).forEach(b => (RC.hot[b.id] = h));
  });
  if (changed.length === 1) toast(`${rcName(changed[0].l)} ${changed[0].on ? 'started' : 'stopped'} at ${hms(new Date(now))}`);
  else if (changed.length > 1) toast(`${changed.length} machines started or stopped`);
  rcPaint(now);
}
setInterval(() => {
  try {
    rcTick();
  } catch (e) {
    /* never let the highlight stop the screen; the next second tries again */
  }
}, 1000);
