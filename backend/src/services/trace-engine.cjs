/*! ORBIX component traceability — calculation engine (no dependencies; Node 18+ and browsers)
 *
 * Input
 *   runs:     Production Booking rows, one per run of a component on a moulding line
 *             { line, componentId, componentName, start: ms, end: ms, moulds }
 *             end = the time of the last update for a run still in progress (moulds = moulds so far)
 *   settings: { loops: [{ id, name, mixer, lines: [line…], cycle, pourGap: { line: n } }] }
 *             cycle   = Total Mould Made of ALL lines of the loop added together for one full cycle (moulding → mixer)
 *             pourGap = moulds between the moulding machine and the pouring point, per line
 *
 * Method (no physical box tracking, only counting):
 *   · each run's moulds are spread evenly over its start–end time, so every line has a running mould count
 *   · moulding line: the run in progress now
 *   · pouring line:  the mould that is pourGap moulds behind on the same line
 *   · mixer:         combined count of all lines now − cycle → the moment those moulds were made;
 *                    each line's run at that moment is in the sand entering the mixer, shared by moulding rate
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OrbixTrace = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function prepare(runs) {
    const byLine = {};
    for (const r of runs) {
      const a = +new Date(r.start), b = +new Date(r.end), n = +r.moulds;
      if (!(b > a) || !(n > 0) || !r.line) continue; // zero-length or empty rows carry no time to spread moulds over
      (byLine[r.line] = byLine[r.line] || []).push({ c: r.componentId, name: r.componentName || '', a, b, n, rate: n / (b - a) });
    }
    for (const l in byLine) {
      byLine[l].sort((x, y) => x.a - y.a);
      let cum = 0;
      for (const r of byLine[l]) { r.c0 = cum; cum += r.n; } // moulds made on this line before the run started
    }
    return byLine;
  }

  // moulds made on a line by time t
  // Digital Loop: every run started so far adds what it has made by t — as the markers count
  // (orbix-trace.js boxesAt). Booking rows can overlap in time; counting all earlier runs as
  // finished made the server reach the mixer cycle early and name another component than the screen.
  function countAt(L, t) {
    let n = 0;
    for (const r of L) { if (t <= r.a) break; n += Math.min(r.n, (t - r.a) * r.rate); }
    return n;
  }
  // the run, and the time, of mould number n on a line
  function mouldInfo(L, n) {
    for (const r of L) if (n <= r.c0 + r.n) return { run: r, t: r.a + (n - r.c0) / r.rate, index: Math.ceil(n - r.c0) };
    return null;
  }
  const runAt = (L, t) => L.find(r => t >= r.a && t <= r.b) || null;

  function combinedAt(P, lines, t) { let s = 0; for (const l of lines) s += countAt(P[l] || [], t); return s; }
  function timeAtCombined(P, lines, n, lo, hi) {
    if (n <= 0) return lo;
    if (combinedAt(P, lines, hi) < n) return null;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (combinedAt(P, lines, m) < n) lo = m; else hi = m; }
    return hi;
  }

  /** the state of one loop at time t */
  function loopState(P, loop, t) {
    const lines = loop.lines || [];
    const all = lines.flatMap(l => P[l] || []);
    const t0 = all.length ? Math.min(...all.map(r => r.a)) : t;
    const out = { loop: loop.id, at: t, lines: {}, mixer: { name: loop.mixer || '', cycle: +loop.cycle, combined: 0, mouldedAt: null, parts: [] } };
    for (const l of lines) {
      const L = P[l] || [];
      const made = countAt(L, t), now = runAt(L, t);
      const gap = +((loop.pourGap || {})[l] ?? 18);
      const p = made - gap >= 1 ? mouldInfo(L, made - gap) : null;
      out.lines[l] = {
        mouldsMade: Math.floor(made),
        moulding: now ? { component: now.c, name: now.name, mouldInRun: Math.ceil(made - now.c0), runMoulds: now.n } : null,
        pouring: p ? { component: p.run.c, name: p.run.name, mould: Math.floor(made - gap), mouldedAt: p.t } : null
      };
    }
    const combined = combinedAt(P, lines, t), n = combined - (+loop.cycle || 0);
    out.mixer.combined = Math.floor(combined);
    if (n >= 0 && all.length) { // n = 0: exactly one cycle of booking → the first mould of the data, i.e. the start of the first run
      const tm = timeAtCombined(P, lines, n, t0, t);
      out.mixer.mouldedAt = tm;
      const parts = lines.map(l => { const r = runAt(P[l] || [], tm); return { line: l, component: r ? r.c : null, name: r ? r.name : '', rate: r ? r.rate : 0 }; });
      const tot = parts.reduce((s, x) => s + x.rate, 0) || 1;
      out.mixer.parts = parts.map(x => ({ line: x.line, component: x.component, name: x.name, share: Math.round(x.rate / tot * 1000) / 10 }));
    }
    return out;
  }

  /** when each coming component change reaches the mixer */
  function nextAtMixer(P, loop, t, horizonMs) {
    const lines = loop.lines || [], cy = +loop.cycle || 0, all = lines.flatMap(l => P[l] || []);
    if (!all.length) return [];
    const t0 = Math.min(...all.map(r => r.a)), t1 = Math.max(...all.map(r => r.b)) + (horizonMs || 0);
    const out = [];
    for (const l of lines) {
      let prev = null;
      for (const r of P[l] || []) {
        if (r.c === prev) continue;
        prev = r.c;
        const arr = timeAtCombined(P, lines, combinedAt(P, lines, r.a) + cy, t0, t1);
        if (arr != null && arr > t) out.push({ line: l, component: r.c, name: r.name, arrives: arr });
      }
    }
    return out.sort((a, b) => a.arrives - b.arrives);
  }

  return { prepare, countAt, mouldInfo, combinedAt, timeAtCombined, loopState, nextAtMixer };
});
