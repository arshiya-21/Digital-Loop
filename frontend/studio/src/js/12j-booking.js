/*! SandMan Digital Loop Studio — 12j-booking.js
 *  v9.45 — Production booking drives the component on each moulding line.
 *    · DOC.booking = { <line block id>: [row…] }, saved with the loop. A row = one production window:
 *        { d (production day YYYY-MM-DD), sh (A/B/C), comp (ComponentId), s, e (ms), made, unp, poured,
 *          spNew, spBent, spCoal, spWater, bad, batches }  — the columns of the plant's ConsumptionBooking export.
 *    · DOC.plant.shiftStart = start hour of shift A (the booking export uses 08:00 → A 08–16, B 16–00, C 00–08).
 *      Shift C rows carry the production day: 00:00–08:00 is the next calendar morning.
 *    · Lines with booking rows: component, production windows, moulds per shift come from the booking.
 *      Lines without booking rows keep the simulated demo schedule (marked "simulated").
 *    · Sample: ConsumptionBooking 15-Oct-2026 (plant KW), 23 rows, stored on DISA-1 of "Final Version".
 *  Production: TDATA.runs() reads the booking table from the SandMan backend instead (see README). */

/* ConsumptionBooking_15-Oct-2026_TO_15-Oct-2026_KW.xlsx — Date, Shift, ComponentId, StartTime, EndTime,
 * Total Mould Made, Unpoured Mould, New Sand SP, Bentonite SP, Coal Dust SP, Water SP, Boxes Poured, Bad Batches, No of Batches */
const BK_SAMPLE_KW_20261015 = [
  ['A', '32', '08:00', '09:20', 76, 2, 24.85, 35.04, 17.11, 99.45, 74, 2, 22],
  ['A', '42', '09:20', '10:06', 47, 1, 25.15, 34.99, 17.61, 90.85, 46, 2, 15],
  ['A', '31', '10:06', '11:16', 80, 3, 25.0, 35.06, 17.22, 67.32, 77, 1, 23],
  ['A', '42', '11:16', '12:25', 70, 0, 25.05, 35.0, 18.13, 71.67, 70, 3, 24],
  ['A', '45', '12:25', '14:26', 90, 15, 25.07, 35.01, 19.01, 70.75, 75, 0, 28],
  ['A', '42', '14:26', '15:48', 80, 2, 25.0, 34.98, 17.41, 53.0, 78, 0, 24],
  ['A', '45', '15:48', '16:00', 13, 8, 25.25, 35.08, 19.13, 50.25, 5, 0, 4],
  ['B', '45', '16:00', '16:15', 17, 10, 25.0, 34.9, 19.03, 49.0, 7, 1, 5],
  ['B', '2', '16:15', '16:30', 17, 17, 25.0, 35.0, 19.18, 44.5, 0, 0, 6],
  ['B', '2', '16:30', '17:11', 42, 5, 25.0, 35.03, 19.0, 47.23, 37, 0, 13],
  ['B', '42', '17:11', '17:34', 31, 1, 24.67, 35.07, 15.82, 48.5, 30, 1, 7],
  ['B', '29', '17:34', '19:00', 81, 0, 24.95, 35.06, 18.06, 49.55, 81, 4, 26],
  ['B', '42', '19:00', '19:49', 40, 1, 25.0, 34.94, 19.02, 47.75, 39, 1, 13],
  ['B', '44', '19:49', '21:51', 135, 2, 24.96, 35.05, 17.53, 73.62, 133, 1, 27],
  ['B', '42', '21:51', '00:00', 94, 6, 25.02, 35.03, 18.57, 54.88, 88, 0, 41],
  ['C', '42', '00:00', '00:10', 7, 0, 25.33, 34.93, 19.2, 51.0, 7, 0, 3],
  ['C', '32', '00:10', '00:59', 55, 36, 25.0, 35.06, 17.76, 53.8, 19, 0, 15],
  ['C', '32', '01:00', '02:12', 85, 2, 25.23, 34.95, 18.15, 57.55, 83, 3, 25],
  ['C', '42', '02:12', '03:01', 55, 1, 24.88, 34.99, 19.1, 50.47, 54, 0, 17],
  ['C', '29', '03:01', '03:40', 35, 0, 25.25, 34.99, 19.15, 41.42, 35, 1, 13],
  ['C', '9', '03:40', '06:19', 100, 10, 25.0, 29.76, 15.92, 50.83, 90, 1, 31],
  ['C', '42', '06:19', '07:42', 90, 13, 24.96, 35.08, 19.09, 45.07, 77, 1, 29],
  ['C', '49', '07:42', '08:00', 21, 21, 24.71, 35.03, 19.21, 53.29, 0, 0, 7],
];
/* one export row → booking row; times are placed on the production day (before shift A's start = next calendar day) */
function bkRow(day, h0, r) {
  const [y, mo, d] = day.split('-').map(Number),
    at = hm => {
      const [h, m] = hm.split(':').map(Number);
      const t = new Date(y, mo - 1, d, h, m, 0, 0).getTime();
      return h < h0 ? t + 864e5 : t;
    };
  const s = at(r[2]);
  let e = at(r[3]);
  if (e <= s) e += 864e5; // e.g. 21:51 → 00:00
  return { d: day, sh: r[0], comp: String(r[1]), s, e, made: r[4], unp: r[5], spNew: r[6], spBent: r[7], spCoal: r[8], spWater: r[9], poured: r[10], bad: r[11], batches: r[12] };
}
/* the sample goes on DISA-1 of the Final Version loop (once; it is then saved with the loop) */
function bkSeed() {
  if (!DOC || DOC.name !== 'Final Version' || DOC.booking) return false;
  const l1 = DOC.blocks.find(b => b.name === 'DISA-1');
  if (!l1) return false;
  DOC.plant = Object.assign({ shiftStart: 8 }, DOC.plant || {});
  DOC.booking = { [l1.id]: BK_SAMPLE_KW_20261015.map(r => bkRow('2026-10-15', DOC.plant.shiftStart, r)) };
  return true;
}
let BK_DOC = null;
function bkSync() {
  if (!DOC) return;
  if (DOC !== BK_DOC) {
    BK_DOC = DOC;
    if (bkSeed()) {
      try {
        save();
      } catch (e) {}
    }
  }
  const pl = typeof plOn === 'function' && plOn() ? PLANT.shiftStart : null; // v9.49: the plant data's shift times
  const changed = setShiftStart(pl != null ? pl : DOC.plant && DOC.plant.shiftStart != null ? DOC.plant.shiftStart : 6);
  if (changed) {
    if (typeof chainFor === 'function') chainFor.c = {};
    bkShiftLabels();
  }
}
function bkShiftLabels() {
  $$('#rpShifts button').forEach((b, i) => (b.textContent = shiftLabelShort(i)));
}

/* ---------- lookups ---------- */
const bkRows = m => (typeof plRows === 'function' && plRows(m)) || (DOC.booking && m && DOC.booking[m.id]) || null; // v9.49: plant data first (12k)
function bkRowsIn(m, from, to) {
  const R = bkRows(m);
  return R ? R.filter(r => r.e > from && r.s < to) : [];
}
function bkAt(m, t) {
  const R = bkRows(m);
  return R ? R.find(r => t >= r.s && t < r.e) || null : null;
}
/* is this line covered by booking data around time t (the production day)? */
function bkCovers(m, t) {
  const R = bkRows(m);
  if (!R || !R.length) return false;
  const sh = shiftOf(t);
  return R.some(r => r.e > sh.pday + SHIFT_H0 * 3600e3 && r.s < sh.pday + SHIFT_H0 * 3600e3 + 864e5);
}
/* component on a line at time t: booking if the line is booked that day, else the demo schedule */
function compAt(m, t) {
  if (m && bkCovers(m, t)) {
    const r = bkAt(m, t);
    return r ? r.comp : '—';
  }
  return groupAt(t);
}
const compLabel = c => (/^\d+$/.test(String(c)) ? `Comp ${c}` : String(c));
function compSummaryAt(T) {
  const L = moldingMachines().map(m => [m.name, compAt(m, T)]),
    same = L.every(x => x[1] === L[0][1]);
  return same && L.length ? compLabel(L[0][1]) : L.map(([n, c]) => `${n} ${compLabel(c)}`).join(' · ');
}
/* moulds per hour for the shift containing t, from the booking (moulds made ÷ booked time) */
function bkMph(m, t) {
  const sh = shiftOf(t),
    R = bkRowsIn(m, sh.t0, sh.t1);
  if (!R.length) return null;
  const made = R.reduce((a, r) => a + r.made * (Math.min(r.e, sh.t1) - Math.max(r.s, sh.t0)) / (r.e - r.s), 0);
  return made > 0 ? Math.max(1, (made * 3600e3) / SHIFT_MS) : null;
}
/* replay lane segments for a booked line */
function bkLineGrp(m) {
  if (!RP || !bkCovers(m, RP.sh.t0 + 1)) return null;
  return bkRowsIn(m, RP.sh.t0, RP.sh.t1).map(r => ({ a: Math.max(r.s, RP.sh.t0), b: Math.min(r.e, RP.sh.t1), n: r.comp }));
}
/* a stable colour per component id */
function bkCompCol(c, a) {
  let h = 0;
  for (const ch of String(c)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const hue = (h * 47) % 360;
  return a >= 1 ? `hsl(${hue} 55% 42%)` : `hsla(${hue},65%,62%,${a})`;
}

/* ---------- data layer: production runs from the booking ---------- */
const _tdRuns = TDATA.runs.bind(TDATA);
TDATA.runs = function (from, to, lineId) {
  bkSync();
  const out = [];
  moldingMachines()
    .filter(m => !lineId || m.id === lineId)
    .forEach(m => {
      if (bkCovers(m, from + 1) || bkCovers(m, to - 1)) {
        bkRowsIn(m, from, Math.min(to, Date.now())).forEach(r => {
          const s = Math.max(r.s, from),
            e = Math.min(r.e, to, Date.now());
          if (e <= s) return;
          const f = (e - s) / (r.e - r.s),
            md = moldsIn_(m, s, e - 1);
          out.push({ line: m, component: r.comp, start: s, end: e, moulds: Math.round(r.made * f), first: md[0]?.id, last: md[md.length - 1]?.id, conf: 'window', src: 'Production booking', booking: r, part: f < 0.999, casts: md });
        });
      } else _tdRuns(from, to, m.id).forEach(r => out.push(Object.assign(r, { src: 'Simulated schedule' })));
    });
  return out.sort((x, y) => x.start - y.start || x.line.name.localeCompare(y.line.name));
};
TDATA.label = 'Production booking where loaded (DISA-1: 15-Oct-2026 sample); other data simulated — prototype';

/* booking facts in the search results */
if (typeof trResultsHtml === 'function') {
  const _tr = trResultsHtml;
  trResultsHtml = function (R) {
    let h = _tr(R);
    if (!R || R.empty) return h;
    // booking facts under each booked window's component
    R.runs.forEach(r => {
      if (!r.booking) return;
      const b = r.booking,
        tag = `<span class="tr-dot" style="background:${trCol(r.component)}"></span>${esc(r.component)}</td>`;
      h = h.replace(
        tag,
        `<span class="tr-dot" style="background:${trCol(r.component)}"></span><b>${esc(compLabel(r.component))}</b><small class="note bk-f">booked ${b.made} made · ${b.poured} poured · ${b.unp} unpoured${b.bad != null && b.batches != null ? ` · ${b.bad}/${b.batches} bad batches` : b.batches != null ? ` · ${b.batches} mixer batches` : ''}${r.part ? ' · part of window' : ''}</small></td>`,
      );
    });
    return h.replace(/Simulated data — prototype|Production booking where loaded[^.<]*prototype/, esc(TDATA.label));
  };
}

/* keep in step with the loop that is open */
const _enterReplayBK = enterReplay;
enterReplay = function (sh, T) {
  bkSync();
  return _enterReplayBK(sh || lastDoneShift(), T);
};
const _trOpenBK = trOpen;
trOpen = function (q) {
  bkSync();
  return _trOpenBK(q);
};
setInterval(() => {
  try {
    bkSync();
  } catch (e) {}
}, 700);
try {
  bkSync();
} catch (e) {}
