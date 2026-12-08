/*
 * NO DATA ALARM (Digital Loop)
 *
 * In the publish view, a machine whose readings stop bringing new records
 * raises a Critical alarm in the alarm panel:
 *   "DISA-1 — No new data from the plant (last record 2026-11-13 14:20:53)"
 * Nothing is drawn on the machine: the alarm card (and its Locate) says it.
 *
 *  · A machine counts when it has readings linked to the plant database. It is
 *    NO DATA when none of them has brought a new record for ND_SEC — one
 *    reading still changing is enough. The same rule as ORBIX's machine status
 *    (assets/orbix-mstat.js): time since a new value arrived.
 *  · The clock is this browser's (window.dlRecordSeen, live.mjs), not the
 *    plant's record time: the plant database can be on another time zone, and
 *    a fresh reading must never look hours old because of it.
 *  · Opening the screen starts the count, so the alarm comes ND_SEC after
 *    opening when the feed is down, never at once for every machine.
 *  · DOC.mstat.sec overrides ND_SEC (the setting ORBIX uses for the same thing).
 *  · Key nd:<machine id>. evalAlerts leaves it alone (27zk-alert-keep.js); this
 *    module clears it when a new record arrives, or when the publish view is
 *    left (no plant data is expected in Design or Simulate).
 */
const ND_SEC = 300;
// when the publish view of this loop opened — the count starts there, not when the page loaded, so a studio
// left open for an hour does not raise NO DATA on every machine the moment a loop is published or opened
let ndT0 = null,
  ndDoc = null;

function ndSec() {
  const s = DOC && DOC.mstat && +DOC.mstat.sec;
  return Math.max(30, s || ND_SEC);
}
function ndIsMachine(b) {
  const E = b && EQ[b.type];
  return !!E && !E.inst && !E.widget && !/^(statusLamp|areaBox|belt|pipe|line|junction|label|title|textBox|note|notice|legend|clock|kpiTile)$/.test(b.type);
}
const ND_OLD_MS = 24 * 3600e3; // a plant record older than a day is no data at once (wider than any time-zone gap)
function ndLinkedOwn(b) {
  return (b.tags || []).filter(t => REG[t.id] && REG[t.id].link).map(t => t.id);
}
/*
 * The machine's readings: its own, plus those of the tag cards and status lamps that speak for it
 * (the block with the machine's name, else the nearest machine — rcEquipFor, 27zn-run-change.js).
 * Worked out again every 10 s (the drawing rarely changes).
 */
const ND_MAP = { t: 0, n: 0, doc: null, m: new Map() };
function ndLinked(b) {
  const now = Date.now();
  if (now - ND_MAP.t > 10e3 || ND_MAP.n !== DOC.blocks.length || ND_MAP.doc !== DOC) {
    const m = new Map();
    DOC.blocks.forEach(x => {
      const E = EQ[x.type];
      if (!E || !(E.inst || x.type === 'statusLamp')) return;
      const ids = ndLinkedOwn(x);
      if (!ids.length || typeof rcEquipFor !== 'function') return;
      const eq = rcEquipFor(x);
      if (eq) m.set(eq.id, [...(m.get(eq.id) || []), ...ids]);
    });
    Object.assign(ND_MAP, { t: now, n: DOC.blocks.length, doc: DOC, m });
  }
  return [...new Set([...ndLinkedOwn(b), ...(ND_MAP.m.get(b.id) || [])])];
}
/*
 * ms the machine has been without data, or null when it has no linked reading or is fresh.
 * No data when either:
 *   · none of its readings brought a new record for ND_SEC on this screen's clock, or
 *   · the newest record the plant wrote is older than a day (a feed that stopped long ago is
 *     no data from the moment the screen opens, not 5 minutes later).
 */
function ndAge(b, now) {
  if (typeof window.dlRecordSeen !== 'function') return null;
  const ids = ndLinked(b);
  if (!ids.length) return null;
  let seen = ndT0 == null ? now : ndT0,
    at = null;
  ids.forEach(id => {
    const s = window.dlRecordSeen(id),
      a = typeof window.dlRecordAt === 'function' ? window.dlRecordAt(id) : null;
    if (s != null && s > seen) seen = s;
    if (a != null && (at == null || a > at)) at = a;
  });
  if (at != null && now - at >= ND_OLD_MS) return now - at;
  const age = now - seen;
  return age >= ndSec() * 1000 ? age : null;
}
/* the newest record the plant wrote for this machine, as the plant wrote it */
function ndLastText(b) {
  const when = typeof window.dlRecordWhen === 'function' ? ndLinked(b).map(id => window.dlRecordWhen(id)).filter(Boolean).sort().pop() : '';
  return when ? `last record ${when}` : 'no record received';
}
function ndTick() {
  if (typeof DOC === 'undefined' || !DOC || !Array.isArray(DOC.blocks) || typeof raise !== 'function') return;
  const live = typeof PRESENT !== 'undefined' && !!PRESENT,
    now = Date.now();
  if (!live) ndT0 = null;
  else if (ndT0 == null || ndDoc !== DOC) (ndT0 = now), (ndDoc = DOC);
  DOC.blocks.forEach(b => {
    const key = 'nd:' + b.id,
      age = live && ndIsMachine(b) ? ndAge(b, now) : null;
    if (age != null) {
      if (!ALERTS[key] || !ALERTS[key].active) raise(key, 3, { blk: b.id, where: b.name, msg: `No new data from the plant (${ndLastText(b)})`, val: null });
    } else if (ALERTS[key] && ALERTS[key].active) raise(key, 0, {});
  });
  // a machine deleted, or a loop switched, while its NO DATA was active: nothing above walks it any more
  Object.keys(ALERTS).forEach(key => {
    if (key.startsWith('nd:') && ALERTS[key].active && !B(key.slice(3))) raise(key, 0, {});
  });
}
setInterval(() => {
  if (document.hidden) return;
  try {
    ndTick();
  } catch (e) {
    /* never let the check stop the screen; the next try is in 5 s */
  }
}, 5000);
