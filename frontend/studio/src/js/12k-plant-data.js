/*! SandMan Digital Loop Studio — 12k-plant-data.js
 *  v9.49 — Traceability on real plant data.
 *
 *  The traceability screens ask TDATA for production runs, readings, incidents and castings (12h). Until now TDATA
 *  answered from the simulation. This file lets it answer from the plant's own SandMan tables, loaded as the exports
 *  the database tools produce (CSV, or MySQL Workbench "INSERT" .sql) — exactly the rows the backend would read:
 *    · additive / prepared_sand_extra  one row per mixer batch (compactability at the mixer, water, bentonite …)
 *    · preparedsand                   one row per sand-lab test (moisture, compactability, GCS, permeability …)
 *    · consumption_booking            one row per production window (component, start, end, moulds made / poured)
 *  Times are the process times in the rows (timestamp, or date + time), in the plant's local time. created_on is the
 *  upload time (UTC) and is not used.
 *
 *  A loop reading gets plant history when it is linked to that table + column (Data connection), or — for readings
 *  without a link — by its kind (compactability, moisture, GCS …). Readings with no plant data show "—": nothing is
 *  simulated while plant data is in use.
 *
 *  Incidents: the exports have no alarm log, so incidents are found from the readings and their limits:
 *    · a mixer reading outside its limit for 3 batches in a row (compactability: set point ± tolerance),
 *    · the compactability sensor not measuring (0 or ≥ 80 %) for 2 batches in a row,
 *    · a sand-lab test outside its limit (until the next test),
 *    · no mixer batches for more than 15 minutes.
 *  Limits come from the loop reading when it has one; otherwise from the data (mean ± 3σ) until the plant sets them.
 *  Production: the backend serves the same rows (see README, "Traceability on plant data"). */

const PL_LS = 'sandman-plantdata-v1';
const PL_GAP = 15 * 60e3; // no batch for longer than this = mixer not running
let PLANT = { on: false, ver: 0 };
let PLS = null; // derived index (series, incidents …) for PLANT.ver

/* ---------- what the known SandMan tables hold ---------- */
const PL_TABLES = {
  additive: {
    title: 'Additive — mixer batches',
    kind: 'batch',
    hold: 15 * 60e3,
    detect: c => c.includes('batch_counter') && c.includes('compactability_smc_pct'),
    cols: {
      compactability_smc_pct: ['Compactability at mixer (SMC)', '%', 1, { sp: 'cosp_percentage_pct', tol: 4, bad: [5, 80], watch: 1 }],
      cosp_percentage_pct: ['Compactability set point', '%', 0, { setp: 1 }],
      moisture_smc_pct: ['Return sand moisture at mixer (SMC)', '%', 2, { bad: [0.2, null], watch: 1 }],
      temperature_c: ['Sand temperature at mixer', '°C', 1, { bad: [1, null], watch: 1 }],
      water_actual: ['Water added per batch', 'L', 0],
      total_water_ltr: ['Total water per batch', 'L', 0],
      bentonite_actual: ['Bentonite per batch', 'kg', 1],
      coal_dust_actual: ['Coal dust per batch', 'kg', 1],
      recycle_sand_actual: ['Return sand per batch', 'kg', 0],
      fss_actual: ['New sand (FSS) per batch', 'kg', 1],
      total_seconds: ['Batch time', 's', 0],
      current: ['Mixer current', '', 0],
      batch_counter: ['Batch counter', '', 0, { hide: 1 }],
    },
  },
  preparedsandextra: {
    title: 'Prepared sand extra — mixer batches',
    kind: 'batch',
    hold: 15 * 60e3,
    detect: c => c.includes('co_final_percentage'),
    cols: {
      co_final_percentage: ['Compactability at mixer (final)', '%', 1, { sp: 'cosp_percent', tol: 4, bad: [5, 80] }],
      cosp_percent: ['Compactability set point', '%', 0, { setp: 1 }],
      moisture_percentage: ['Return sand moisture at mixer', '%', 2, { bad: [0.2, null] }],
      temp_st1c: ['Sand temperature at mixer', '°C', 1, { bad: [1, null] }],
      total_water: ['Total water per batch', 'L', 0],
      co1: ['CO1', '', 2],
      total_seconds: ['Batch time', 's', 0],
      current: ['Mixer current', '', 0],
    },
  },
  preparedsand: {
    title: 'Prepared sand — lab tests',
    kind: 'lab',
    hold: 3 * 3600e3,
    detect: c => c.includes('gcs') && c.includes('compactibility'),
    cols: {
      moisture: ['Prepared sand moisture (lab)', '%', 2, { watch: 1 }],
      compactibility: ['Compactability (lab)', '%', 0, { watch: 1 }],
      gcs: ['Green compression strength (lab)', '', 0, { watch: 1 }],
      permeability: ['Permeability (lab)', '', 0, { watch: 1 }],
      active_clay: ['Active clay (lab)', '%', 2, { watch: 1 }],
      loi: ['LOI (lab)', '%', 2],
      volatile_matter: ['Volatile matter (lab)', '%', 2],
      gfn_afs: ['Grain fineness AFS (lab)', '', 1],
      inert_fines: ['Inert fines (lab)', '%', 2],
      total_clay: ['Total clay (lab)', '%', 2],
      temp_of_sand_after_mix: ['Sand temperature after mix (lab)', '°C', 0],
      shear_strength: ['Shear strength (lab)', '', 0],
      split_strength: ['Split strength (lab)', '', 0],
      wet_tensile_strength: ['Wet tensile strength (lab)', '', 1],
      shatter_index_no: ['Shatter index (lab)', '', 0],
      cone_jolt_test: ['Cone jolt (lab)', '', 0],
      oolitics: ['Oolitics (lab)', '', 0],
      friability_index: ['Friability index (lab)', '', 2],
      pH_value: ['pH (lab)', '', 2],
      specimen_weight: ['Specimen weight (lab)', 'g', 0],
      ambient_temp: ['Ambient temperature', '°C', 1],
      relative_humidity: ['Relative humidity', '%', 0],
      volatile_combustible_matter: ['Volatile combustible matter (lab)', '', 0],
    },
  },
  consumptionbooking: {
    title: 'Consumption booking — production windows',
    kind: 'booking',
    detect: c => c.includes('start_time') && c.includes('end_time') && c.includes('total_mould'),
  },
};
const PL_SKIP = /^(pkey|created_by|created_on|deleted|last_updated_by|last_updated_on|version|upload_session_id|foundry_line_id|foundry_line_group_id|foundry_mixer_id|temp_line|date|time|timestamp|shift|component_id|heat_no|file_name|quality_inspector|inventory_detail_json|mixer_name|.*_set_point)$/i;
/* readings without a database link: the plant column that matches their kind */
const PL_ROLE = { compact: 'additive.compactability_smc_pct', moist: 'preparedsand.moisture', gcs: 'preparedsand.gcs', aclay: 'preparedsand.active_clay', perm: 'preparedsand.permeability', btime: 'additive.total_seconds', mcur: 'additive.current' };
const plNorm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const plOn = () => !!(PLANT.on && PLANT.tables);

/* ---------- reading the exports ---------- */
function plCSV(text) {
  const rows = [];
  let row = [],
    f = '',
    q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(f);
      f = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f);
      f = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else f += c;
  }
  if (f !== '' || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows.length ? { cols: rows[0].map(s => s.trim().replace(/^﻿/, '')), rows: rows.slice(1) } : null;
}
/* MySQL Workbench / mysqldump INSERT statements → {cols, rows} (NULL → '') */
function plSQL(text) {
  let cols = null;
  const rows = [];
  const re = /INSERT INTO\s+`?[^`(]*`?\s*\(([^)]*)\)\s*VALUES\s*/gi;
  let m;
  while ((m = re.exec(text))) {
    if (!cols) cols = m[1].split(',').map(s => s.trim().replace(/[`"]/g, ''));
    let i = re.lastIndex,
      row = null,
      f = '';
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === '(' && !row) {
        row = [];
        continue;
      }
      if (!row) {
        if (c === ';') break;
        continue;
      }
      if (c === "'") {
        let s = '';
        for (i++; i < text.length; i++) {
          const d = text[i];
          if (d === '\\') s += text[++i];
          else if (d === "'" && text[i + 1] === "'") {
            s += "'";
            i++;
          } else if (d === "'") break;
          else s += d;
        }
        f = s;
        continue;
      }
      if (c === ',' || c === ')') {
        const v = String(f).trim();
        row.push(v === 'NULL' ? '' : v);
        f = '';
        if (c === ')') {
          rows.push(row);
          row = null;
        }
        continue;
      }
      f += c;
    }
    re.lastIndex = i;
  }
  return cols ? { cols, rows } : null;
}
/* "2026-10-23 00:00:00" + "12:19:46" → local time (ms); also "2026-10-23 12:19:46" or "23-10-2026" */
function plTime(d, t) {
  d = String(d || '').trim();
  if (!d) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(d) || null,
    y,
    mo,
    dd,
    h = 0,
    mi = 0,
    s = 0;
  if (m) [, y, mo, dd, h = 0, mi = 0, s = 0] = m;
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(d))) [, dd, mo, y] = m;
  else return null;
  if (t) {
    const k = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(t).trim());
    if (k) [, h, mi, s = 0] = k;
  }
  return new Date(+y, +mo - 1, +dd, +h, +mi, +s || 0, 0).getTime();
}
/* one parsed export → a table of the plant data (or null when the columns are not recognised) */
function plIngest(file, P) {
  if (!P || !P.cols || !P.rows.length) return null;
  const C = P.cols.map(c => c.trim()),
    lc = C.map(c => c.toLowerCase()),
    ix = n => lc.indexOf(n);
  let key = Object.keys(PL_TABLES).find(k => PL_TABLES[k].detect(lc));
  const def = key ? PL_TABLES[key] : null;
  if (!key) key = plNorm(file.replace(/\.(csv|sql|txt)$/i, '').replace(/^[0-9a-f]{8}-/, ''));
  const iDel = ix('deleted'),
    iTs = ix('timestamp'),
    iD = ix('date'),
    iT = ix('time'),
    iL = ix('foundry_line_id'),
    iSh = ix('shift'),
    iC = ix('component_id');
  P.rows.forEach(r => r.forEach((x, i) => x === 'NULL' && (r[i] = ''))); // CSV exports write NULL as text
  const keep = P.rows.filter(r => !(iDel >= 0 && String(r[iDel]).trim() === '1'));
  if (def && def.kind === 'booking') {
    const g = n => ix(n);
    const out = [];
    keep.forEach(r => {
      const s = plTime(r[iD], r[g('start_time')]);
      let e = plTime(r[iD], r[g('end_time')]);
      if (s == null || e == null) return;
      const num = n => (g(n) >= 0 && r[g(n)] !== '' ? +r[g(n)] : null);
      out.push([iL >= 0 ? String(r[iL] || '1') : '1', s, e, String(r[iC] || '').trim(), num('total_mould'), num('unpoured_mould'), num('no_of_boxes_poured'), iSh >= 0 ? +r[iSh] : null, num('bad_batches'), num('no_of_batches')]);
    });
    out.sort((a, b) => a[1] - b[1]);
    return { key, file, kind: 'booking', title: def.title, n: out.length, rows: out };
  }
  // time series table
  const T = [],
    L = [],
    SH = [],
    CP = [],
    V = {};
  const numCols = C.filter((c, i) => !PL_SKIP.test(c) && keep.some(r => r[i] !== '' && isFinite(+r[i])));
  numCols.forEach(c => (V[c] = []));
  const ord = keep
    .map(r => ({ r, t: iTs >= 0 && r[iTs] ? plTime(r[iTs]) : plTime(r[iD], iT >= 0 ? r[iT] : null) }))
    .filter(o => o.t != null)
    .sort((a, b) => a.t - b.t);
  ord.forEach(({ r, t }) => {
    T.push(t);
    L.push(iL >= 0 ? String(r[iL] || '1') : '1');
    SH.push(iSh >= 0 ? +r[iSh] : null);
    CP.push(iC >= 0 ? String(r[iC] || '').trim() : '');
    numCols.forEach(c => {
      const x = r[C.indexOf(c)];
      V[c].push(x === '' || !isFinite(+x) ? null : +x);
    });
  });
  if (!T.length) return null;
  return { key, file, kind: def ? def.kind : 'other', title: def ? def.title : file, n: T.length, t: T, line: L, sh: SH, comp: CP, cols: V, hold: def ? def.hold : 3600e3 };
}
async function plReadFiles(files) {
  const out = [],
    bad = [];
  for (const f of files) {
    try {
      const text = await f.text();
      const P = /\.sql$/i.test(f.name) || /^\s*(\/\*|--|INSERT)/i.test(text.slice(0, 400)) ? plSQL(text) : plCSV(text);
      const T = plIngest(f.name, P);
      if (T) out.push(T);
      else bad.push(f.name);
    } catch (e) {
      bad.push(f.name);
    }
  }
  return { out, bad };
}

/* ---------- the loaded data: index, series, limits ---------- */
function plShiftStart() {
  if (PLANT.shiftStart != null) return PLANT.shiftStart;
  // which start hour of shift 1 explains the shift numbers in the rows best
  const S = [];
  Object.values(PLANT.tables || {}).forEach(T => {
    if (T.kind === 'booking') T.rows.forEach(r => r[7] && S.push([new Date(r[1]).getHours(), r[7]]));
    else if (T.sh) T.t.forEach((t, i) => T.sh[i] && S.push([new Date(t).getHours(), T.sh[i]]));
  });
  if (!S.length) return 8;
  let best = 0,
    bn = -1;
  for (let h0 = 0; h0 < 24; h0++) {
    const n = S.reduce((a, [h, s]) => a + (Math.floor((((h - h0) % 24) + 24) % 24 / 8) + 1 === s ? 1 : 0), 0);
    if (n > bn) {
      bn = n;
      best = h0;
    }
  }
  return best;
}
function plBuild() {
  const TB = PLANT.tables || {};
  const SER = {},
    lines = new Set();
  let from = Infinity,
    to = -Infinity;
  Object.values(TB).forEach(T => {
    if (T.kind === 'booking') {
      T.rows.forEach(r => {
        lines.add(r[0]);
        if (r[2] > r[1]) {
          from = Math.min(from, r[1]);
          to = Math.max(to, r[2]);
        }
      });
      return;
    }
    T.line.forEach(l => lines.add(l));
    from = Math.min(from, T.t[0]);
    to = Math.max(to, T.t[T.t.length - 1]);
    const def = PL_TABLES[T.key];
    Object.keys(T.cols).forEach(c => {
      const meta = (def && def.cols && def.cols[c]) || [c.replace(/_/g, ' ').replace(/^./, x => x.toUpperCase()), '', 2, {}],
        o = meta[3] || {};
      const v = T.cols[c];
      // valid values (0 / out-of-range readings of a sensor that was not measuring are left out)
      const ok = x => x != null && (!o.bad || ((o.bad[0] == null || x > o.bad[0]) && (o.bad[1] == null || x < o.bad[1])));
      const xs = v.filter(ok);
      if (!xs.length) return;
      const mean = xs.reduce((a, b) => a + b, 0) / xs.length,
        sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / xs.length);
      SER[T.key + '.' + c] = { key: T.key + '.' + c, tk: T.key, col: c, T, label: meta[0], unit: meta[1], d: meta[2], o, ok, mean, sd, n: xs.length, kind: T.kind, hold: T.hold, hide: !!o.hide, setp: !!o.setp };
    });
  });
  // prepared_sand_extra repeats the additive batches: treat its columns as the same readings
  const alias = {};
  if (TB.additive && TB.preparedsandextra) {
    const A = TB.additive,
      X = TB.preparedsandextra,
      ca = A.cols.compactability_smc_pct,
      cx = X.cols.co_final_percentage;
    let same = 0,
      n = 0;
    if (ca && cx)
      X.t.forEach((t, i) => {
        const j = plIdx(A.t, t);
        if (A.t[j] === t) {
          n++;
          if (ca[j] === cx[i]) same++;
        }
      });
    if (n && same / n > 0.95) {
      const P = { co_final_percentage: 'compactability_smc_pct', cosp_percent: 'cosp_percentage_pct', moisture_percentage: 'moisture_smc_pct', temp_st1c: 'temperature_c', total_water: 'total_water_ltr', total_seconds: 'total_seconds', current: 'current' };
      Object.entries(P).forEach(([x, a]) => {
        if (SER['preparedsandextra.' + x] && SER['additive.' + a]) {
          alias['preparedsandextra.' + x] = 'additive.' + a;
          delete SER['preparedsandextra.' + x];
        }
      });
    }
  }
  // mixer stops: gaps between batches
  const bt = TB.additive || TB.preparedsandextra || null,
    gaps = [];
  let med = 0;
  if (bt) {
    const d = [];
    for (let i = 1; i < bt.t.length; i++) d.push(bt.t[i] - bt.t[i - 1]);
    med = d.length ? d.slice().sort((a, b) => a - b)[Math.floor(d.length / 2)] : 0;
    for (let i = 1; i < bt.t.length; i++) if (bt.t[i] - bt.t[i - 1] > PL_GAP) gaps.push([bt.t[i - 1] + med, bt.t[i]]);
  }
  PLS = { ver: PLANT.ver, SER, alias, from, to, lines: [...lines].sort(), gaps, batchMed: med, bt, inc: null, tagMap: null, tagK: '' };
  return PLS;
}
function plS() {
  if (!plOn()) return null;
  if (!PLS || PLS.ver !== PLANT.ver) plBuild();
  return PLS;
}
/* the moulding line (loop block) a SandMan foundry_line_id belongs to */
function plLineBlock(lineId) {
  const mm = moldingMachines().slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const S = plS();
  const id = String(lineId ?? (S && S.lines[0]) ?? '1');
  const want = PLANT.lineMap && PLANT.lineMap[id];
  if (want === '-') return null;
  const b = want ? mm.find(x => x.name === want) : null;
  if (b) return b;
  const k = S ? S.lines.indexOf(id) : 0;
  return mm[Math.max(0, k)] || null;
}
function plLineIdOf(m) {
  const S = plS();
  return S ? S.lines.find(l => plLineBlock(l) === m) ?? null : null;
}
function plMixer() {
  const m = plLineBlock();
  return (m && chainFor(m).mixer) || DOC.blocks.find(b => isMixer(b)) || null;
}
/* booking rows of a moulding line, in the 12j row format */
function plRows(m) {
  if (!plOn() || !m) return null;
  const S = plS();
  const lid = plLineIdOf(m);
  if (lid == null || !PLANT.tables.consumptionbooking) return null;
  if (S.bk && S.bk[m.id]) return S.bk[m.id];
  const BR = PLANT.tables.consumptionbooking.rows.filter(r => r[0] === lid && r[2] > r[1]);
  const bt = S.bt;
  const rows = BR.map(r => {
    // mixer batches during the window (from the batch table), when the booking does not give them
    let batches = r[9];
    if (batches == null && bt) {
      const a = plIdx(bt.t, r[1]),
        b = plIdx(bt.t, r[2]);
      batches = Math.max(0, b - a);
    }
    const sh = shiftOf(r[1] + 1000);
    return { d: trDateStr(sh.pday), sh: sh.L, comp: r[3], s: r[1], e: r[2], made: r[4] ?? 0, unp: r[5] ?? 0, poured: r[6] ?? 0, bad: r[8], batches, plant: 1 };
  });
  (S.bk = S.bk || {})[m.id] = rows;
  return rows;
}
/* first index with t[i] >= x */
function plIdx(T, x) {
  let lo = 0,
    hi = T.length;
  while (lo < hi) {
    const md = (lo + hi) >> 1;
    if (T[md] < x) lo = md + 1;
    else hi = md;
  }
  return lo;
}
/* the reading (series key) behind a loop tag: its database link, else its kind */
function plKeyOf(id) {
  const S = plS();
  if (!S) return null;
  const k = Object.keys(REG).length + ':' + DOC.blocks.length + ':' + (DOC.name || '');
  if (S.tagK !== k) {
    S.tagK = k;
    S.tagMap = {};
    const used = new Set();
    Object.keys(REG).forEach(tid => {
      const L = REG[tid].link;
      if (!L || L.tall) return;
      const col = String(L.col || '');
      if (/^component_id$/i.test(col)) return (S.tagMap[tid] = '@comp');
      let key = plNorm(L.table) + '.' + col;
      if (S.alias[key]) key = S.alias[key];
      const s = S.SER[key] || Object.values(S.SER).find(x => x.tk === plNorm(L.table) && x.col.toLowerCase() === col.toLowerCase());
      if (s) {
        S.tagMap[tid] = s.key;
        used.add(s.key);
      }
    });
    // readings without a link, on the plant's line: by their kind (first one only)
    const m = plLineBlock(),
      C = m ? chainFor(m) : {},
      chain = [C.mixer, C.hopper, m].filter(Boolean);
    chain.forEach(b =>
      b.tags.forEach(x => {
        const t = REG[x.id];
        if (!t || t.link || S.tagMap[x.id]) return;
        const key = PL_ROLE[roleOf(x.id)];
        if (key && S.SER[key] && !used.has(key)) {
          S.tagMap[x.id] = key;
          used.add(key);
        }
      }),
    );
  }
  return S.tagMap[id] || null;
}
function plTagsOf(key) {
  const S = plS();
  if (!S) return [];
  plKeyOf('');
  return Object.keys(S.tagMap).filter(id => S.tagMap[id] === key && REG[id] && tagOwner(id)); // readings on the drawing
}
/* value of a reading at time t: the last value at or before t, while it is still current (batch 15 min, lab 3 h) */
function plVal(key, t) {
  const S = plS();
  if (!S) return null;
  if (key === '@comp') {
    const m = plLineBlock(),
      r = m && bkAt(m, t);
    return r ? +r.comp || null : null;
  }
  const s = S.SER[key];
  if (!s) return null;
  const T = s.T.t,
    V = s.T.cols[s.col];
  let i = plIdx(T, t + 1) - 1;
  for (let k = 0; i >= 0 && k < 6; i--, k++) {
    if (t - T[i] > s.hold) return null;
    if (s.ok(V[i])) return V[i];
  }
  return null;
}
/* set point at row i of a series, for a band limit (L.spKey): same table → same row, else the set point's value then */
function plSp(s, i, L) {
  if (!L || !L.spKey) return null;
  const S = plS(),
    sp = S.SER[L.spKey];
  if (!sp) return null;
  const v = sp.T === s.T ? sp.T.cols[sp.col][i] : plVal(L.spKey, s.T.t[i]);
  return v > 0 ? v : null;
}
/* raw points in [from, to] (+ the value current at "from"), thinned to about n points */
function plPoints(key, from, to, n) {
  const S = plS(),
    s = S && S.SER[key];
  if (!s) return [];
  const T = s.T.t,
    V = s.T.cols[s.col],
    a = plIdx(T, from),
    b = plIdx(T, to + 1),
    out = [];
  if (s.kind === 'lab') {
    const v0 = plVal(key, from);
    if (v0 != null && (a >= T.length || T[a] > from)) out.push({ t: from, v: v0 });
  }
  const step = Math.max(1, Math.floor((b - a) / Math.max(60, (n || 60) * 3)));
  for (let i = a; i < b; i += step) if (s.ok(V[i])) out.push({ t: T[i], v: V[i], i });
  return out;
}

/* ---------- limits: v9.50 — from the alert configuration of the loop reading (02-model alBand / tag limits) ---------- */
function plTagLim(id) {
  const t = REG[id];
  if (!t) return null;
  const base = { tag: id, ll: t.ll ?? null, hh: t.hh ?? null, n: t.alN || 1, nu: t.alNU === 'min' ? 'min' : 'rows', noData: t.alNoData || null, vmin: t.alVmin ?? null, vmax: t.alVmax ?? null, inc: t.alInc !== false, src: 'alert' };
  if (t.alSp && t.alTol != null && REG[t.alSp]) return Object.assign(base, { band: 1, spTag: t.alSp, spKey: plKeyOf(t.alSp), tol: t.alTol, min: null, max: null });
  const mn = t.lo ?? t.ll ?? null,
    mx = t.hi ?? t.hh ?? null;
  return Object.assign(base, { min: mn, max: mx, src: mn != null || mx != null || base.noData || base.vmin != null || base.vmax != null ? 'alert' : 'none' });
}
function plLim(key) {
  for (const id of plTagsOf(key)) {
    const L = plTagLim(id);
    if (L && L.src !== 'none') return L;
  }
  return { min: null, max: null, src: 'none' };
}
function plLimTxt(key, sp) {
  const L = plLim(key),
    s = plS().SER[key];
  if (!L || L.src === 'none') return 'no alert set';
  if (L.band) return `set point${sp != null ? ' ' + fmtN(sp, 0) : ''} ± ${fmtN(L.tol, 1)}`;
  if (L.min == null && L.max == null) return 'no limit';
  return cpSpecTxt({ num: true, min: L.min, max: L.max, d: s ? s.d : 1 });
}
/* one line describing a reading's alert configuration */
function plAlertTxt(id) {
  const t = REG[id],
    L = plTagLim(id);
  if (!t || !L || L.src === 'none') return 'No alert set';
  const P = [];
  if (L.band) P.push(`set point ± ${L.tol}`);
  else if (L.min != null || L.max != null) P.push(cpSpecTxt({ num: true, min: t.lo ?? null, max: t.hi ?? null, d: t.d ?? 1 }) + (t.ll != null || t.hh != null ? ` (alarm ${cpSpecTxt({ num: true, min: t.ll ?? null, max: t.hh ?? null, d: t.d ?? 1 })})` : ''));
  if (L.n > 1) P.push(`${L.n} ${L.nu === 'min' ? 'min' : 'readings'}`);
  if (L.noData) P.push(`no data ${L.noData} min`);
  if (L.vmin != null || L.vmax != null) P.push(`valid ${L.vmin ?? '…'}–${L.vmax ?? '…'}`);
  if (!L.inc) P.push('incidents off');
  return P.join(' · ');
}
/* ---------- where a reading sits on the drawing ---------- */
function plWhere(key) {
  const S = plS(),
    s = S.SER[key];
  const ids = plTagsOf(key);
  for (const id of ids) {
    const o = tagOwner(id);
    if (o && o.b) return o.b;
  }
  if (!s) return null;
  if (s.kind === 'batch') return plMixer();
  // lab: the equipment that carries other readings of the same table, else the moulding line
  const cnt = {};
  Object.keys(S.tagMap || {}).forEach(id => {
    const k = S.tagMap[id];
    if (k.startsWith(s.tk + '.')) {
      const o = tagOwner(id);
      if (o && o.b) cnt[o.b.id] = (cnt[o.b.id] || 0) + 1;
    }
  });
  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
  return (top && B(top[0])) || plLineBlock();
}

/* ---------- incidents: v9.50 — episodes of the alert configuration on the loop readings ---------- */
function plIncAll() {
  const S = plS();
  if (!S) return [];
  plKeyOf('');
  const ids = Object.keys(S.tagMap).filter(id => S.tagMap[id] !== '@comp' && REG[id] && tagOwner(id)?.b);
  const lk = JSON.stringify(ids.map(id => [id, plTagLim(id)]));
  if (S.inc && S.incK === lk) return S.inc;
  const out = [],
    gapSeen = new Set();
  ids.forEach(id => {
    const L = plTagLim(id),
      s = S.SER[S.tagMap[id]];
    if (!L || !L.inc || L.src === 'none' || !s || s.kind === 'other') return;
    const t = REG[id],
      b = tagOwner(id).b,
      W = [b.name],
      T = s.T.t,
      V = s.T.cols[s.col];
    const d = [];
    for (let i = 1; i < T.length; i++) d.push(T[i] - T[i - 1]);
    const med = d.length ? d.slice().sort((x, y) => x - y)[Math.floor(d.length / 2)] : 60e3;
    const valid = v => (L.vmin == null || v >= L.vmin) && (L.vmax == null || v <= L.vmax);
    const sevAt = i => {
      const v = V[i];
      if ((L.hh != null && v >= L.hh) || (L.ll != null && v <= L.ll)) return [3, L.hh != null && v >= L.hh ? 1 : -1];
      if (L.band) {
        const sp = plSp(s, i, L);
        return sp == null ? [0, 0] : v > sp + L.tol ? [2, 1] : v < sp - L.tol ? [2, -1] : [0, 0];
      }
      return L.max != null && v > L.max ? [2, 1] : L.min != null && v < L.min ? [2, -1] : [0, 0];
    };
    const long = r => (L.nu === 'min' ? r.b - r.a >= L.n * 60e3 : r.n >= L.n);
    const lab = s.kind === 'lab';
    const endOf = (r, j) => (lab ? Math.max(Math.min(j < T.length ? T[j] : r.b + 3600e3, r.b + s.hold), r.a + 10 * 60e3) : r.b + med);
    let run = null,
      bad = null;
    const flush = j => {
      if (run && long(run)) {
        const sp = L.band ? plSp(s, run.pi, L) : null;
        out.push({ key: id + '@' + run.a, sk: s.key, tag: id, kind: lab ? 'lab' : 'proc', sev: run.sev, dir: run.dir, start: run.a, end: endOf(run, j), peak: run.peak, sp, n: run.n, where: W, blk: b.id, name: `${t.desc || s.label} ${run.dir > 0 ? 'high' : 'low'}`, lim: L.band ? `set point ${fmtN(sp, t.d ?? 0)} ± ${L.tol}` : plLimTxt(s.key) });
      }
      run = null;
    };
    const flushBad = () => {
      if (bad && long(bad)) out.push({ key: id + '#' + bad.a, sk: s.key, tag: id, kind: 'nomeas', sev: 1, start: bad.a, end: bad.b + med, n: bad.n, where: W, blk: b.id, name: `${t.desc || s.label}: not measuring`, lim: `valid ${L.vmin ?? '…'}–${L.vmax ?? '…'}` });
      bad = null;
    };
    for (let i = 0; i < T.length; i++) {
      if (i && T[i] - T[i - 1] > Math.max(PL_GAP, (L.noData || 0) * 60e3)) {
        flush(i);
        flushBad();
      }
      const v = V[i];
      if (v == null) continue;
      if (!valid(v)) {
        flush(i);
        if (!bad) bad = { a: T[i], n: 0 };
        bad.n++;
        bad.b = T[i];
        continue;
      }
      flushBad();
      const [sv, dir] = sevAt(i);
      if (sv && run && run.dir === dir) {
        run.n++;
        run.b = T[i];
        run.sev = Math.max(run.sev, sv);
        if (dir > 0 ? v > run.peak : v < run.peak) {
          run.peak = v;
          run.pi = i;
        }
      } else {
        flush(i);
        if (sv) run = { a: T[i], b: T[i], n: 1, dir, sev: sv, peak: v, pi: i };
      }
    }
    flush(T.length);
    flushBad();
    // no data: the source stopped sending (for a batch table: the mixer made no batches)
    if (L.noData)
      for (let i = 1; i < T.length; i++) {
        const g = T[i] - T[i - 1];
        if (g <= L.noData * 60e3) continue;
        const a = T[i - 1],
          k = s.tk + '@' + a;
        if (gapSeen.has(k)) continue;
        gapSeen.add(k);
        const dur = g; // from the last value to the next one
        out.push({ key: 'gap@' + k, sk: s.key, tag: id, kind: 'gap', sev: 2, start: a, end: T[i], where: W, blk: b.id, name: s.kind === 'batch' ? (dur > 8 * 3600e3 ? `Mixer not running (${fmtDur(dur)})` : `No mixer batches for ${fmtDur(dur)}`) : `${t.desc || s.label}: no data for ${fmtDur(dur)}`, lim: `no data after ${L.noData} min` });
      }
  });
  out.sort((x, y) => x.start - y.start);
  S.inc = out;
  S.incK = lk;
  return out;
}
/* "Suggest from data": limits for a reading from its plant values, written into its alert configuration */
function plSuggest(id, b) {
  const S = plS(),
    key = plKeyOf(id),
    s = S && key && S.SER[key],
    t = REG[id];
  if (!s || !t) return false;
  const r = x => +x.toFixed(Math.max(0, s.d));
  if (t.typ == null || !isFinite(t.typ)) t.typ = r(s.mean);
  t.d = s.d; // the data's own precision
  if (!t.unit && s.unit) t.unit = s.unit;
  // a set point on the same equipment (e.g. compactability set point next to compactability) → set point ± tolerance
  const spCol = s.o.sp,
    owner = b || tagOwner(id)?.b,
    spTag = spCol && owner ? owner.tags.map(x => x.id).find(x => plKeyOf(x) === s.tk + '.' + spCol || plKeyOf(x) === (S.alias[s.tk + '.' + spCol] || '')) : null;
  ['ll', 'lo', 'hi', 'hh', 'alSp', 'alTol'].forEach(k => delete t[k]);
  if (spTag) {
    const sp = s.T.cols[spCol],
      dv = [];
    s.T.cols[s.col].forEach((v, i) => v != null && s.ok(v) && sp[i] > 0 && dv.push(v - sp[i]));
    const m = dv.reduce((a, x) => a + x, 0) / dv.length,
      sd = Math.sqrt(dv.reduce((a, x) => a + (x - m) * (x - m), 0) / dv.length);
    t.alSp = spTag;
    t.alTol = Math.max(0.5, Math.round(2 * sd * 2) / 2);
  } else if (s.sd > 0) {
    t.lo = r(s.mean - 2 * s.sd);
    t.hi = r(s.mean + 2 * s.sd);
    t.ll = r(s.mean - 3 * s.sd);
    t.hh = r(s.mean + 3 * s.sd);
  }
  t.alN = s.kind === 'batch' ? 3 : 1;
  t.alNU = 'rows';
  if (s.kind === 'batch') t.alNoData = 15;
  else delete t.alNoData;
  if (s.o.bad) {
    t.alVmin = s.o.bad[0];
    if (s.o.bad[1] != null) t.alVmax = s.o.bad[1];
    else delete t.alVmax;
  }
  t.alInc = true;
  t.limSug = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  if (S) S.inc = null;
  return true;
}
const plIncIn = (from, to) => plIncAll().filter(i => i.end > from && i.start < to);
function plIncTitle(i) {
  if (i.kind === 'proc' || i.kind === 'lab') {
    const s = plS().SER[i.sk];
    return `${i.name} — ${i.dir > 0 ? 'up to' : 'down to'} ${fmtN(i.peak, s.d)} ${s.unit}`.trim();
  }
  return i.name;
}
/* is the mixer stopped at t (inside a gap between batches)? */
function plInGap(t) {
  const S = plS();
  return !!S && S.gaps.some(([a, b]) => t >= a && t < b);
}
/* the mixer batch that made the sand of a mould moulded at t (sand travel time DELAY.sand) */
function plBatchAt(t) {
  const S = plS(),
    bt = S && S.bt;
  if (!bt) return null;
  const i = plIdx(bt.t, t + 1) - 1;
  if (i < 0 || t - bt.t[i] > PL_GAP) return null;
  const g = c => (bt.cols[c] ? bt.cols[c][i] : null);
  return { i, t: bt.t[i], no: g('batch_counter'), comp: g('compactability_smc_pct') ?? g('co_final_percentage'), sp: g('cosp_percentage_pct') ?? g('cosp_percent'), moist: g('moisture_smc_pct') ?? g('moisture_percentage'), temp: g('temperature_c') ?? g('temp_st1c'), water: g('water_actual') ?? g('total_water'), bent: g('bentonite_actual'), coal: g('coal_dust_actual'), ret: g('recycle_sand_actual'), fss: g('fss_actual'), secs: g('total_seconds'), comp_id: bt.comp ? bt.comp[i] : '' };
}
/* the last sand-lab test before t (within 3 h) */
function plLabAt(t) {
  const T = PLANT.tables && PLANT.tables.preparedsand;
  if (!T) return null;
  const i = plIdx(T.t, t + 1) - 1;
  if (i < 0 || t - T.t[i] > 3 * 3600e3) return null;
  const g = c => (T.cols[c] ? T.cols[c][i] : null);
  return { t: T.t[i], moist: g('moisture'), comp: g('compactibility'), gcs: g('gcs'), perm: g('permeability'), aclay: g('active_clay') };
}

/* ---------- data checks (what the data itself shows about its quality) ---------- */
function plChecks() {
  const S = plS(),
    TB = PLANT.tables,
    out = [];
  if (!S) return out;
  const day = t => new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  const bt = S.bt;
  if (bt) {
    const c = bt.cols.compactability_smc_pct || bt.cols.co_final_percentage;
    if (c) {
      const n = c.filter(v => v != null && (v <= 5 || v >= 80)).length;
      if (n) out.push(['warn', `Compactability at the mixer reads 0 or ≥ 80 % in ${n} batches — the sensor was not measuring. Those batches are left out of limits and charts.`]);
    }
    const spc = bt.cols.cosp_percentage_pct || bt.cols.cosp_percent;
    if (spc) {
      const n = spc.filter(v => v === 0).length;
      if (n) out.push(['warn', `${n} batch${n > 1 ? 'es have' : ' has'} compactability set point 0.`]);
    }
    const long = S.gaps.filter(([a, b]) => b - a > 8 * 3600e3),
      short = S.gaps.length - long.length;
    out.push(['info', `Mixer batches every ${fmtN(S.batchMed / 60e3, 1)} min (median). ${short} stop${short === 1 ? '' : 's'} of 15 min – 8 h${long.length ? `; not running ${long.map(([a, b]) => `${day(a)} ${fmtHM(a)} → ${day(b)} ${fmtHM(b)}`).join(', ')}` : ''}.`]);
  }
  if (TB.additive && TB.preparedsandextra) {
    const A = TB.additive,
      X = TB.preparedsandextra,
      ca = A.cols.compactability_smc_pct,
      cx = X.cols.co_final_percentage;
    if (ca && cx) {
      let same = 0,
        n = 0;
      X.t.forEach((t, i) => {
        const j = plIdx(A.t, t);
        if (A.t[j] === t) {
          n++;
          if (ca[j] === cx[i]) same++;
        }
      });
      if (n && same / n > 0.95) out.push(['info', `prepared_sand_extra repeats the additive batches (${same} of ${X.n} rows have the same time and values), so its readings are treated as the additive ones. One of the two tables is enough; its only extra column is co1.`]);
    }
  }
  const lab = TB.preparedsand;
  if (lab) {
    const days = new Set(lab.t.map(t => new Date(t).toDateString())).size;
    out.push(['info', `Sand lab: ${lab.n} tests over ${days} days (about ${Math.round(lab.n / Math.max(1, days))} a day). Between tests the last result is shown, for up to 3 h.`]);
    const sparse = ['active_clay', 'loi', 'gfn_afs', 'inert_fines'].filter(c => lab.cols[c]).map(c => [c, lab.cols[c].filter(v => v != null).length]).filter(([, k]) => k < lab.n * 0.5);
    if (sparse.length) out.push(['info', `Tested less often: ${sparse.map(([c, k]) => `${c} (${k} tests)`).join(', ')}.`]);
    const g = lab.cols.gcs;
    if (g) {
      const mean = g.filter(v => v != null).reduce((a, b, _, A) => a + b / A.length, 0);
      const tg = plTagsOf('preparedsand.gcs').map(id => REG[id]).find(t => t && /N\/cm/i.test(t.unit || ''));
      if (mean > 500 && tg) out.push(['warn', `GCS values are about ${fmtN(mean, 0)} — that is g/cm² (≈ ${fmtN(mean * 0.00980665, 1)} N/cm²). The loop reading ${tg.id} says N/cm².`]);
    }
  }
  const bk = TB.consumptionbooking;
  if (bk) {
    const zero = bk.rows.filter(r => r[2] <= r[1]),
      over = bk.rows.filter(r => r[6] != null && r[4] != null && r[6] > r[4]);
    if (zero.length) out.push(['warn', `Booking: ${zero.length} row${zero.length > 1 ? 's' : ''} start and end at the same time (e.g. ${day(zero[0][1])} ${fmtHM(zero[0][1])}, ${zero[0][4]} moulds) — they cannot be placed on the timeline and are left out.`]);
    if (over.length) out.push(['warn', `Booking: ${over.length} row${over.length > 1 ? 's' : ''} with more moulds poured than made (carried over from the previous window).`]);
    out.push(['info', `Components are IDs only (e.g. ${bk.rows[bk.rows.length - 1][3]}). A component list (ID → name) would show names.`]);
  }
  out.push(['info', `Times: the process time in each row (timestamp, or date + time) is used. created_on is the upload time in UTC (5½ h behind) and is not used.`]);
  if (S.lines.length === 1) out.push(['info', `One moulding line in the data (foundry_line_id ${S.lines[0]}) and one mixer.`]);
  out.push(['info', `Mould ↔ sand batch is linked by time: sand mixed about ${Math.round(DELAY.sand / 60e3)} min before moulding (assumed — the real travel time from mixer to moulding line is needed).`]);
  return out;
}

/* ---------- save / restore ---------- */
function plPack() {
  return JSON.stringify({ v: 1, on: PLANT.on, files: PLANT.files, loaded: PLANT.loaded, shiftStart: PLANT.shiftStart, lineMap: PLANT.lineMap || {}, tables: PLANT.tables });
}
function plStore() {
  try {
    if (PLANT.tables) localStorage.setItem(PL_LS, plPack());
    else localStorage.removeItem(PL_LS);
  } catch (e) {
    toast('Plant data is used now but is too large to keep in this browser — load it again next time');
  }
}
function plRestore(o) {
  if (!o || !o.tables) return false;
  PLANT = { on: o.on !== false, files: o.files || [], loaded: o.loaded, shiftStart: o.shiftStart, lineMap: o.lineMap || {}, tables: o.tables, ver: (PLANT.ver || 0) + 1 };
  return true;
}
function plChanged() {
  PLANT.ver = (PLANT.ver || 0) + 1;
  PLS = null;
  if (typeof _shC !== 'undefined') _shC = null;
  if (typeof chainFor === 'function') chainFor.c = {};
  if (typeof TRC !== 'undefined') TRC.clear();
  TRH.res = null;
  bkSync();
  plStore();
  if (RP) enterReplay(shiftOf(Math.min(RP.T, Date.now())), RP.T);
}

/* ---------- TDATA on plant data ---------- */
const _tdSeriesPL = TDATA.series.bind(TDATA),
  _tdIncPL = TDATA.incidents.bind(TDATA),
  _tdRunsPL = TDATA.runs;
TDATA.series = function (tagId, from, to, n) {
  if (!plOn()) return _tdSeriesPL(tagId, from, to, n);
  const k = plKeyOf(tagId);
  return k && k !== '@comp' ? plPoints(k, from, to, n).map(p => ({ t: p.t, v: p.v })) : [];
};
TDATA.incidents = function (from, to) {
  if (!plOn()) return _tdIncPL(from, to);
  return plIncIn(from, to).map(i => ({ key: i.key, name: plIncTitle(i), start: i.start, end: i.end, roles: [], where: i.where, pl: i }));
};
TDATA.runs = function (from, to, lineId) {
  const R = _tdRunsPL.call(TDATA, from, to, lineId);
  return plOn() ? R.filter(r => r.booking && r.booking.plant) : R;
};
Object.defineProperty(TDATA, 'label', {
  configurable: true,
  get() {
    if (!plOn()) return TDATA._label;
    const S = plS();
    return `Plant data — ${(PLANT.files || []).length} SandMan exports, ${fmtDT(S.from)} → ${fmtDT(S.to)}`;
  },
  set(v) {
    TDATA._label = v;
  },
});
TDATA._label = 'Production booking where loaded (DISA-1: 15-Oct-2026 sample); other data simulated — prototype';
Object.defineProperty(TDATA, 'source', {
  configurable: true,
  get: () => (plOn() ? 'plant' : 'simulation'),
  set() {},
});
const fmtDT = t => `${new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} ${fmtHM(t)}`;

/* ---------- the rest of the app on plant data ---------- */
const _histValPL = histVal;
histVal = function (id, t) {
  if (!plOn()) return _histValPL(id, t);
  const k = plKeyOf(id);
  return k ? plVal(k, t) : null;
};
const _tagTxtPL = tagTxt;
tagTxt = function (id) {
  if (plOn() && RP && plKeyOf(id) === '@comp') {
    const m = plLineBlock(),
      c = m ? compAt(m, RP.T) : null;
    return c && c !== '—' ? compLabel(c) : '—';
  }
  return _tagTxtPL(id);
};
const _stoppedAtPL = stoppedAt;
stoppedAt = function (b, t) {
  if (!plOn()) return _stoppedAtPL(b, t);
  const S = plS();
  if (t < S.from || t > S.to) return false;
  if (b === plMixer()) return plInGap(t);
  if (traceStage(b) === 'mold') {
    const R = plRows(b);
    return !!R && !bkAt(b, t);
  }
  return false;
};
const _moldAtPL = moldAt;
moldAt = function (m, sh, i) {
  const md = _moldAtPL(m, sh, i);
  if (md && plOn()) {
    md.defect = false;
    md.cause = null;
    const bt = plBatchAt(md.sandT);
    md.batch = bt ? `Batch ${bt.no ?? ''} · ${fmtHM(bt.t)}`.replace('Batch  ·', 'Batch ·') : '—';
    md.heat = '—';
    md.pb = bt;
  }
  return md;
};
const _lastDonePL = lastDoneShift;
lastDoneShift = function () {
  if (!plOn()) return _lastDonePL();
  const S = plS(),
    end = Math.min(Date.now(), S.to + 1);
  return shiftOf(shiftOf(end).t0 - 1);
};
const _shiftOfPL = shiftOf_;
shiftOf_ = function (t) {
  const s = _shiftOfPL(t);
  if (plOn()) {
    s.no = 'ABC'.indexOf(s.L) + 1;
    s.label = s.label.replace(/^Shift [ABC]/, 'Shift ' + s.no);
  }
  return s;
};
const _shiftLabelPL = shiftLabelShort;
shiftLabelShort = function (i) {
  return plOn() ? `${i + 1} · ${shiftHH(SHIFTS[i][1])}–${shiftHH(SHIFTS[i][1] + 8)}` : _shiftLabelPL(i);
};

/* how the readings behaved in the search windows */
const _trCondPL = trConditions;
trConditions = function (res) {
  if (!plOn()) return _trCondPL(res);
  const S = plS(),
    W = res.runs.length ? res.runs.map(r => [r.start, r.end]) : [[res.from, res.to]];
  const rows = [];
  Object.values(S.SER).forEach(s => {
    if (s.hide || s.setp || s.kind === 'other') return;
    const tags = plTagsOf(s.key);
    if (!tags.length) return; // v9.50: readings on the drawing, with their alert limits
    if (s.tk === 'preparedsandextra' && S.SER['additive.' + s.col.replace('co_final_percentage', 'compactability_smc_pct')]) return;
    const L = plLim(s.key),
      lag = s.kind === 'batch' ? DELAY.sand : 0;
    let n = 0,
      out = 0,
      mn = Infinity,
      mx = -Infinity,
      sum = 0;
    const sps = {};
    W.forEach(([a, b]) =>
      plPoints(s.key, a - lag, b - lag, 1e6).forEach(p => {
        n++;
        sum += p.v;
        mn = Math.min(mn, p.v);
        mx = Math.max(mx, p.v);
        if (L.band) {
          const sp = p.i != null ? plSp(s, p.i, L) : null;
          if (sp != null) {
            sps[sp] = (sps[sp] || 0) + 1;
            if (Math.abs(p.v - sp) > L.tol) out++;
          }
        } else if ((L.min != null && p.v < L.min) || (L.max != null && p.v > L.max)) out++;
      }),
    );
    if (!n) return;
    let LL = { min: L.min, max: L.max };
    if (L.band) {
      const sp = +(Object.entries(sps).sort((a, b) => b[1] - a[1])[0] || [null])[0];
      LL = sp ? { min: sp - L.tol, max: sp + L.tol, spTxt: `set point ${Object.keys(sps).join(' / ')} ± ${L.tol}` } : { min: null, max: null };
    }
    const dur = W.reduce((a, [x, y]) => a + (y - x), 0),
      where = plWhere(s.key);
    rows.push({ id: tags[0] || null, name: s.label, where: where ? where.name : '—', role: '', unit: s.unit, d: s.d, L: LL, min: mn, max: mx, avg: sum / n, outPct: (100 * out) / n, outMin: Math.round(((out / n) * dur) / 60e3), def: false, n });
  });
  return rows.sort((a, b) => b.outPct - a.outPct || a.name.localeCompare(b.name));
};
const _trResPL = trResultsHtml;
trResultsHtml = function (R) {
  let h = _trResPL(R);
  if (!plOn() || !R || R.empty) return h;
  return h
    .replace(/starting limit/g, 'limit from the data')
    .replace(/Shift ([ABC])\b/g, (m, L) => 'Shift ' + ('ABC'.indexOf(L) + 1))
    .replace('</table></div><p class="note">Mixer readings', '</table></div><p class="note">Plant readings over the windows. Mixer readings');
};
const _trHomePL = trHomeHtml;
trHomeHtml = function () {
  if (!plOn()) return _trHomePL();
  const S = plS(),
    to = S.to,
    inc = plIncIn(to - 864e5, to).reverse().slice(0, 8);
  return `<div class="tr-home">
 <section class="tr-card"><h4>How to use it</h4><ol class="tr-how"><li><b>Pick a day and period</b> — what was made, which sand made it and how the readings behaved.</li><li><b>Add a component</b> to see only its production windows (from the consumption booking).</li><li><b>Replay</b> a window to see the loop at that time and trace a mould to its sand batch.</li></ol><p class="note">Plant data from ${fmtDT(S.from)} to ${fmtDT(S.to)}. <button class="lb" id="plOpen2">Plant data…</button></p></section>
 <section class="tr-card"><h4>Incidents in the last 24 hours of the data</h4>${
   inc.length
     ? inc.map(i => `<button class="tr-inc" data-tri="${i.start}|${i.end}"><b>${esc(plIncTitle(i))}</b><span class="mono">${trDay(i.start)} ${trHM(i.start)}–${trHM(i.end)}</span><small>${esc(i.where.join(' · ') || '—')}${i.lim ? ' · limit ' + esc(i.lim) : ''}</small></button>`).join('')
     : '<p class="note">None.</p>'
 }</section></div>`;
};
const _trRenderPL = trRender;
trRender = function () {
  _trRenderPL();
  const hb = $('#trRoot .tr-hb');
  if (hb && !$('#plOpen')) {
    hb.insertAdjacentHTML('afterbegin', `<button class="ib ${plOn() ? 'pl-on' : ''}" id="plOpen" title="Load the plant's SandMan data for traceability">${plOn() ? '● Plant data' : 'Plant data…'}</button>`);
    $('#plOpen').onclick = () => plDialog(() => trOpen());
  }
  const o2 = $('#plOpen2');
  if (o2) o2.onclick = () => plDialog(() => trOpen());
  if (plOn()) {
    const d = $('#trDate');
    if (d) {
      d.min = trDateStr(plS().from);
      d.max = trDateStr(Math.min(Date.now(), plS().to));
    }
  }
};
/* the custom period: production day starts at shift 1 */
const _trBindPL = trBind;
trBind = function () {
  _trBindPL();
  if (!plOn()) return;
  $$('#trRoot [data-tri]').forEach(
    b =>
      (b.onclick = () => {
        const [s, e] = b.dataset.tri.split('|').map(Number),
          pad = 30 * 60e3;
        const sh = shiftOf(s - pad);
        Object.assign(TRH.q, { date: trDateStr(sh.pday), period: 'custom', from: trHM(s - pad), to: trHM(Math.min(e + pad, sh.pday + SHIFT_H0 * 3600e3 + 864e5 - 60e3)), comp: '', defect: '' });
        trRender();
        trGo();
      }),
  );
  $$('#trRoot [data-trq]').forEach(b => {
    const k = b.dataset.trq;
    if (k === 'y' || k === 'today')
      b.onclick = () => {
        const end = Math.min(Date.now(), plS().to);
        Object.assign(TRH.q, trReadQ(), { date: trDateStr(shiftOf(k === 'y' ? end - 864e5 : end).pday), period: 'day' });
        trRender();
        trGo();
      };
  });
};

/* ---------- replay (the Traceability workspace) on plant data ---------- */
const _briPL = buildReplayIndex;
buildReplayIndex = function () {
  _briPL.apply(this, arguments);
  if (!plOn() || !RP) return;
  const { t0, t1 } = RP;
  RP.grp = [];
  RP.stops.forEach(o => (o.iv = o.iv.filter(([a, b]) => b - a >= 10 * 60e3))); // day-end gaps of a few minutes are not stops
  const keep = RP.ev.filter(e => e.kind === 'alm'),
    ev = [...keep];
  plIncIn(t0, t1).forEach(i =>
    ev.push({ t: Math.max(i.start, t0), t2: Math.min(i.end, t1), kind: 'inc', sev: i.sev || 2, where: i.where[0] || 'Plant', blk: i.blk, msg: plIncTitle(i), inc: { fx: {} }, pl: i }),
  );
  // component changes (booking) and set point changes (mixer)
  const m = plLineBlock(),
    R = m ? bkRowsIn(m, t0, t1) : [];
  R.forEach((r, k) => {
    if (r.s > t0 && (!k || R[k - 1].comp !== r.comp)) ev.push({ t: r.s, kind: 'grp', sev: 0, where: m.name, msg: `${compLabel(r.comp)} started` });
  });
  const S = plS(),
    bt = S.bt,
    spc = bt && (bt.cols.cosp_percentage_pct || bt.cols.cosp_percent);
  if (spc) {
    const a = plIdx(bt.t, t0),
      b = plIdx(bt.t, t1 + 1);
    for (let i = Math.max(1, a); i < b; i++)
      if (spc[i] > 0 && spc[i - 1] > 0 && spc[i] !== spc[i - 1]) ev.push({ t: bt.t[i], kind: 'grp', sev: 0, where: plMixer()?.name || 'Mixer', msg: `Compactability set point ${spc[i - 1]} → ${spc[i]} %` });
  }
  RP.stops.forEach(o =>
    o.iv.forEach(([a, b]) => ev.push({ t: a, t2: b, kind: 'stop', sev: 2, where: o.m.name, blk: o.m.id, msg: `${o.m.name} — no production booked` })),
  );
  ev.sort((a, b) => a.t - b.t);
  RP.ev = ev;
  RP.find = [];
  ev.filter(e => e.kind === 'inc').forEach(e => {
    const lag = e.pl.kind === 'lab' ? 0 : DELAY.sand;
    RP.find.push({ kind: 'inc', e, t: e.t, title: e.msg, range: `${fmtHM(e.t)}–${fmtHM(e.t2)}`, detail: e.pl.lim ? `Limit ${esc(e.pl.lim)}` : '', win: [e.t + lag, e.t2 + lag], blk: e.blk });
  });
  RP.stops.forEach(o =>
    o.iv.forEach(([a, b]) => RP.find.push({ kind: 'stop', t: a, title: `${o.m.name} — no production booked`, range: `${fmtHM(a)}–${fmtHM(b)}`, detail: `No booking row for ${fmtDur(b - a)}.`, blk: o.m.id })),
  );
  RP.find.sort((a, b) => a.t - b.t);
};
/* defects are not linked (v9.46): no "Defect spikes" filter in the Events tab */
const _rpPanePL = rpPane;
rpPane = function (b) {
  const h = _rpPanePL(b);
  return RPT === 'ev' ? h.replace(/<button class="fchip[^"]*" data-rf="spike">[^<]*<\/button>/, '') : h;
};
/* readings of a plant incident: the reading itself and what moved with it */
const PL_REL = {
  'additive.compactability_smc_pct': ['additive.water_actual', 'additive.moisture_smc_pct', 'additive.temperature_c', 'additive.bentonite_actual'],
  'additive.temperature_c': ['additive.moisture_smc_pct', 'additive.water_actual', 'additive.compactability_smc_pct'],
  'additive.moisture_smc_pct': ['additive.water_actual', 'additive.compactability_smc_pct', 'additive.temperature_c'],
  'preparedsand.moisture': ['preparedsand.compactibility', 'additive.water_actual', 'additive.moisture_smc_pct'],
  'preparedsand.compactibility': ['preparedsand.moisture', 'additive.compactability_smc_pct'],
  'preparedsand.gcs': ['preparedsand.active_clay', 'additive.bentonite_actual', 'preparedsand.moisture'],
  'preparedsand.permeability': ['preparedsand.compactibility', 'preparedsand.moisture'],
  'preparedsand.active_clay': ['additive.bentonite_actual', 'preparedsand.gcs'],
};
const _twReadPL = twReadingsFor;
twReadingsFor = function (f) {
  const i = f.e && f.e.pl;
  if (!i) return _twReadPL(f);
  const S = plS(),
    keys = [i.sk, ...(PL_REL[i.sk] || [])].filter(k => k && S.SER[k]),
    rows = [];
  if (i.kind === 'gap') {
    ['additive.compactability_smc_pct', 'additive.temperature_c'].filter(k => S.SER[k]).forEach(k => keys.push(k));
  }
  keys.forEach((k, n) => {
    const s = S.SER[k],
      before = plPoints(k, i.start - 40 * 60e3, i.start - 1, 40),
      during = plPoints(k, i.start, i.end, 200);
    if (!before.length || !during.length) return;
    const b0 = before.slice(-6).reduce((a, p) => a + p.v, 0) / Math.min(6, before.length),
      avg = during.reduce((a, p) => a + p.v, 0) / during.length,
      dir = n === 0 && i.dir ? i.dir : avg >= b0 ? 1 : -1,
      peak = dir < 0 ? Math.min(...during.map(p => p.v)) : Math.max(...during.map(p => p.v));
    const L = plLim(k),
      sp = L.band ? plSp(s, during[0].i, L) : null,
      LL = L.band ? (sp != null ? { min: sp - L.tol, max: sp + L.tol } : { min: null, max: null }) : { min: L.min, max: L.max };
    rows.push({ id: plTagsOf(k)[0] || null, name: s.label, where: plWhere(k)?.name || '—', unit: s.unit, d: s.d, before: b0, peak, dir, L: LL, out: (LL.min != null && peak < LL.min) || (LL.max != null && peak > LL.max), move: 0 });
  });
  return rows.slice(0, 5);
};
const _twFactsPL = twFacts;
twFacts = function (f) {
  const F = _twFactsPL(f);
  if (f.e && f.e.pl) F.where = f.e.pl.where;
  return F;
};
const _twCardPL = twCard;
twCard = function (f, i) {
  const h = _twCardPL(f, i);
  if (!(f.e && f.e.pl && f.e.pl.lim)) return h;
  const L = f.e.pl.sk ? plLim(f.e.pl.sk) : null;
  return h.replace(/(<div class="tw-h">.*?<\/div>)/, `$1<div class="tw-lim note">${esc(f.e.pl.lim)} · from the alert on ${esc(f.e.pl.tag || '')}</div>`);
};
/* equipment tab: defects are not linked — drop the defect tiles and columns */
const _traceTabPL = traceTab;
traceTab = function (b) {
  let h = _traceTabPL(b);
  if (!plOn()) return h;
  return h
    .replace(/<div class="tile2"><span>Defects<\/span>.*?<\/div>/, '')
    .replace(/<div class="tile2"><span>Defect rate<\/span>.*?<\/div>/, '')
    .replace(/<th>Defects<\/th>/g, '')
    .replace(/<td class="num ?[a-z0-9]*">\d+<\/td><\/tr>/g, '</tr>')
    .replace(/<th>Result<\/th>/g, '')
    .replace(/<td><span class="chip sv0">OK<\/span><\/td>/g, '')
    .replace('<th>Group</th>', '<th>Component</th>');
};

/* ---------- a mould and the sand that made it ---------- */
const _openGenPL = openGenealogy;
openGenealogy = function (md) {
  if (!plOn()) return _openGenPL(md);
  const bt = md.pb || plBatchAt(md.sandT),
    lab = plLabAt(md.t),
    m = md.m,
    r = bkAt(m, md.t),
    C = md.C;
  const kv = (k, v, cls) => `<div class="kv"><span>${esc(k)}</span><b class="${cls || ''}">${v}</b></div>`;
  const chk = (key, v, sp) => {
    const L = plLim(key);
    if (v == null || !L || L.src === 'none') return '';
    if (L.band) return sp != null && Math.abs(v - sp) > L.tol ? 'tx3' : 'tx0';
    return (L.min != null && v < L.min) || (L.max != null && v > L.max) ? 'tx3' : 'tx0';
  };
  const n = (v, d, u) => (v == null ? '—' : `${fmtN(v, d)}${u ? ' ' + u : ''}`);
  const steps = [
    {
      n: 'Sand mixing',
      b: C.mixer,
      t: bt ? bt.t : md.sandT,
      rows: bt
        ? [
            kv('Batch', `${bt.no ?? '—'} · ${hms(new Date(bt.t))}`),
            kv('Compactability (SMC)', `${n(bt.comp, 1, '%')} <small class="note">set point ${n(bt.sp, 0, '%')}</small>`, chk('additive.compactability_smc_pct', bt.comp, bt.sp)),
            kv('Return sand moisture', n(bt.moist, 2, '%'), chk('additive.moisture_smc_pct', bt.moist)),
            kv('Sand temperature', n(bt.temp, 1, '°C'), chk('additive.temperature_c', bt.temp)),
            kv('Water added', n(bt.water, 0, 'L')),
            kv('Bentonite · coal dust', `${n(bt.bent, 1, 'kg')} · ${n(bt.coal, 1, 'kg')}`),
            kv('Return sand · new sand', `${n(bt.ret, 0, 'kg')} · ${n(bt.fss, 1, 'kg')}`),
            kv('Batch time', n(bt.secs, 0, 's')),
          ].join('')
        : '<div class="note">No mixer batch in the data at this time.</div>',
    },
    {
      n: 'Sand lab test',
      b: null,
      t: lab ? lab.t : md.sandT,
      rows: lab
        ? [kv('Tested at', hms(new Date(lab.t)) + ` <small class="note">(last test before moulding)</small>`), kv('Moisture', n(lab.moist, 2, '%'), chk('preparedsand.moisture', lab.moist)), kv('Compactability', n(lab.comp, 0, '%'), chk('preparedsand.compactibility', lab.comp)), kv('GCS', n(lab.gcs, 0), chk('preparedsand.gcs', lab.gcs)), kv('Permeability', n(lab.perm, 0), chk('preparedsand.permeability', lab.perm)), lab.aclay != null ? kv('Active clay', n(lab.aclay, 2, '%'), chk('preparedsand.active_clay', lab.aclay)) : ''].join('')
        : '<div class="note">No sand-lab test in the 3 hours before.</div>',
    },
    {
      n: 'Moulding',
      b: m,
      t: md.t,
      rows: [kv('Mould', `<span class="mono">${esc(md.id)}</span>`), kv('Component', esc(compLabel(md.group))), r ? kv('Booking window', `${fmtHM(r.s)}–${fmtHM(r.e)} · ${r.made} made · ${r.poured} poured · ${r.unp} unpoured`) : ''].join(''),
    },
    { n: 'Pouring', b: C.ladle, t: md.pourT, rows: '<div class="note">No pouring data in the loaded exports (metal / pouring table).</div>' },
    { n: 'Cooling & shakeout', b: C.so, t: md.soT, rows: '<div class="note">No shakeout data in the loaded exports.</div>' },
  ];
  openModal(
    `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><div><h3 class="mono" style="margin:0">${esc(md.id)}</h3><div class="note">${esc(compLabel(md.group))} · moulded about ${new Date(md.t).toLocaleString('en-GB', { hour12: false })}</div></div><span class="tr-conf w" style="margin-left:auto" title="Linked by line and time. Exact mould numbers need the DISA mould counter; the sand batch is the batch mixed about ${Math.round(DELAY.sand / 60e3)} min earlier.">WINDOW</span></div>
 <p class="note">Plant data. The mould is placed in its booking window by time; its sand is the mixer batch about ${Math.round(DELAY.sand / 60e3)} min before moulding.</p>
 <div class="gn">${steps.map((s, i) => `<div class="gn-s"><div class="gn-dot">${i + 1}</div><div class="gn-b"><div class="gn-h"><b>${s.n}</b><span class="note">${s.b ? esc(s.b.name) : i === 1 ? 'sand lab' : 'not on flowsheet'} · ${hms(new Date(s.t))}</span>${s.b ? `<button class="sb" data-fs="${i}">Show on flowsheet</button>` : ''}</div>${s.rows}</div></div>`).join('')}</div>
 <div class="mact"><button class="ib" id="gnCopy">Copy trace (JSON)</button><button class="ib pri" id="gnFollow">Follow this mould on the flowsheet</button></div>`,
    'xl',
  );
  const FS = [0, 0, 2, 3, 4];
  $('#gnFollow').onclick = () => followCasting(md, 0);
  $$('#mbox [data-fs]').forEach(x => (x.onclick = () => followCasting(md, FS[+x.dataset.fs] ?? 0)));
  $('#gnCopy').onclick = () => copyText(JSON.stringify({ mould: md.id, component: md.group, moulded: new Date(md.t).toISOString(), link: 'window', batch: bt, lab, booking: r ? { start: new Date(r.s).toISOString(), end: new Date(r.e).toISOString(), made: r.made, poured: r.poured, unpoured: r.unp } : null }, null, 1), 'Trace copied');
};

/* ---------- the Plant data dialog ---------- */
function plDialog(after) {
  const S = plS();
  const files = (PLANT.files || []).join(', ');
  const tbl = PLANT.tables
    ? Object.values(PLANT.tables)
        .map(T => {
          const a = T.kind === 'booking' ? T.rows[0] && T.rows[0][1] : T.t[0],
            b = T.kind === 'booking' ? T.rows.length && T.rows[T.rows.length - 1][2] : T.t[T.t.length - 1];
          const use = { batch: 'Mixer readings per batch', lab: 'Sand-lab readings', booking: 'Components, production windows, moulds', other: 'Readings (unknown table)' }[T.kind];
          return `<tr><td><b>${esc(T.title)}</b><small class="note"> · ${esc(T.file)}</small></td><td class="mono">${T.n.toLocaleString()}</td><td class="mono">${a ? fmtDT(a) : '—'} → ${b ? fmtDT(b) : '—'}</td><td>${use}</td></tr>`;
        })
        .join('')
    : '';
  let readings = '',
    other = '';
  if (S) {
    plKeyOf('');
    const list = Object.values(S.SER).filter(s => !s.hide);
    const row = s => {
      const tags = plTagsOf(s.key),
        w = plWhere(s.key);
      const draw = tags.length ? tags.map(id => `<span class="pl-on">${esc(id)}</span>`).join('<br>') : s.kind === 'batch' || s.kind === 'lab' ? `<button class="sb" data-pladd="${s.key}" title="Add this reading to ${esc(w ? w.name : 'the drawing')}">+ Add to ${esc(w ? w.name : 'drawing')}</button>` : '<span class="note">—</span>';
      const al = s.setp
        ? '<span class="note">set point (used by the compactability alert)</span>'
        : tags.length
          ? tags.map(id => `<div class="pl-al"><span class="${plTagLim(id).src === 'none' ? 'note' : ''}">${esc(plAlertTxt(id))}</span>${REG[id].limSug ? ' <small class="pl-sg">suggested</small>' : ''} <button class="lb" data-plsug="${esc(id)}" title="Fill this reading's limits from the plant data">Suggest from data</button> <button class="lb" data-plgo="${esc(id)}" title="Open this reading's alert settings">Edit alert</button></div>`).join('')
          : '<span class="note">put it on the drawing to set an alert</span>';
      return `<tr><td><b>${esc(s.label)}</b><small class="note mono"> ${esc(s.tk)}.${esc(s.col)}</small></td><td class="mono">${s.n.toLocaleString()}</td><td class="mono">${fmtN(s.mean, s.d)} ${esc(s.unit)}</td><td>${draw}</td><td>${al}</td></tr>`;
    };
    const main = list.filter(s => s.o.watch || plTagsOf(s.key).length || (s.setp && plTagsOf(s.key).length)),
      rest = list.filter(s => !main.includes(s));
    const head = '<thead><tr><th>Reading</th><th>Values</th><th>Average</th><th>On the drawing</th><th>Alert (incidents come from it)</th></tr></thead>';
    readings = `<div class="tbl-wrap"><table class="tr-t pl-t">${head}<tbody>${main.map(row).join('')}</tbody></table></div>`;
    other = rest.length ? `<details class="pl-more"><summary>Other columns (${rest.length})</summary><div class="tbl-wrap"><table class="tr-t pl-t">${head}<tbody>${rest.map(row).join('')}</tbody></table></div></details>` : '';
  }
  const mm = moldingMachines();
  const lineSel = S
    ? S.lines
        .map(l => {
          const cur = plLineBlock(l);
          return `<label class="pl-ln">SandMan line <b class="mono">${esc(l)}</b> → <select data-plline="${esc(l)}">${mm.map(m => `<option value="${esc(m.name)}" ${cur === m ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}<option value="-" ${cur ? '' : 'selected'}>not on this loop</option></select></label>`;
        })
        .join('')
    : '';
  const checks = S ? plChecks().map(([k, t]) => `<li class="pl-c ${k}">${esc(t)}</li>`).join('') : '';
  const incN = S ? plIncAll().length : 0;
  openModal(
    `<div class="pl-d"><h3>Plant data for traceability</h3>
<p class="note">Load the SandMan tables as exported from the database (CSV, or MySQL Workbench .sql with INSERT rows): <b>additive</b>, <b>preparedsand</b>, <b>prepared_sand_extra</b>, <b>consumption_booking</b>. Traceability then shows the plant's real readings, production windows and incidents instead of the simulation. The data stays in this browser.</p>
<div class="pl-st ${plOn() ? 'on' : ''}"><b>${plOn() ? 'Using plant data' : PLANT.tables ? 'Plant data loaded — not in use' : 'Using simulated data'}</b>${S ? `<span>${fmtDT(S.from)} → ${fmtDT(S.to)} · ${incN} incidents found${files ? ' · ' + esc(files) : ''}</span>` : ''}</div>
<div class="pl-load"><label class="ib pri pl-file">Load exports…<input type="file" id="plFile" multiple accept=".csv,.sql,.txt" hidden></label>${PLANT.tables ? `<button class="ib" id="plToggle">${plOn() ? 'Use simulated data' : 'Use plant data'}</button><button class="ib" id="plClear">Remove plant data</button>` : ''}<span class="note" id="plMsg"></span></div>
${PLANT.tables ? `<section class="tr-card"><h4>Tables</h4><div class="tbl-wrap"><table class="tr-t"><thead><tr><th>Table</th><th>Rows</th><th>From → to</th><th>Used for</th></tr></thead><tbody>${tbl}</tbody></table></div>
<div class="pl-set">${lineSel}<label class="pl-ln">Shift 1 starts at <select id="plShift">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === plShiftStart() ? 'selected' : ''}>${shiftHH(h)}:00</option>`).join('')}</select> <small class="note">(shifts 1 · 2 · 3, every 8 h)</small></label></div></section>
<section class="tr-card"><h4>Readings <small class="note">· incidents come from each reading's alert (Low / High, set point ± tolerance, how long, no data, valid range) — set on the reading in the equipment panel</small></h4>${readings}${other}</section>
<section class="tr-card"><h4>What the data shows about itself</h4><ul class="pl-cs">${checks}</ul></section>` : ''}
<div class="mact"><button class="ib pri" id="plDone">Done</button></div></div>`,
    'xxl',
  );
  const msg = t => ($('#plMsg').textContent = t);
  $('#plFile').onchange = async e => {
    const fl = [...e.target.files];
    if (!fl.length) return;
    msg('Reading ' + fl.length + ' file' + (fl.length > 1 ? 's' : '') + '…');
    const { out, bad } = await plReadFiles(fl);
    if (!out.length) {
      msg('No SandMan table found in ' + bad.join(', '));
      return;
    }
    const tables = Object.assign({}, PLANT.tables || {});
    out.forEach(T => (tables[T.key] = T));
    PLANT = Object.assign({}, PLANT, { on: true, tables, files: [...new Set([...(PLANT.files || []).filter(f => !out.some(T => T.file === f)), ...out.map(T => T.file)])], loaded: Date.now(), shiftStart: null });
    PLANT.shiftStart = plShiftStart();
    plChanged();
    toast(`Plant data loaded — ${out.map(T => T.title.split(' — ')[0]).join(', ')}${bad.length ? ' · not recognised: ' + bad.join(', ') : ''}`);
    plDialog(after);
  };
  const re = () => {
    plChanged();
    plDialog(after);
  };
  if ($('#plToggle'))
    $('#plToggle').onclick = () => {
      PLANT.on = !PLANT.on;
      re();
    };
  if ($('#plClear'))
    $('#plClear').onclick = () => {
      PLANT = { on: false, ver: (PLANT.ver || 0) + 1 };
      re();
    };
  $$('#mbox [data-plline]').forEach(s => (s.onchange = () => ((PLANT.lineMap = Object.assign({}, PLANT.lineMap, { [s.dataset.plline]: s.value })), re())));
  if ($('#plShift'))
    $('#plShift').onchange = e => {
      PLANT.shiftStart = +e.target.value;
      re();
    };
  $$('#mbox [data-plsug]').forEach(
    x =>
      (x.onclick = () => {
        pushUndo();
        plSuggest(x.dataset.plsug);
        changed();
        plChanged();
        toast(`Alert suggested for ${x.dataset.plsug} — check it on the reading`);
        plDialog(after);
      }),
  );
  $$('#mbox [data-plgo]').forEach(
    x =>
      (x.onclick = () => {
        const id = x.dataset.plgo,
          o = tagOwner(id);
        closeModal(true);
        if (RP) exitReplay();
        if (MODE !== 'design') setMode('design');
        if (o && o.b) {
          SEL = { t: 'b', id: o.b.id };
          PTAB = 'eq';
          IXOPEN = id;
          renderAll();
          center(o.b);
          setTimeout(() => {
            const c = [...document.querySelectorAll('#ptab .ix-card')].find(x => x.dataset.tid === id);
            if (c) {
              c.open = true;
              c.scrollIntoView({ block: 'start' });
            }
          }, 120);
        }
      }),
  );
  $$('#mbox [data-pladd]').forEach(x => (x.onclick = () => (plAddToDrawing(x.dataset.pladd), plDialog(after))));
  $('#plDone').onclick = () => {
    closeModal(true);
    if (after) after();
  };
}
/* put a plant reading on the drawing: a reading of its equipment linked to table.column */
function plAddToDrawing(key) {
  const S = plS(),
    s = S && S.SER[key],
    b = s && plWhere(key);
  if (!s || !b) return;
  const tname = { additive: 'additive', preparedsand: 'preparedsand', preparedsandextra: 'prepared_sand_extra' }[s.tk] || s.tk;
  let id = `${b.name}.${s.col.toUpperCase()}`,
    k = 2;
  while (REG[id]) id = `${b.name}.${s.col.toUpperCase()}_${k++}`;
  mkTag(id, { desc: s.label, unit: s.unit, typ: +s.mean.toFixed(s.d), noise: Math.max(s.sd * 0.3, 0.01), d: s.d, src: 'SandMan database', addr: `sandman.${tname}.${s.col}`, lab: s.kind === 'lab' ? 1 : 0 });
  REG[id].link = { src: 'customer', db: 'sandman', table: tname, col: s.col, tall: false, keyCol: '', keyVal: '', tcol: s.kind === 'lab' ? 'date+time' : 'timestamp' };
  b.tags.push({ id, show: true, own: true });
  ensureVal(id);
  if (S) S.tagK = '';
  try {
    save();
  } catch (e) {}
  if (typeof changed === 'function') changed();
  logEv(`${b.name}: reading ${s.label} added (plant data ${tname}.${s.col})`);
  toast(`${s.label} added to ${b.name}`);
}

/* ---------- entry points ---------- */
(() => {
  const box = $('#rbar .tw-find');
  if (box && !$('#plBar')) {
    box.insertAdjacentHTML('beforeend', `<button class="ib" id="plBar" title="Plant data for traceability">Plant data…</button>`);
    $('#plBar').onclick = () => plDialog();
  }
})();
setInterval(() => {
  const b = $('#plBar');
  if (b) {
    const on = plOn();
    if (b.classList.contains('pl-on') !== on) {
      b.classList.toggle('pl-on', on);
      b.textContent = on ? '● Plant data' : 'Plant data…';
    }
  }
}, 800);
/* restore: the preview may carry a data set (window.SM_PRESET_PLANT); otherwise the one kept in this browser */
(() => {
  let o = null;
  try {
    const s = localStorage.getItem(PL_LS);
    if (s) o = JSON.parse(s);
  } catch (e) {}
  if (!o && window.SM_PRESET_PLANT) o = window.SM_PRESET_PLANT;
  if (plRestore(o)) {
    if (PLANT.shiftStart == null) PLANT.shiftStart = plShiftStart();
    PLS = null;
    _shC = null;
    try {
      bkSync();
    } catch (e) {}
  }
})();
