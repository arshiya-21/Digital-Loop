/*! SandMan Digital Loop Studio — 26e-report-process.js
 *  v9.68 — Process reports (hourly / daily / weekly) for the whole plant and for every process area.
 *  Everything is worked out from the connected tags — nothing is written by hand:
 *  · each area (areaBox) is a process; its readings are the tags of the equipment inside it
 *  · key reading = the reading of the area that was out of its limits the longest
 *  · top 2 driving tags = connected readings (any area) whose movement best matches the key reading, also
 *    checked with a delay of up to one hour (sand needs time to travel); shown only when the link is clear
 *  · findings are written only from these numbers; stops come from the key equipment signals (Report contents)
 *  · maintenance: due / overdue plans and open service requests for the machines in the area; a "maintenance link"
 *    is shown only when the overdue job is on the same machine as the key reading or one of its driving tags
 *  The report opens in the Reports window (tab "Process reports") and as a PDF in the SandMan report layout. */

const RPP = { f: 'daily', a: 'all' };
const RPP_F = {
  hourly: { lab: 'Hourly', len: 36e5, bins: 12, cmp: 'previous hour', word: 'this hour' },
  daily: { lab: 'Daily', len: 864e5, bins: 96, cmp: 'previous day', word: 'in the last 24 hours' },
  weekly: { lab: 'Weekly', len: 7 * 864e5, bins: 168, cmp: 'previous week', word: 'this week' }
};
const rpAvg = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
const rpSd = a => {
  const m = rpAvg(a);
  return Math.sqrt(rpAvg(a.map(v => (v - m) ** 2)));
};
const rpFmt = (v, d) => (v == null || !isFinite(v) ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
const rpDec = v => (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2);
const rpHM = m => (m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')} m` : `${Math.round(m)} m`);
const rpLc = s => (/^[A-Z]{2,}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/* the time windows: end at the newest data (so a stopped feed still gives the last period) */
function rpWins(f) {
  let last = 0;
  for (const id in VAL) {
    const h = VAL[id] && VAL[id].h;
    if (h && h.length) last = Math.max(last, h[h.length - 1].t);
  }
  const t1 = Math.min(Date.now(), last || Date.now()),
    L = RPP_F[f].len;
  return { cur: { t0: t1 - L, t1 }, prev: { t0: t1 - 2 * L, t1: t1 - L } };
}
/* average of a history in equal bins (last value carried into empty bins) */
function rpBins(id, w, n) {
  const H = (VAL[id] && VAL[id].h) || [];
  const out = new Array(n).fill(null),
    s = new Array(n).fill(0),
    c = new Array(n).fill(0),
    step = (w.t1 - w.t0) / n;
  let before = null;
  for (const p of H) {
    const v = +p.v;
    if (!isFinite(v)) continue;
    if (p.t < w.t0) {
      before = v;
      continue;
    }
    if (p.t >= w.t1) break;
    const i = Math.min(n - 1, Math.floor((p.t - w.t0) / step));
    s[i] += v;
    c[i]++;
  }
  let got = 0,
    lastV = before;
  for (let i = 0; i < n; i++) {
    if (c[i]) {
      out[i] = s[i] / c[i];
      lastV = out[i];
      got++;
    } else out[i] = lastV;
  }
  return got >= Math.max(3, n * 0.3) ? out : null;
}
function rpLim(id) {
  const t = REG[id] || {};
  const [lo, hi] = rptLimOf(id);
  const s = spec(t);
  const L = lo ?? s.min,
    U = hi ?? s.max;
  if (L == null || U == null || !(U > L)) return null;
  const opt = t.cfg && isFinite(s.opt) && s.opt > L && s.opt < U ? s.opt : (L + U) / 2;
  return { lo: L, hi: U, opt };
}
const rpIn = (a, L) => (a.filter(v => v != null && v >= L.lo && v <= L.hi).length / Math.max(1, a.filter(v => v != null).length)) * 100;
function rpCorr(x, y) {
  const P = [];
  for (let i = 0; i < x.length; i++) if (x[i] != null && y[i] != null) P.push([x[i], y[i]]);
  if (P.length < 8) return 0;
  const mx = rpAvg(P.map(p => p[0])),
    my = rpAvg(P.map(p => p[1]));
  let n = 0,
    a = 0,
    b = 0;
  P.forEach(([u, v]) => {
    n += (u - mx) * (v - my);
    a += (u - mx) ** 2;
    b += (v - my) ** 2;
  });
  return a > 0 && b > 0 ? n / Math.sqrt(a * b) : 0;
}
/* is a link real? correct for slow drift (neighbouring points are alike) and for testing many tags × delays */
function rpAc1(a) {
  const v = a.filter(x => x != null);
  return Math.max(0, rpCorr(v.slice(1), v.slice(0, -1)));
}
function rpStrong(r, n, ax, ay, tests) {
  const p = ax * ay,
    ne = Math.max(4, (n * (1 - p)) / (1 + p));
  const z = Math.abs(Math.atanh(Math.max(-0.999, Math.min(0.999, r)))) * Math.sqrt(ne - 3);
  const need = 2.6 + Math.log10(Math.max(1, tests)) * 0.9; // about 1 in 100 chance of a false link across all the tests
  return z >= need;
}
const rpDiff = a => a.slice(1).map((v, i) => (v == null || a[i] == null ? null : v - a[i]));
/* steps along the flowsheet lines from one machine to another (sand flows from cause to effect) */
let RP_FLOW = null;
function rpFlowDist(a, b) {
  if (!RP_FLOW || RP_FLOW.at !== DOC.streams.length) RP_FLOW = { at: DOC.streams.length, m: new Map() };
  const key = a + '>' + b;
  if (RP_FLOW.m.has(key)) return RP_FLOW.m.get(key);
  const nx = new Map();
  DOC.streams.forEach(s => (nx.get(s.from.b) || nx.set(s.from.b, []).get(s.from.b)).push(s.to.b));
  const seen = new Map([[a, 0]]),
    q = [a];
  while (q.length) {
    const u = q.shift();
    if (u === b) break;
    (nx.get(u) || []).forEach(v => !seen.has(v) && (seen.set(v, seen.get(u) + 1), q.push(v)));
  }
  const d = seen.has(b) ? seen.get(b) : Infinity;
  RP_FLOW.m.set(key, d);
  return d;
}
/* the flowsheet block a tag belongs to; tags on a data label point at their equipment */
const rpBlk = r => r.b.id;
/* where a reading sits in the green sand loop when the flowsheet lines do not connect the two machines */
const RP_STAGE = [
  [/shake|knock/i, 0],
  [/return|cool|silo|screen|sieve|elevator/i, 1],
  [/prep|bento|additive|new sand|dosing/i, 2],
  [/mull|mix/i, 3],
  [/mould|mold|disa/i, 4],
  [/pour|melt|ladle/i, 5]
];
function rpStage(rd) {
  const s = [rd.z ? afName(rd.z) : '', rd.b.type, rd.b.name].join(' ');
  for (const [rx, n] of RP_STAGE) if (rx.test(s)) return n;
  return null;
}
const rpShift = (a, k) => (k ? a.slice(0, a.length - k) : a); // driver value k bins earlier
const rpTail = (a, k) => (k ? a.slice(k) : a);

/* ---------- the readings of one area ---------- */
function rpReadings(z, W, n) {
  const seen = new Set(),
    out = [];
  DOC.blocks.forEach(b => {
    const E = EQ[b.type];
    if (!E || E.widget || b.type === 'statusLamp') return;
    if (z && !rptIn(z, b)) return;
    (b.tags || []).forEach(tg => {
      const t = REG[tg.id];
      if (!t || seen.has(tg.id) || tg.show === false || t.rptOff || (t.txt != null && t.txt !== '')) return;
      if (/count|today|cycle_?no|address|string\d?$|^id$/i.test(tg.id.split('.').pop()) && !/STRING2_2/.test(tg.id)) return;
      seen.add(tg.id);
      const cur = rpBins(tg.id, W.cur, n);
      if (!cur) return;
      const prev = rpBins(tg.id, W.prev, n);
      const L = rpLim(tg.id),
        vals = cur.filter(v => v != null);
      out.push({ id: tg.id, b, z: z || rptAreaOf(b), name: rptTagName(tg.id), where: b.name || '', unit: t.unit || '', cur, prev, L, avg: rpAvg(vals), pavg: prev ? rpAvg(prev.filter(v => v != null)) : null, sd: rpSd(vals), il: L ? rpIn(cur, L) : null, pil: L && prev ? rpIn(prev, L) : null, last: vals[vals.length - 1], d: rpDec(rpAvg(vals)) });
    });
  });
  return out;
}
/* the key reading: out of limit the longest (tie: furthest from optimum) */
function rpKey(R) {
  const lim = R.filter(r => r.L);
  if (!lim.length) {
    const ch = R.filter(r => r.pavg != null && r.sd > 0).map(r => ({ r, s: Math.abs(r.avg - r.pavg) / (r.sd || 1) })).sort((a, b) => b.s - a.s)[0];
    return ch && ch.s > 0.5 ? Object.assign({}, ch.r, { noLim: true }) : null;
  }
  return lim.slice().sort((a, b) => a.il - b.il || Math.abs(b.avg - b.L.opt) / (b.L.hi - b.L.lo) - Math.abs(a.avg - a.L.opt) / (a.L.hi - a.L.lo))[0];
}
/* the two tags that best explain the key reading, checking delays of 0 … 1 hour */
function rpDrivers(key, all, f) {
  if (!key) return [];
  const n = key.cur.length,
    binMin = RPP_F[f].len / n / 6e4,
    maxLag = Math.min(Math.floor(60 / binMin), Math.floor(n / 4));
  const res = [],
    ay = rpAc1(key.cur),
    tests = all.length * (maxLag + 1);
  all.forEach(c => {
    if (c.id === key.id || c.sd < 1e-9) return;
    let best = { r: 0, k: 0 },
      back = 0;
    for (let k = 0; k <= maxLag; k++) {
      const r = rpCorr(rpShift(c.cur, k), rpTail(key.cur, k));
      if (Math.abs(r) > Math.abs(best.r) + 0.02) best = { r, k };
    }
    /* the same link with the key reading first: if that fits better, the tag is an effect, not a cause */
    for (let k = 1; k <= maxLag; k++) back = Math.max(back, Math.abs(rpCorr(rpShift(key.cur, k), rpTail(c.cur, k))));
    if (back > Math.abs(best.r) + 0.02) return;
    if (best.k === 0) {
      const dUp = rpFlowDist(rpBlk(c), rpBlk(key)),
        dDn = rpFlowDist(rpBlk(key), rpBlk(c));
      if (dDn < dUp) return; // further down the line than the key reading
      if (dUp === Infinity && dDn === Infinity) {
        const sc = rpStage(c),
          sk = rpStage(key);
        if (sc != null && sk != null && sc > sk) return; // later in the loop than the key reading
      }
    }
    if (best.r * best.r < 0.15) return;
    if (!rpStrong(best.r, n - best.k, rpAc1(c.cur), ay, tests)) {
      /* slow signals: also accept when the step-to-step changes move together (removes drift that only looks alike) */
      const dx = rpDiff(rpShift(c.cur, best.k)),
        dy = rpDiff(rpTail(key.cur, best.k)),
        rd = rpCorr(dx, dy);
      if (!(rd * best.r > 0 && rpStrong(rd, dx.length, 0, 0, tests))) return;
    }
    /* the range of the driver while the key reading stayed inside its limits */
    const xs = rpShift(c.cur, best.k),
      ys = rpTail(key.cur, best.k);
    const ok = xs.filter((v, i) => v != null && ys[i] != null && (key.L ? ys[i] >= key.L.lo && ys[i] <= key.L.hi : Math.abs(ys[i] - key.pavg) <= key.sd)).sort((a, b) => a - b);
    if (ok.length < 5) return;
    const lo = ok[Math.floor(ok.length * 0.1)],
      hi = ok[Math.floor(ok.length * 0.9)];
    const inW = xs.map(v => v != null && v >= lo && v <= hi);
    const yIn = rpAvg(ys.filter((v, i) => v != null && inW[i])),
      yOut = rpAvg(ys.filter((v, i) => v != null && !inW[i] && xs[i] != null));
    res.push({ c, r: best.r, r2: best.r * best.r * 100, lag: Math.round(best.k * binMin), lo, hi, out: (inW.filter(x => !x).length / inW.length) * 100, yIn, yOut, xs, ys });
  });
  /* keep tags of different machines where possible */
  res.sort((a, b) => b.r2 - a.r2);
  const pick = [];
  for (const d of res) if (pick.length < 2 && !pick.some(p => p.c.b.id === d.c.b.id && Math.abs(p.r) > 0.9 * Math.abs(d.r))) pick.push(d);
  return pick;
}
/* stops of key equipment inside the area (or all, for the plant) */
function rpStops(z, W) {
  const keep = RPT_WIN;
  RPT_WIN = W.cur;
  const S = rptKeys()
    .filter(k => {
      const l = rptLampOf(k.lamp);
      return !z || (l && rptIn(z, l));
    })
    .map(k => rptKeyStats(k));
  RPT_WIN = W.prev;
  const P = rptKeys()
    .filter(k => {
      const l = rptLampOf(k.lamp);
      return !z || (l && rptIn(z, l));
    })
    .map(k => rptKeyStats(k));
  RPT_WIN = keep;
  if (!S.length) return null;
  const sum = (A, k) => A.reduce((s, x) => s + (x[k] || 0), 0);
  const rate = rptTargets().rate || 0;
  return { lines: S, starve: sum(S, 'starve'), block: sum(S, 'block'), other: sum(S, 'other'), lost: sum(S, 'lost'), plost: sum(P, 'lost'), rate, moulds: m => (rate ? Math.round((m / 60) * rate) : null) };
}
/* maintenance of the machines in the area */
function rpMaint(z) {
  if (typeof mntDoc !== 'function') return null;
  const M = mntDoc();
  if (!M.plans.length && !M.log.length) return null;
  const inZ = b => b && (!z || rptIn(z, b));
  const jobs = M.plans
    .map(p => ({ p, s: mntState(p), b: B(p.blk) }))
    .filter(x => inZ(x.b) && (x.s.st === 'over' || x.s.st === 'soon'))
    .sort((a, b) => a.s.score - b.s.score);
  const open = mntOpenWO().filter(e => inZ(B(e.blk)));
  return { jobs, open, over: jobs.filter(j => j.s.st === 'over'), soon: jobs.filter(j => j.s.st === 'soon') };
}

/* ---------- model of one area ---------- */
function rpArea(z, f, ALL) {
  const W = rpWins(f),
    n = RPP_F[f].bins;
  const R = ALL.filter(r => (z ? r.z === z : true));
  const key = rpKey(R);
  const drv = rpDrivers(key, ALL, f);
  const st = rpStops(z, W);
  const mt = rpMaint(z);
  const link = mt && key ? [...mt.open.map(e => ({ wo: e, b: B(e.blk) })), ...mt.over.map(j => ({ job: j, b: j.b }))].find(x => x.b && [key.b.id, ...drv.map(d => d.c.b.id)].includes(x.b.id)) : null;
  const lim = R.filter(r => r.L);
  return { z, name: z ? rptAreaName(z) : 'Overall plant', R, key, drv, st, mt, link, il: lim.length ? rpAvg(lim.map(r => r.il)) : null, pil: lim.length ? rpAvg(lim.filter(r => r.pil != null).map(r => r.pil)) : null, W, n };
}
function rpModel(f) {
  const W = rpWins(f),
    n = RPP_F[f].bins;
  const ALL = rpReadings(null, W, n);
  const areas = rptAreas()
    .map(z => rpArea(z, f, ALL))
    .filter(A => A.R.length || (A.st && A.st.lines.length) || (A.mt && (A.mt.jobs.length || A.mt.open.length)));
  return { f, W, n, ALL, areas, plant: rpArea(null, f, ALL), at: Date.now() };
}

/* ---------- findings, written only from the numbers ---------- */
function rpFindings(A, f) {
  const F = [],
    P = RPP_F[f];
  const k = A.key;
  if (k && k.noLim)
    F.push({ lvl: 'mid', h: `${k.name} · ${k.where} moved ${k.avg > k.pavg ? 'up' : 'down'} from ${rpFmt(k.pavg, k.d)} to ${rpFmt(k.avg, k.d)} ${k.unit}.`, e: `That is the biggest change of any reading in this process against the ${P.cmp}. No limits are set for it, so the report cannot say whether it is good or bad.`, a: `Set its limits and optimum in the tag specification.`, who: 'Process in-charge' });
  if (k && !k.noLim && k.il < 99.5) {
    const dir = k.avg > k.L.opt ? 'above' : 'below';
    F.push({
      lvl: k.il < 85 ? 'hi' : 'mid',
      h: `${k.name} · ${k.where} was out of limit ${rpFmt(100 - k.il, 0)}% of the time.`,
      e: `Average ${rpFmt(k.avg, k.d)} ${k.unit} (${dir} the optimum ${rpFmt(k.L.opt, k.d)}), limits ${rpFmt(k.L.lo, k.d)}–${rpFmt(k.L.hi, k.d)}. ${k.pil != null ? `${P.cmp[0].toUpperCase() + P.cmp.slice(1)}: ${rpFmt(100 - k.pil, 0)}% out of limit.` : ''}`,
      a: A.drv.length ? `Bring ${rpLc(A.drv[0].c.name)} back to ${rpFmt(A.drv[0].lo, A.drv[0].c.d)}–${rpFmt(A.drv[0].hi, A.drv[0].c.d)} ${A.drv[0].c.unit}.` : `Find why ${rpLc(k.name)} is ${dir} the optimum — no connected tag explains it yet.`,
      who: 'Process in-charge'
    });
  }
  A.drv.forEach((d, i) => {
    if (d.r2 < 25 || !isFinite(d.yOut)) return;
    F.push({
      lvl: i ? 'mid' : 'hi',
      h: `${d.c.name} · ${d.c.where} drives ${rpLc(k.name)} at ${k.where}${d.lag ? `, about ${d.lag} min later` : ''}.`,
      e: `When ${rpLc(d.c.name)} was outside ${rpFmt(d.lo, d.c.d)}–${rpFmt(d.hi, d.c.d)} ${d.c.unit} (${rpFmt(d.out, 0)}% of the time), ${rpLc(k.name)} averaged ${rpFmt(d.yOut, k.d)} ${k.unit} against ${rpFmt(d.yIn, k.d)} ${k.unit} otherwise. Link strength: explains ${rpFmt(d.r2, 0)}% of the change.`,
      a: `Hold ${rpLc(d.c.name)} between ${rpFmt(d.lo, d.c.d)} and ${rpFmt(d.hi, d.c.d)} ${d.c.unit}.`,
      who: d.c.z ? rptAreaName(d.c.z).replace(/^\w+ · /, '') : 'Process'
    });
  });
  if (A.st && A.st.lost > 1) {
    const c = [
      ['no material (starved)', A.st.starve],
      ['blocked downstream', A.st.block],
      ['other stops', A.st.other]
    ].sort((a, b) => b[1] - a[1])[0];
    const m = A.st.moulds(A.st.lost);
    F.push({ lvl: 'hi', h: `Key equipment stopped ${rpHM(A.st.lost)}${m != null ? ` ≈ ${rpFmt(m, 0)} moulds` : ''}.`, e: `Biggest cause: ${c[0]} (${rpHM(c[1])}, ${rpFmt((c[1] / A.st.lost) * 100, 0)}%). ${P.cmp[0].toUpperCase() + P.cmp.slice(1)}: ${rpHM(A.st.plost)}.`, a: c[0].startsWith('no material') ? 'The cause sits upstream — check sand supply to the hoppers.' : c[0].startsWith('blocked') ? 'Check the shakeout and conveyors after the line.' : 'Check the stop reasons with the shift in-charge.', who: 'Production' });
  }
  return F.slice(0, 3);
}

/* ---------- charts ---------- */
function rpTick(f, W, i, n) {
  const t = new Date(W.cur.t0 + ((W.cur.t1 - W.cur.t0) * i) / n);
  return f === 'weekly' ? t.toLocaleDateString('en-GB', { weekday: 'short' }) : t.toTimeString().slice(0, 5);
}
function rpLine(r, f, W, w = 520, h = 160) {
  const a = r.cur.map(v => (v == null ? NaN : v)),
    L = r.L,
    vals = a.filter(isFinite);
  const lo0 = Math.min(...vals, L ? L.lo : Infinity),
    hi0 = Math.max(...vals, L ? L.hi : -Infinity),
    pad = (hi0 - lo0) * 0.08 || 1;
  const X0 = 44,
    R0 = 8,
    T0 = 8,
    B0 = 20;
  const y = v => T0 + (1 - (v - (lo0 - pad)) / (hi0 + pad - (lo0 - pad))) * (h - T0 - B0),
    x = i => X0 + (i * (w - X0 - R0)) / (a.length - 1);
  let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(r.name)} trend">`;
  if (L) s += `<rect x="${X0}" y="${y(L.hi)}" width="${w - X0 - R0}" height="${y(L.lo) - y(L.hi)}" fill="#eaf3e2"/><line x1="${X0}" x2="${w - R0}" y1="${y(L.opt)}" y2="${y(L.opt)}" stroke="#c62828" stroke-dasharray="5 3"/>` + [L.hi, L.lo].map(v => `<text x="${X0 - 4}" y="${y(v) + 3}" font-size="10" text-anchor="end">${rpFmt(v, r.d)}</text>`).join('');
  else s += [hi0, lo0].map(v => `<text x="${X0 - 4}" y="${y(v) + 3}" font-size="10" text-anchor="end">${rpFmt(v, r.d)}</text>`).join('');
  let d = '';
  a.forEach((v, i) => isFinite(v) && (d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`));
  s += `<path d="${d}" fill="none" stroke="#2a6fb0" stroke-width="1.4"/>`;
  if (L) a.forEach((v, i) => isFinite(v) && (v < L.lo || v > L.hi) && (s += `<circle cx="${x(i)}" cy="${y(v)}" r="2" fill="#c62828"/>`));
  const every = Math.max(1, Math.round(a.length / 6));
  for (let i = 0; i < a.length; i += every) s += `<text x="${x(i)}" y="${h - 5}" font-size="10" text-anchor="middle">${rpTick(f, W, i, a.length)}</text>`;
  return s + '</svg>';
}
function rpDist(r, w = 520, h = 160) {
  const cur = r.cur.filter(v => v != null),
    prv = (r.prev || []).filter(v => v != null);
  if (cur.length < 5 || prv.length < 5) return '';
  const L = r.L,
    lo = Math.min(...cur, ...prv, L ? L.lo : Infinity),
    hi = Math.max(...cur, ...prv, L ? L.hi : -Infinity);
  const bw = (hi - lo) / 12 || 1,
    N = 40,
    xs = Array.from({ length: N }, (_, i) => lo + ((hi - lo) * i) / (N - 1));
  const dn = a => xs.map(x => [x, rpAvg(a.map(v => Math.exp(-(((x - v) / bw) ** 2) / 2)))]);
  const dc = dn(cur),
    dp = dn(prv),
    mx = Math.max(...dc.map(p => p[1]), ...dp.map(p => p[1]));
  const X0 = 10,
    R0 = 10,
    T0 = 10,
    B0 = 20,
    x = v => X0 + ((v - lo) / (hi - lo || 1)) * (w - X0 - R0),
    y = v => h - B0 - (v / mx) * (h - T0 - B0);
  const path = d => `M${x(d[0][0])},${h - B0} ` + d.map(p => `L${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ') + ` L${x(d[d.length - 1][0])},${h - B0}Z`;
  let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="distribution">`;
  if (L) s += `<rect x="${x(L.lo)}" y="${T0}" width="${x(L.hi) - x(L.lo)}" height="${h - T0 - B0}" fill="#eaf3e2"/><line x1="${x(L.opt)}" x2="${x(L.opt)}" y1="${T0}" y2="${h - B0}" stroke="#c62828" stroke-dasharray="4 3"/>`;
  s += `<path d="${path(dp)}" fill="#2a6fb0" opacity=".28"/><path d="${path(dc)}" fill="#5c9a2c" opacity=".6"/>`;
  (L ? [L.lo, L.opt, L.hi] : [lo, hi]).forEach(v => (s += `<text x="${x(v)}" y="${h - 5}" font-size="10" text-anchor="middle">${rpFmt(v, r.d)}</text>`));
  s += `<rect x="${w - 110}" y="12" width="9" height="9" fill="#2a6fb0" opacity=".4"/><text x="${w - 97}" y="20" font-size="10">previous</text><rect x="${w - 110}" y="26" width="9" height="9" fill="#5c9a2c" opacity=".7"/><text x="${w - 97}" y="34" font-size="10">current</text>`;
  return s + '</svg>';
}
function rpScatter(d, key, w = 520, h = 180) {
  const P = d.xs.map((v, i) => [v, d.ys[i]]).filter(p => p[0] != null && p[1] != null);
  const xs = P.map(p => p[0]),
    ys = P.map(p => p[1]);
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys, key.L ? key.L.lo : Infinity),
    y1 = Math.max(...ys, key.L ? key.L.hi : -Infinity);
  const X0 = 44,
    R0 = 10,
    T0 = 10,
    B0 = 30,
    x = v => X0 + ((v - x0) / (x1 - x0 || 1)) * (w - X0 - R0),
    y = v => T0 + (1 - (v - y0) / (y1 - y0 || 1)) * (h - T0 - B0);
  const mx = rpAvg(xs),
    my = rpAvg(ys);
  let b = 0,
    q = 0;
  P.forEach(([u, v]) => ((b += (u - mx) * (v - my)), (q += (u - mx) ** 2)));
  b /= q || 1;
  let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="cause and effect">`;
  if (key.L) s += `<rect x="${X0}" y="${y(key.L.hi)}" width="${w - X0 - R0}" height="${y(key.L.lo) - y(key.L.hi)}" fill="#eaf3e2"/>`;
  s += `<rect x="${x(d.lo)}" y="${T0}" width="${Math.max(1, x(d.hi) - x(d.lo))}" height="${h - T0 - B0}" fill="#2a6fb0" opacity=".07"/>`;
  P.forEach(([u, v]) => (s += `<circle cx="${x(u).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.2" fill="${key.L && (v < key.L.lo || v > key.L.hi) ? '#c62828' : '#2a6fb0'}" opacity=".7"/>`));
  s += `<line x1="${x(x0)}" y1="${y(my + b * (x0 - mx))}" x2="${x(x1)}" y2="${y(my + b * (x1 - mx))}" stroke="#1f2a33" stroke-width="1.4"/>`;
  [x0, (x0 + x1) / 2, x1].forEach(v => (s += `<text x="${x(v)}" y="${h - 16}" font-size="10" text-anchor="middle">${rpFmt(v, d.c.d)}</text>`));
  s += `<text x="${(X0 + w) / 2}" y="${h - 3}" font-size="10" text-anchor="middle">${esc(d.c.name)} (${esc(d.c.unit)})${d.lag ? ` · ${d.lag} min earlier` : ''}</text>`;
  [y0, y1].forEach(v => (s += `<text x="${X0 - 4}" y="${y(v) + 3}" font-size="10" text-anchor="end">${rpFmt(v, key.d)}</text>`));
  return s + '</svg>';
}
function rpPareto(items, unit, w = 640) {
  items = items.filter(i => i[1] > 0).sort((a, b) => b[1] - a[1]);
  if (!items.length) return '';
  const tot = items.reduce((s, i) => s + i[1], 0),
    mx = items[0][1],
    rowH = 28,
    h = items.length * rowH + 6,
    L0 = 200,
    R0 = 170;
  let cum = 0,
    s = `<svg viewBox="0 0 ${w} ${h}" style="max-width:${w}px;margin:0 auto" role="img" aria-label="most influencing issues">`;
  items.forEach((it, i) => {
    cum += it[1];
    const yy = 3 + i * rowH,
      bw = ((w - L0 - R0) * it[1]) / mx;
    s += `<text x="${L0 - 8}" y="${yy + 18}" font-size="12.5" text-anchor="end" fill="#1f2a33">${esc(it[0])}</text><rect x="${L0}" y="${yy + 5}" width="${Math.max(2, bw)}" height="18" rx="3" fill="${i === 0 ? '#c62828' : i === 1 ? '#c77700' : '#9aa7b1'}"/><text x="${L0 + bw + 8}" y="${yy + 18}" font-size="12.5" fill="#1f2a33">${it[2] || rpFmt(it[1], 0) + ' ' + unit}</text><text x="${w - 4}" y="${yy + 18}" font-size="11.5" text-anchor="end">${rpFmt((cum / tot) * 100, 0)}% of total</text>`;
  });
  return s + '</svg>';
}

/* ---------- HTML of one area section ---------- */
const rpPill = il => (il == null ? '<span class="pill">no limits</span>' : `<span class="pill p-${il >= 95 ? 'ok' : il >= 85 ? 'warn' : 'bad'}">${rpFmt(il, 0)}%</span>`);
const rpTile = (n, v, cls, d) => `<div class="t"><div class="n">${n}</div><div class="v ${cls || ''}">${v}</div><div class="d">${d || ''}</div></div>`;
const rpChart = (t, svg, sub) => (svg ? `<div class="chart"><div class="ct">${esc(t)}</div>${svg}${sub ? `<div class="cs">${esc(sub)}</div>` : ''}</div>` : '');
function rpAreaHtml(A, f, X) {
  const P = RPP_F[f],
    k = A.key;
  let h = '';
  /* headline */
  const parts = [];
  if (A.il != null) parts.push(`${rpFmt(A.il, 1)}% of readings inside limits (${P.cmp}: ${rpFmt(A.pil, 1)}%)`);
  if (k && k.noLim) parts.push(`biggest change: <b>${esc(k.name)} · ${esc(k.where)}</b> ${rpFmt(k.pavg, k.d)} → ${rpFmt(k.avg, k.d)} ${esc(k.unit)}`);
  if (k && !k.noLim && k.il < 99.5) parts.push(`weakest: <b>${esc(k.name)} · ${esc(k.where)}</b>, ${rpFmt(k.il, 0)}% in limit`);
  if (A.st && A.st.lost > 1) parts.push(`key equipment stopped ${rpHM(A.st.lost)}`);
  if (A.link) parts.push(`an overdue maintenance job sits on the same machine`);
  h += `<div class="say ${k && (k.noLim || k.il < 95) ? 'warn' : ''}"><b>${esc(A.name)} ${P.word}:</b> ${parts.length ? parts.join('; ') + '.' : 'all connected readings stayed within limits.'}</div>`;
  /* tiles */
  let tl = '';
  if (A.il != null) tl += rpTile('Readings in limit', rpFmt(A.il, 1) + '%', A.il >= 95 ? 'ok' : A.il >= 85 ? 'mid' : 'bad', `${P.cmp} ${rpFmt(A.pil, 1)}%`);
  if (k) tl += k.noLim ? rpTile(`${esc(k.name)} · ${esc(k.where)}`, `${rpFmt(k.avg, k.d)} ${esc(k.unit)}`, 'mid', `${P.cmp} ${rpFmt(k.pavg, k.d)} · no limits set`) : rpTile(`${esc(k.name)} · ${esc(k.where)}`, `${rpFmt(k.avg, k.d)} ${esc(k.unit)}`, k.il >= 95 ? 'ok' : k.il >= 85 ? 'mid' : 'bad', `optimum ${rpFmt(k.L.opt, k.d)} · ${rpFmt(k.il, 0)}% in limit`);
  if (A.st) {
    const m = A.st.moulds(A.st.lost);
    tl += rpTile('Key equipment stopped', rpHM(A.st.lost), A.st.lost > 30 ? 'bad' : 'mid', `${P.cmp} ${rpHM(A.st.plost)}`);
    if (m != null) tl += rpTile('Moulds lost (estimate)', rpFmt(m, 0), 'bad', `at ${A.st.rate} moulds/h per line`);
  }
  if (A.mt) tl += rpTile('Maintenance overdue', String(A.mt.over.length + A.mt.open.length), A.mt.over.length + A.mt.open.length ? 'bad' : 'ok', `${A.mt.over.length} jobs · ${A.mt.open.length} open requests`);
  if (tl) h += `<div class="tiles">${tl}</div>`;
  /* top 2 driving tags */
  if (k && !k.noLim && k.il >= 99.5) h += `<div class="empty">Every reading of this process stayed within its limits — no driver to look for.</div>`;
  else if (k) {
    h += `<div><h3>Top 2 tags that drive ${esc(rpLc(k.name))} · ${esc(k.where)}</h3>`;
    if (A.drv.length)
      h += `<div class="tw"><table><thead><tr><th>#</th><th>Tag</th><th>Influence</th><th>Effect</th><th>Keep between</th><th>Time outside</th><th>Last value</th></tr></thead><tbody>${A.drv
        .map((d, i) => {
          const inW = d.c.last >= d.lo && d.c.last <= d.hi;
          return `<tr><td><b>${i + 1}</b></td><td><b>${esc(d.c.name)}</b><br><span class="note">${esc(d.c.where)}${d.c.z && d.c.z !== A.z ? ' · ' + esc(rptAreaName(d.c.z)) : ''}</span></td><td style="min-width:120px"><div class="bar"><i style="width:${Math.min(100, d.r2)}%;background:${i ? '#c77700' : '#c62828'}"></i></div><span class="note">explains ${rpFmt(d.r2, 0)}%${d.lag ? ` · ${d.lag} min earlier` : ''}</span></td><td>Higher ${esc(rpLc(d.c.name))} → ${d.r > 0 ? 'higher' : 'lower'} ${esc(rpLc(k.name))}</td><td class="num"><b>${rpFmt(d.lo, d.c.d)} – ${rpFmt(d.hi, d.c.d)}</b> ${esc(d.c.unit)}</td><td class="num">${rpFmt(d.out, 0)}%</td><td><span class="pill p-${inW ? 'ok' : 'bad'}">${rpFmt(d.c.last, d.c.d)} ${esc(d.c.unit)}</span></td></tr>`;
        })
        .join('')}</tbody></table></div><div class="note">"Keep between" is the range in which ${esc(rpLc(k.name))} stayed ${k.noLim ? 'close to its previous average' : 'within its limits'} ${P.word}. Links are checked with delays of up to one hour.</div>`;
    else h += `<div class="empty">No connected tag moves together with ${esc(rpLc(k.name))} clearly enough ${P.word}. Connect the tags that feed this process (for example dosing, water or temperature) to find its drivers.</div>`;
    h += `</div>`;
  }
  /* findings */
  const F = rpFindings(A, f);
  if (F.length) h += `<div><h3>Key findings</h3><div class="find">${F.map((x, i) => `<div class="fi ${x.lvl}"><div class="k">${i + 1}</div><div><div class="h">${esc(x.h)}</div><div class="e">${esc(x.e)}</div><div class="a"><b>Action:</b> ${esc(x.a)} <span class="who">${esc(x.who)}</span></div></div></div>`).join('')}</div></div>`;
  /* charts */
  if (A.st && A.st.lost > 1) h += `<div><h3>Most influencing issues · stopped time</h3>${rpChart('Why the key equipment stopped', rpPareto([['No material (starved)', A.st.starve, rpHM(A.st.starve)], ['Blocked downstream', A.st.block, rpHM(A.st.block)], ['Other stops', A.st.other, rpHM(A.st.other)]], 'min'), A.st.rate ? `Moulds lost = stopped minutes × ${A.st.rate} moulds per hour per line.` : 'Set the moulding rate in My reports → Targets to see moulds lost.')}</div>`;
  if (k) {
    const c1 = rpChart(`${k.name} · ${k.where}`, rpLine(k, f, A.W), 'Green band = limits · dashed red = optimum · red dots = outside');
    const c2 = A.drv[0] ? rpChart(`${A.drv[0].c.name} vs ${k.name}`, rpScatter(A.drv[0], k), 'Each dot = one time slot · line = trend · blue band = keep between') : rpChart(`${k.name} · previous vs current`, rpDist(k), 'Curve moved = the reading changed against the previous period');
    h += `<div class="two">${c1}${c2}</div>`;
  }
  /* maintenance */
  if (A.mt) {
    const rows = [...A.mt.open.map(e => `<tr><td><b>${esc(B(e.blk)?.name || '')}</b></td><td>${esc(e.task || '')}<br><span class="note">${esc(e.no || '')}${e.prio ? ' · ' + esc(e.prio) : ''}</span></td><td>Service request</td><td><span class="pill p-bad">Open</span></td><td>${esc(e.assign || e.by || '')}</td></tr>`), ...A.mt.jobs.slice(0, 6).map(j => `<tr><td><b>${esc(j.b.name || '')}</b></td><td>${esc(j.p.task || '')}</td><td>${esc((MNT_KS && MNT_KS[j.p.kind]) || '')}</td><td><span class="pill p-${j.s.st === 'over' ? 'bad' : 'warn'}">${esc(j.s.text)}</span></td><td>${esc(j.p.who || '')}</td></tr>`)];
    h += `<div><h3>Maintenance · due work and open requests</h3>${rows.length ? `<div class="tw"><table><thead><tr><th>Machine</th><th>Job</th><th>Type</th><th>Status</th><th>Responsible</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<div class="empty">Nothing due on the machines of this process.</div>'}`;
    if (A.link) {
      const L = A.link,
        isWo = !!L.wo,
        what = isWo ? L.wo.task : L.job.p.task,
        tag = isWo ? 'open request' : L.job.s.text;
      const rel = A.drv.find(d => d.c.b.id === L.b.id);
      const saw = rel ? `${rel.c.name} outside ${rpFmt(rel.lo, rel.c.d)}–${rpFmt(rel.hi, rel.c.d)} ${rel.c.unit} for ${rpFmt(rel.out, 0)}% of the time` : k.noLim ? `${k.name} moved from ${rpFmt(k.pavg, k.d)} to ${rpFmt(k.avg, k.d)} ${k.unit}` : `${k.name} out of limit ${rpFmt(100 - k.il, 0)}% of the time`;
      h += `<div class="ml"><div class="ml-h"><span class="ml-i" aria-hidden="true"></span>Overdue work on the same machine<span class="ml-tag">${esc(tag)}</span></div><div class="ml-ch"><div class="ml-s"><b>Due work</b>${esc(L.b.name)} · ${esc(what || '')}</div><i class="ml-ar"></i><div class="ml-s"><b>What we saw</b>${esc(saw)}</div><i class="ml-ar"></i><div class="ml-s bad"><b>Result</b>${esc(k.name)} · ${esc(k.where)} ${k.noLim ? 'changed against the ' + P.cmp : rpFmt(k.il, 0) + '% in limit'}</div></div><div class="ml-a"><span><b>Action</b> Check whether this job is behind the problem; do it at the next stop and see if ${esc(rpLc(k.name))} improves in the next report.</span><span class="who">Maintenance</span></div></div>`;
    }
    h += `</div>`;
  }
  /* all readings */
  if (A.R.length) h += `<div><h3>All readings · against the ${P.cmp}</h3><div class="tw"><table><thead><tr><th>Reading</th><th>Where</th><th>Limits</th><th>${P.cmp}</th><th>Average</th><th>Spread (σ)</th><th>In limit</th></tr></thead><tbody>${A.R.slice().sort((a, b) => (a.il ?? 101) - (b.il ?? 101)).slice(0, 15).map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.where)}</td><td class="num">${r.L ? `${rpFmt(r.L.lo, r.d)}–${rpFmt(r.L.hi, r.d)}` : '—'} ${esc(r.unit)}</td><td class="num">${rpFmt(r.pavg, r.d)}</td><td class="num"><b>${rpFmt(r.avg, r.d)}</b> ${r.pavg != null ? (r.avg >= r.pavg ? '▲' : '▼') : ''}</td><td class="num">${rpFmt(r.sd, r.d)}</td><td>${rpPill(r.il)}</td></tr>`).join('')}</tbody></table></div></div>`;
  return h;
}
function rpPlantHtml(X) {
  const f = X.f,
    P = RPP_F[f],
    A = X.plant;
  let h = '';
  const st = A.st;
  const worst = X.areas.filter(a => a.il != null).sort((a, b) => a.il - b.il)[0];
  const parts = [];
  if (st) parts.push(`key equipment stopped ${rpHM(st.lost)}${st.moulds(st.lost) != null ? ` ≈ ${rpFmt(st.moulds(st.lost), 0)} moulds lost` : ''}`);
  if (worst) parts.push(`weakest process: <b>${esc(worst.name)}</b> (${rpFmt(worst.il, 1)}% of readings in limit${worst.key ? `, ${esc(rpLc(worst.key.name))} · ${esc(worst.key.where)}` : ''})`);
  const links = X.areas.filter(a => a.link);
  if (links.length) parts.push(`${links.length} overdue maintenance job${links.length > 1 ? 's are' : ' is'} on the same machines as these problems`);
  h += `<div class="say warn"><b>Overall plant ${P.word}:</b> ${parts.join('; ') || 'no problems found in the connected data'}.</div>`;
  let tl = '';
  if (A.il != null) tl += rpTile('Readings in limit', rpFmt(A.il, 1) + '%', A.il >= 95 ? 'ok' : A.il >= 85 ? 'mid' : 'bad', `${P.cmp} ${rpFmt(A.pil, 1)}%`);
  if (st) {
    tl += rpTile('Key equipment stopped', rpHM(st.lost), 'bad', `${P.cmp} ${rpHM(st.plost)}`);
    if (st.moulds(st.lost) != null) tl += rpTile('Moulds lost (estimate)', rpFmt(st.moulds(st.lost), 0), 'bad', `at ${st.rate}/h per line`);
  }
  if (A.mt) tl += rpTile('Maintenance overdue', String(A.mt.over.length), A.mt.over.length ? 'bad' : 'ok', `${A.mt.open.length} open requests · ${A.mt.soon.length} due soon`);
  h += `<div class="tiles">${tl}</div>`;
  if (st && st.lost > 1) h += `<div><h3>Most influencing issues · stopped time</h3>${rpChart('What stopped the key equipment', rpPareto(st.lines.flatMap(l => [[`${l.name} · no material`, l.starve, rpHM(l.starve)], [`${l.name} · blocked`, l.block, rpHM(l.block)], [`${l.name} · other`, l.other, rpHM(l.other)]]).sort((a, b) => b[1] - a[1]).slice(0, 6), 'min'), 'The top six causes across all key equipment')}</div>`;
  /* top findings across the plant: the first finding of the three weakest areas */
  const top = X.areas
    .filter(a => a.key && (a.key.noLim || a.key.il < 99.5))
    .sort((a, b) => (a.key.il ?? 100) - (b.key.il ?? 100))
    .slice(0, 3)
    .map(a => ({ a, F: rpFindings(a, f)[0] }))
    .filter(x => x.F);
  if (top.length) h += `<div><h3>Key findings across the loop</h3><div class="find">${top.map((x, i) => `<div class="fi ${x.F.lvl}"><div class="k">${i + 1}</div><div><div class="h">${esc(x.a.name)} — ${esc(x.F.h)}</div><div class="e">${esc(x.F.e)}</div><div class="a"><b>Action:</b> ${esc(x.F.a)} <span class="who">${esc(x.F.who)}</span></div></div></div>`).join('')}</div></div>`;
  if (links.length) h += `<div><h3>Overdue work on the same machines as this period's problems</h3>${links.map(a => `<div class="ml"><div class="ml-h"><span class="ml-i"></span>${esc(a.name)}<span class="ml-tag">${esc(a.link.wo ? 'open request' : a.link.job.s.text)}</span></div><div class="ml-a" style="background:#fff"><span>${esc(a.link.b.name)} · ${esc(a.link.wo ? a.link.wo.task : a.link.job.p.task)} → ${esc(a.key.name)} · ${esc(a.key.where)} ${a.key.noLim ? 'changed' : rpFmt(a.key.il, 0) + '% in limit'}</span><span class="who">Maintenance</span></div></div>`).join('')}</div>`;
  h += `<div><h3>Every process at a glance</h3><div class="tw"><table><thead><tr><th>Process</th><th>Readings in limit</th><th>${P.cmp}</th><th>Weakest reading</th><th>Top driver</th><th>Overdue jobs</th><th>Status</th></tr></thead><tbody>${X.areas.map(a => `<tr><td><b>${esc(a.name)}</b></td><td class="num">${rpFmt(a.il, 1)}%</td><td class="num">${rpFmt(a.pil, 1)}%</td><td>${a.key ? `${esc(a.key.name)} · ${esc(a.key.where)} <span class="note">${a.key.noLim ? 'no limits' : rpFmt(a.key.il, 0) + '%'}</span>` : '—'}</td><td>${a.drv[0] ? `${esc(a.drv[0].c.name)} <span class="note">${rpFmt(a.drv[0].r2, 0)}%</span>` : '—'}</td><td class="num">${a.mt ? a.mt.over.length + a.mt.open.length : '—'}</td><td>${a.il == null ? '<span class="pill">no limits</span>' : `<span class="pill p-${a.il >= 95 ? 'ok' : a.il >= 85 ? 'warn' : 'bad'}">${a.il >= 95 ? 'Good' : a.il >= 85 ? 'Watch' : 'Act now'}</span>`}</td></tr>`).join('')}</tbody></table></div></div>`;
  return h;
}

/* ---------- styles (light, print-friendly, SandMan report colours) ---------- */
const RPP_CSS = `.rp{font-family:Calibri,'Segoe UI',Arial,sans-serif;color:#1f2a33;font-size:13px;background:#fff}
.rp .say{background:#eaf3e2;border-left:4px solid #5c9a2c;padding:9px 13px;line-height:1.5;border-radius:0 6px 6px 0;margin:0 0 12px}.rp .say.warn{background:#fdf2df;border-color:#c77700}
.rp .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-bottom:12px}
.rp .t{border:1px solid #d5dde3;border-radius:7px;padding:8px 11px}.rp .t .n{font-size:11.5px;color:#5d6b76}.rp .t .v{font:700 20px Consolas,monospace;margin:2px 0}.rp .t .d{font-size:11.5px;color:#5d6b76}
.rp .v.ok{color:#3e7d1c}.rp .v.mid{color:#c77700}.rp .v.bad{color:#c62828}
.rp h3{font-size:12.5px;margin:14px 0 6px;letter-spacing:.04em;text-transform:uppercase;color:#37474f}
.rp .tw{overflow-x:auto}.rp table{border-collapse:collapse;width:100%;font-size:12px}.rp th{background:#5e9e2a;color:#fff;text-align:left;padding:5px 7px;font-size:11px;border:1px solid #4b8221}.rp td{border:1px solid #d5dde3;padding:5px 7px;vertical-align:middle}
.rp td.num{font-family:Consolas,monospace;white-space:nowrap}.rp .note{font-size:11px;color:#5d6b76}
.rp .pill{display:inline-block;font-size:10.5px;font-weight:700;padding:1px 8px;border-radius:999px;background:#eef1f3;color:#5d6b76;white-space:nowrap}.rp .p-ok{background:#eaf3e2;color:#3e7d1c}.rp .p-warn{background:#fdf2df;color:#c77700}.rp .p-bad{background:#fbe7e7;color:#c62828}
.rp .bar{height:9px;background:#e3e8ec;border-radius:3px;overflow:hidden}.rp .bar i{display:block;height:100%}
.rp .find{display:flex;flex-direction:column;gap:7px}.rp .fi{display:grid;grid-template-columns:24px 1fr;gap:9px;border:1px solid #d5dde3;border-left:4px solid #c77700;border-radius:6px;padding:8px 11px;break-inside:avoid}.rp .fi.hi{border-left-color:#c62828}
.rp .fi .k{font:700 16px Consolas,monospace;color:#5d6b76}.rp .fi .h{font-weight:700}.rp .fi .e{color:#5d6b76;margin-top:2px;line-height:1.45}.rp .fi .a{margin-top:3px}.rp .fi .a b{color:#3e7d1c}
.rp .who{font-size:10.5px;color:#5d6b76;border:1px solid #d5dde3;border-radius:4px;padding:0 5px;margin-left:5px;white-space:nowrap}
.rp .two{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px;margin-top:10px}.rp .chart{border:1px solid #d5dde3;border-radius:6px;padding:7px 9px;break-inside:avoid}.rp .chart svg{width:100%;height:auto;display:block}.rp .chart text{fill:#5d6b76}.rp .ct{font-weight:700;text-align:center;font-size:12px}.rp .cs{font-size:11px;color:#5d6b76;text-align:center}
.rp .empty{border:1px dashed #c9d2d8;border-radius:6px;padding:9px 12px;color:#5d6b76;background:#f8fafb}
.rp .ml{border:1px solid #d5dde3;border-radius:8px;overflow:hidden;margin-top:9px;break-inside:avoid}.rp .ml-h{display:flex;align-items:center;gap:9px;padding:8px 12px;background:#F4F8E6;border-bottom:1px solid #d5dde3;font-weight:700;flex-wrap:wrap}
.rp .ml-i{width:20px;height:20px;border-radius:50%;background:#c62828;position:relative;flex:none}.rp .ml-i::before{content:"";position:absolute;inset:5px;border:2px solid #fff;border-radius:50%}
.rp .ml-tag{margin-left:auto;font-size:11px;color:#c62828;background:#fff;border:1px solid #f1c7c4;border-radius:999px;padding:1px 9px}
.rp .ml-ch{display:grid;grid-template-columns:1fr 16px 1fr 16px 1fr;gap:6px;padding:10px 12px}.rp .ml-s{background:#f6f8f9;border:1px solid #d5dde3;border-radius:6px;padding:7px 9px;line-height:1.4}.rp .ml-s b{display:block;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#5d6b76;margin-bottom:2px}.rp .ml-s.bad{background:#F4F8E6;border-color:#f1c7c4}.rp .ml-s.bad b{color:#c62828}
.rp .ml-ar{align-self:center;justify-self:center;border-top:6px solid transparent;border-bottom:6px solid transparent;border-left:9px solid #5d6b76}
.rp .ml-a{display:flex;justify-content:space-between;gap:9px;flex-wrap:wrap;padding:8px 12px;border-top:1px dashed #d5dde3;background:#eaf3e2}.rp .ml-a b{color:#3e7d1c;margin-right:4px}
.rp .sec{background:#3b4a52;color:#fff;font:700 15px Calibri,Arial;padding:8px 13px;margin:18px 0 10px;position:relative;overflow:hidden;display:flex;gap:9px;align-items:center}.rp .sec span{background:#5e9e2a;border-radius:50%;width:22px;height:22px;display:grid;place-items:center;font-size:12px}.rp .sec small{margin-left:auto;margin-right:26px;font-weight:400;opacity:.8;font-size:11.5px}.rp .sec::after{content:"";position:absolute;right:0;top:0;border-top:30px solid #5e9e2a;border-left:30px solid transparent}`;

function rpBody(X, which) {
  if (which !== 'all') {
    const A = X.areas.find(a => String(a.z.id) === String(which));
    return A ? rpAreaHtml(A, X.f, X) : '<div class="empty">This process has no connected readings.</div>';
  }
  let h = rpPlantHtml(X);
  X.areas.forEach((a, i) => (h += `<div class="sec"><span>${i + 1}</span>${esc(a.name)}<small>also sent on its own to the process in-charge</small></div>` + rpAreaHtml(a, X.f, X)));
  return h;
}
const rpPer = X => {
  const d = t => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `${d(X.W.cur.t0)} → ${d(X.W.cur.t1)}`;
};

/* ---------- in the Reports window ---------- */
function rptProcPage() {
  const Z = rptAreas();
  return `<section class="rq-card"><h4>Process reports <small>hourly, daily and weekly · built from the connected tags, key equipment and maintenance</small></h4>
 <div class="rq-row" style="flex-wrap:wrap;gap:8px;align-items:center"><div class="rq-seg">${Object.entries(RPP_F).map(([k, v]) => `<button class="ib ${RPP.f === k ? 'pri' : ''}" data-rpf="${k}">${v.lab}</button>`).join('')}</div>
 <select class="rq-in" id="rpA" style="width:auto;min-width:260px;flex:0 1 auto"><option value="all">Overall plant (all processes combined)</option>${Z.map(z => `<option value="${z.id}" ${String(RPP.a) === String(z.id) ? 'selected' : ''}>${esc(rptAreaName(z))}</option>`).join('')}</select>
 <span class="rq-grow"></span><button class="ib pri" id="rpPdf">⤓ Download PDF</button></div>
 <div class="rq-note">Key reading = the reading out of limit the longest. Top 2 tags = the connected readings that move with it most clearly (checked with delays up to one hour). Findings and maintenance links appear only when the numbers support them.</div></section>
 <div id="rpProcPrev" class="rq-wprev" style="background:#cfd6dc;border-radius:8px;padding:0"></div>`;
}
function rptWireProc() {
  const host = $('#rpProcPrev');
  if (!host) return;
  host.innerHTML = '<div class="rq-note">Working out the report…</div>';
  setTimeout(() => {
    const { html } = rptProcPdfHtml(RPP.f, RPP.a);
    /* the preview is the PDF itself: the same A4 sheets, scaled to the window */
    host.innerHTML = '<div class="rp-fit" style="position:relative;overflow:hidden"><iframe title="Report preview" style="border:0;width:860px;transform-origin:0 0;display:block;background:#cfd6dc"></iframe></div>';
    const fr = host.querySelector('iframe'),
      box = host.querySelector('.rp-fit');
    fr.onload = () => {
      const fit = () => {
        const d = fr.contentDocument;
        if (!d || !d.body) return;
        const s = Math.min(1, host.clientWidth / 860),
          hgt = d.documentElement.scrollHeight;
        fr.style.height = hgt + 'px';
        fr.style.transform = `scale(${s})`;
        box.style.height = hgt * s + 'px';
        box.style.width = 860 * s + 'px';
        box.style.margin = '0 auto';
      };
      fit();
      setTimeout(fit, 300);
    };
    fr.srcdoc = html;
  }, 30);
  document.querySelectorAll('[data-rpf]').forEach(b => (b.onclick = () => ((RPP.f = b.dataset.rpf), rptRender())));
  $('#rpA') && ($('#rpA').onchange = e => ((RPP.a = e.target.value), rptRender()));
  $('#rpPdf') && ($('#rpPdf').onclick = () => rptProcPdf());
}

/* ---------- PDF in the SandMan report layout (cover, summary, one section per process) ---------- */
function rptProcPdfHtml(f, which = 'all') {
  const X = rpModel(f),
    T = rptTargets(),
    P = RPP_F[f];
  const per = rpPer(X);
  const title = f === 'weekly' ? `WEEK- ${rptWk ? rptWk.num(X.W.cur.t1) : ''}` : `${P.lab.toUpperCase()} REPORT`;
  const one = which !== 'all' ? X.areas.filter(a => String(a.z.id) === String(which)) : null;
  const secs = one ? one.map(a => [`${a.name.replace(/^\w+ · /, '')} Statistics`, rpAreaHtml(a, f, X), 'Process in-charge']) : [['Overall Plant Statistics', rpPlantHtml(X), 'Plant head, production head, quality head'], ...X.areas.map(a => [`${a.name.replace(/^\w+ · /, '')} Statistics`, rpAreaHtml(a, f, X), 'Process in-charge'])];
  const sum = (one ? one.map(a => [a.name, a]) : [['Overall plant', X.plant], ...X.areas.map(a => [a.name, a])]).map(([n, a], i) => `<tr><td>${i + 1}</td><td>${esc(n)}</td><td>${a.key ? `${esc(a.key.name)} · ${esc(a.key.where)} ${a.key.noLim ? 'changed most' : rpFmt(a.key.il, 0) + '% in limit'}${a.drv[0] ? `; driven by ${esc(rpLc(a.drv[0].c.name))}` : ''}${a.link ? '; overdue work on the same machine' : ''}` : a.st ? `Key equipment stopped ${rpHM(a.st.lost)}` : 'Readings within limits'}</td><td class="pn" data-sec="${i}"></td></tr>`).join('');
  /* fixed A4 sheets: every page is exactly 210 × 297 mm on screen and on paper; the content is poured into the sheets
     after the page loads, starting a new sheet (with the section title, "continued") whenever a block would not fit */
  const css = `@page{size:A4;margin:0}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;background:#cfd6dc;font-family:Calibri,'Segoe UI',Arial,sans-serif}
#pgs{display:flex;flex-direction:column;align-items:center;gap:8mm;padding:8mm 0}
.pg{width:210mm;height:297mm;background:#fff;position:relative;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,.2);break-after:page;page-break-after:always}
.pg:last-child{break-after:auto;page-break-after:auto}
@media print{html,body{background:#fff}#pgs{display:block;padding:0}.pg{box-shadow:none;margin:0}}
.hdr{position:absolute;left:0;right:0;top:0;height:13mm;background:#3b4a52;color:#fff;font:700 15pt Calibri,Arial,sans-serif;padding:3mm 9mm}
.hdr:after{content:"";position:absolute;right:0;top:0;border-top:13mm solid #5e9e2a;border-left:17mm solid transparent}
.bd{position:absolute;top:18mm;bottom:16mm;left:9mm;right:9mm;overflow:hidden}
.ftr{position:absolute;left:0;right:0;bottom:0;height:10mm;background:#5e9e2a;color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 9mm;font:700 10.5pt Calibri,Arial}.ftr b{font-size:12.5pt}
.cover .cv-tri{position:absolute;left:0;top:0;width:26mm;height:100%;background:#3b4a52}.cover:before{content:"";position:absolute;right:0;bottom:10mm;border-bottom:140mm solid #5e9e2a;border-left:100mm solid transparent}
.cv-in{position:relative;padding:22mm 16mm 0 40mm}.cv-brand{text-align:right;font-weight:700;color:#c62828;font-size:12pt}.cover h1{font:italic 700 17pt Calibri,Arial;text-decoration:underline;margin:10mm 0 12mm}.cv-ty{font:900 32pt Arial;color:#3e6b1d;text-align:center}.cv-dt{font:700 14pt Calibri;text-align:center;margin:4mm 0 16mm}.cv-pr{text-align:center;font:700 12pt Calibri;color:#3b4a52;line-height:1.6}.cv-dl{text-align:center;font-size:9pt;color:#64748b;margin-top:6mm}
table.id{border-collapse:collapse;width:80%;margin:4mm auto 5mm;font-size:12pt}table.id td{border:2px solid #111;padding:1.2mm 4mm}table.id td:first-child{width:30%;text-align:center}
table.grid{border-collapse:collapse;width:100%;font-size:10pt}table.grid th{background:#5e9e2a;color:#fff;padding:1.6mm;border:1px solid #333}table.grid td{border:1px solid #333;padding:1.6mm}
.lead{font-size:10.5pt}.sent{font-size:9pt;color:#5d6b76;margin-top:3mm}
#src{position:absolute;left:-9999px;top:0;width:192mm}
${RPP_CSS}.rp{font-size:11.5px}.rp>*{margin-bottom:3.2mm}.rp h3{margin:0 0 1.5mm}.rp .say{margin:0 0 3mm}.rp .tiles{grid-template-columns:repeat(auto-fit,minmax(112px,1fr));margin:0 0 3mm}.rp .t .v{font-size:16px}.rp table{font-size:10.5px}.rp .chart svg{max-height:185px}.rp .two{margin-top:0}`;
  const cover = `<section class="pg cover"><div class="cv-tri"></div><div class="cv-in"><div class="cv-brand">${esc(T.foundry || DOC.name || '')}</div><h1>PROCESS MANAGEMENT REPORT</h1><div class="cv-ty">${esc(title)}</div><div class="cv-dt">${esc(per)}</div><div class="cv-pr">${['Overall plant', ...X.areas.map(a => a.name.replace(/^\w+ · /, ''))].map(esc).join(' · ')}</div><div class="cv-dl">Digital Loop · built from ${X.ALL.length} connected readings</div></div></section>`;
  const summary = `<div data-title="Summary"><table class="id"><tr><td>Foundry</td><td>${esc(T.foundry || DOC.name || '')}</td></tr><tr><td>Line</td><td>${esc(T.line || '')}</td></tr><tr><td>Period</td><td>${esc(per)}</td></tr></table><p class="lead">The table below summarises each section of the report.</p><table class="grid"><thead><tr><th>S.No</th><th>Section</th><th>Status &amp; Description</th><th>Page No</th></tr></thead><tbody>${sum}</tbody></table></div>`;
  const src = summary + secs.map((s, i) => `<div data-title="${esc(s[0])}" data-sec="${i}" class="rp">${s[1]}<p class="sent">Sent to: ${esc(s[2])}</p></div>`).join('');
  const js = `(function(){var src=document.getElementById('src'),out=document.getElementById('pgs'),n=1,first={};
function page(t){var p=document.createElement('section');p.className='pg';p.innerHTML='<div class="hdr"></div><div class="bd"></div><div class="ftr"><b>'+(++n)+'</b><span>www.sandman.co.in</span></div>';p.querySelector('.hdr').textContent=t;out.appendChild(p);var b=p.querySelector('.bd');b.className='bd'+(cur&&cur.classList.contains('rp')?' rp':'');return b;}
var cur=null;Array.prototype.slice.call(src.children).forEach(function(sec){cur=sec;var t=sec.getAttribute('data-title'),bd=page(t);if(sec.hasAttribute('data-sec'))first[sec.getAttribute('data-sec')]=n;
Array.prototype.slice.call(sec.children).forEach(function(el){bd.appendChild(el);if(bd.scrollHeight>bd.clientHeight+2&&bd.children.length>1){bd.removeChild(el);bd=page(t+' (continued)');bd.appendChild(el);}});});
Array.prototype.slice.call(document.querySelectorAll('.pn')).forEach(function(td){td.textContent=first[td.getAttribute('data-sec')]||'';});
src.parentNode.removeChild(src);document.body.setAttribute('data-ready','1');})();`;
  return { X, html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Process Management Report — ${esc(P.lab)}</title><style>${css}</style></head><body><div id="pgs">${cover}</div><div id="src">${src}</div><script>${js}<\/script></body></html>` };
}
function rptProcPdf() {
  const { X, html } = rptProcPdfHtml(RPP.f, RPP.a);
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups for this page to open the PDF report');
  w.document.open();
  w.document.write(html.replace('</body>', '<script>setTimeout(function(){print()},700)<\/script></body>'));
  w.document.close();
  const R = rptDoc();
  (R.hist = R.hist || []).unshift({ at: Date.now(), cid: '', name: `Process report — ${RPP_F[RPP.f].lab}`, period: rpPer(X), fmt: 'pdf', how: 'Made by hand', status: 'Downloaded' });
  save();
}

/* ---------- hook into the Reports window ---------- */
if (typeof RPT_TABS !== 'undefined' && !RPT_TABS.some(t => t[0] === 'proc')) RPT_TABS.splice(1, 0, ['proc', 'Process reports']);
{
  const _page = rptPage,
    _render = rptRender;
  rptPage = function () {
    return RPT_TAB === 'proc' ? rptProcPage() : _page();
  };
  rptRender = function () {
    _render();
    if (RPT_TAB === 'proc') {
      const tb = document.querySelector('#rptW .rq-ttl b');
      if (tb) tb.textContent = 'Process reports';
    }
    if (RPT_TAB === 'proc' && !RPT_FORM) rptWireProc();
  };
}
