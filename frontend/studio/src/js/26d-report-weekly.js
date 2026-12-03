/*! SandMan Digital Loop Studio — 26d-report-weekly.js
 *  v9.67 — Report periods and the weekly Process Management Report
 *  · Every report now covers a real period: current shift, previous shift, today, this week (from the shift
 *    timings), instead of "whatever the screen holds".
 *  · Weekly report in the same format as the SandMan Process Management Report: cover, summary table with page
 *    numbers, sand properties (two most deviated: line chart + distribution, previous vs current week, optimum),
 *    consumption box plots, production & plant running, stops & faults, system changes, how to read the plots.
 *    Every section is built from the connected tags and their roles (Report contents).
 */
let RPT_WIN = null,
  RPT_PER = 'cur';
const RPT_PERS = [
  ['cur', 'Current shift'],
  ['prev', 'Previous shift'],
  ['today', 'Today'],
  ['week', 'Last 7 days'],
];
/* history inside the active report window */
function rptHist(id) {
  const V = VAL[id],
    H = V && V.h ? V.h : [];
  if (!RPT_WIN || !H.length) return H;
  const lb = t => {
    let a = 0,
      b = H.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (H[m].t < t) a = m + 1;
      else b = m;
    }
    return a;
  };
  return H.slice(Math.max(0, lb(RPT_WIN.t0) - 1), lb(RPT_WIN.t1));
}
const rptHM = s => {
  const [h, m] = String(s || '0:0').split(':').map(Number);
  return h * 60 + (m || 0);
};
/* the window for a period name, from the shift timings */
function rptWinFor(per, now = Date.now()) {
  const R = rptDoc(),
    d0 = new Date(now);
  d0.setHours(0, 0, 0, 0);
  const sh = R.shifts.map(s => ({ s, a: rptHM(s.from), b: rptHM(s.to) }));
  const at = (dayMs, min) => dayMs + min * 60000;
  /* every shift occurrence over the last 3 days */
  const occ = [];
  for (let k = -2; k <= 0; k++) {
    const day = d0.getTime() + k * 864e5;
    sh.forEach(x => {
      const t0 = at(day, x.a),
        t1 = at(day, x.b <= x.a ? x.b + 1440 : x.b);
      occ.push({ name: x.s.name, t0, t1 });
    });
  }
  occ.sort((a, b) => a.t0 - b.t0);
  const cur = occ.filter(o => o.t0 <= now && now < o.t1).pop() || occ.filter(o => o.t1 <= now).pop();
  if (per === 'cur' && cur) return { t0: cur.t0, t1: Math.min(now, cur.t1), label: cur.name };
  if (per === 'prev' && cur) {
    const p = occ.filter(o => o.t1 <= cur.t0 + 1000).pop();
    if (p) return { t0: p.t0, t1: p.t1, label: p.name };
  }
  if (per === 'today') {
    const first = sh.length ? Math.min(...sh.map(x => x.a)) : 360;
    let t0 = at(d0.getTime(), first);
    if (t0 > now) t0 -= 864e5;
    return { t0, t1: now, label: 'Today' };
  }
  return { t0: now - 7 * 864e5, t1: now, label: 'Last 7 days' };
}
function rptPeriodTxt() {
  const f = t => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  if (RPT_WIN) return `${RPT_WIN.label} · ${f(RPT_WIN.t0)} – ${f(RPT_WIN.t1)}`;
  let t0 = Infinity,
    t1 = 0;
  for (const id in VAL) {
    const H = VAL[id].h;
    if (H && H.length) (t0 = Math.min(t0, H[0].t)), (t1 = Math.max(t1, H[H.length - 1].t));
  }
  return isFinite(t0) ? `${f(t0)} – ${f(t1)}` : 'no history yet';
}
function rptPeriodBar() {
  return `<div class="rq-pills rq-per" role="group" aria-label="Period">${RPT_PERS.map(([k, l]) => `<button class="${k === RPT_PER ? 'on' : ''}" data-per="${k}">${l}</button>`).join('')}</div>`;
}

/* ================= weekly Process Management Report ================= */
const rptWk = {
  /* ISO week number */
  num: t => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
    const w1 = new Date(d.getFullYear(), 0, 4);
    return 1 + Math.round(((d - w1) / 864e5 - 3 + ((w1.getDay() + 6) % 7)) / 7);
  },
  d: t => new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }),
};
function rptWeekWins(now = Date.now()) {
  let t0 = Infinity;
  for (const id in VAL) {
    const H = VAL[id].h;
    if (H && H.length) t0 = Math.min(t0, H[0].t);
  }
  const have = now - t0;
  if (have >= 14 * 864e5 - 3600e3) return { cur: { t0: now - 7 * 864e5, t1: now }, prev: { t0: now - 14 * 864e5, t1: now - 7 * 864e5 }, full: true };
  const mid = t0 + have / 2;
  return { cur: { t0: mid, t1: now }, prev: { t0, t1: mid }, full: false };
}
const rptVals = (id, w) => {
  const s = RPT_WIN;
  RPT_WIN = w;
  const v = rptHist(id)
    .map(p => +p.v)
    .filter(isFinite);
  RPT_WIN = s;
  return v;
};
const rptQ = (v, q) => {
  const a = v.slice().sort((x, y) => x - y);
  if (!a.length) return null;
  const i = (a.length - 1) * q,
    lo = Math.floor(i);
  return a[lo] + (a[Math.min(a.length - 1, lo + 1)] - a[lo]) * (i - lo);
};
const rptMean = v => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const rptSd = v => {
  const m = rptMean(v);
  return v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1)) : 0;
};
/* lab-type tags: one value per test */
const rptTests = (id, w) => {
  const s = RPT_WIN;
  RPT_WIN = w;
  const H = rptHist(id);
  RPT_WIN = s;
  const out = [];
  H.forEach((p, i) => {
    if (isFinite(+p.v) && (i === 0 || +p.v !== +H[i - 1].v)) out.push({ t: p.t, v: +p.v });
  });
  return out;
};

/* ---------- SVG charts ---------- */
const WC = { prev: '#9ec5e8', cur: '#7fb77e', curL: '#2f7d32', opt: '#d32f2f', base: '#f59e0b', grid: '#e5e7eb', ink: '#334155' };
function wkLine(pts, t0, t1, opt, lo, hi, w = 330, h = 170) {
  const L = 34,
    B = 22,
    T = 8,
    R = 6;
  const vs = pts.map(p => p.v).concat([opt, lo, hi].filter(x => x != null));
  if (!pts.length) return `<svg viewBox="0 0 ${w} ${h}"><text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="10" fill="#94a3b8">no data</text></svg>`;
  let mn = Math.min(...vs),
    mx = Math.max(...vs);
  const pad = (mx - mn) * 0.12 || 1;
  mn -= pad;
  mx += pad;
  const X = t => L + ((t - t0) / (t1 - t0 || 1)) * (w - L - R),
    Y = v => T + (1 - (v - mn) / (mx - mn)) * (h - T - B);
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const v = mn + ((mx - mn) * i) / 4,
      y = Y(v);
    g += `<line x1="${L}" x2="${w - R}" y1="${y}" y2="${y}" stroke="${WC.grid}"/><text x="${L - 4}" y="${y + 3}" text-anchor="end" font-size="8" fill="${WC.ink}">${rptN(v)}</text>`;
  }
  const days = Math.max(1, Math.round((t1 - t0) / 864e5));
  for (let i = 0; i <= days; i++) {
    const t = t0 + ((t1 - t0) * i) / days,
      x = X(t);
    g += `<text x="${x}" y="${h - 6}" text-anchor="middle" font-size="8" fill="${WC.ink}">${new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</text>`;
  }
  const ln = (v, c, dash) => (v == null ? '' : `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${c}" stroke-width="1.2" ${dash ? `stroke-dasharray="${dash}"` : ''}/>`);
  return `<svg viewBox="0 0 ${w} ${h}" font-family="Arial">${g}${ln(lo, '#64748b', '2 3')}${ln(hi, '#64748b', '2 3')}${ln(opt, WC.opt, '5 3')}<polyline points="${pts.map(p => X(p.t).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ')}" fill="none" stroke="${WC.curL}" stroke-width="1.4"/>${pts.length <= 80 ? pts.map(p => `<circle cx="${X(p.t).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="1.8" fill="${WC.curL}"/>`).join('') : ''}</svg>`;
}
function wkDensity(prev, cur, opt, w = 330, h = 170) {
  const all = prev.concat(cur).concat(opt != null ? [opt] : []);
  if (cur.length < 2) return `<svg viewBox="0 0 ${w} ${h}"><text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="10" fill="#94a3b8">not enough tests</text></svg>`;
  let mn = Math.min(...all),
    mx = Math.max(...all);
  const pad = (mx - mn) * 0.25 || 1;
  mn -= pad;
  mx += pad;
  const L = 10,
    B = 22,
    T = 8,
    R = 6,
    N = 70;
  const kde = v => {
    if (v.length < 2) return null;
    const bw = 1.06 * (rptSd(v) || (mx - mn) / 20) * Math.pow(v.length, -0.2);
    return Array.from({ length: N }, (_, i) => {
      const x = mn + ((mx - mn) * i) / (N - 1);
      return [x, v.reduce((a, s) => a + Math.exp(-0.5 * ((x - s) / bw) ** 2), 0) / (v.length * bw * 2.5066)];
    });
  };
  const A = kde(prev),
    Bc = kde(cur);
  const ymax = Math.max(...[A, Bc].filter(Boolean).flat().map(p => p[1])) || 1;
  const X = x => L + ((x - mn) / (mx - mn)) * (w - L - R),
    Y = y => T + (1 - y / ymax) * (h - T - B);
  const area = (P, c, o) => (P ? `<path d="M${X(P[0][0])},${Y(0)} ${P.map(p => `L${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')} L${X(P[P.length - 1][0])},${Y(0)} Z" fill="${c}" fill-opacity="${o}" stroke="${c}" stroke-width="1"/>` : '');
  let ax = `<line x1="${L}" x2="${w - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="#94a3b8"/>`;
  for (let i = 0; i <= 4; i++) {
    const v = mn + ((mx - mn) * i) / 4;
    ax += `<text x="${X(v)}" y="${h - 6}" text-anchor="middle" font-size="8" fill="${WC.ink}">${rptN(v)}</text>`;
  }
  return `<svg viewBox="0 0 ${w} ${h}" font-family="Arial">${ax}${area(A, WC.prev, 0.55)}${area(Bc, WC.cur, 0.55)}${opt != null ? `<line x1="${X(opt)}" x2="${X(opt)}" y1="${T}" y2="${Y(0)}" stroke="${WC.opt}" stroke-dasharray="4 3" stroke-width="1.3"/>` : ''}
 <g font-size="8" fill="${WC.ink}"><rect x="${w - 92}" y="${T}" width="9" height="7" fill="${WC.prev}"/><text x="${w - 80}" y="${T + 7}">previous week</text><rect x="${w - 92}" y="${T + 11}" width="9" height="7" fill="${WC.cur}"/><text x="${w - 80}" y="${T + 18}">current week</text><line x1="${w - 92}" x2="${w - 83}" y1="${T + 26}" y2="${T + 26}" stroke="${WC.opt}" stroke-dasharray="3 2"/><text x="${w - 80}" y="${T + 29}">optimum ${opt != null ? rptN(opt) : ''}</text></g></svg>`;
}
function wkBox(groups, base, w = 330, h = 190) {
  const vals = groups.flatMap(g => g.v).concat(base != null ? [base] : []);
  if (!vals.length) return `<svg viewBox="0 0 ${w} ${h}"><text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="10" fill="#94a3b8">no data</text></svg>`;
  let mn = Math.min(...vals),
    mx = Math.max(...vals);
  const pad = (mx - mn) * 0.12 || 1;
  mn -= pad;
  mx += pad;
  const L = 36,
    B = 20,
    T = 14,
    R = 8,
    cw = (w - L - R) / groups.length;
  const Y = v => T + (1 - (v - mn) / (mx - mn)) * (h - T - B);
  let s = '';
  for (let i = 0; i <= 4; i++) {
    const v = mn + ((mx - mn) * i) / 4;
    s += `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${WC.grid}"/><text x="${L - 4}" y="${Y(v) + 3}" text-anchor="end" font-size="8" fill="${WC.ink}">${rptN(v)}</text>`;
  }
  groups.forEach((g, i) => {
    const cx = L + cw * (i + 0.5),
      bw = Math.min(46, cw * 0.55);
    if (g.v.length) {
      const q1 = rptQ(g.v, 0.25),
        q2 = rptQ(g.v, 0.5),
        q3 = rptQ(g.v, 0.75),
        iqr = q3 - q1,
        lo = Math.max(Math.min(...g.v), q1 - 1.5 * iqr),
        hi = Math.min(Math.max(...g.v), q3 + 1.5 * iqr);
      s += `<line x1="${cx}" x2="${cx}" y1="${Y(hi)}" y2="${Y(q3)}" stroke="#334155"/><line x1="${cx}" x2="${cx}" y1="${Y(q1)}" y2="${Y(lo)}" stroke="#334155"/><line x1="${cx - bw / 4}" x2="${cx + bw / 4}" y1="${Y(hi)}" y2="${Y(hi)}" stroke="#334155"/><line x1="${cx - bw / 4}" x2="${cx + bw / 4}" y1="${Y(lo)}" y2="${Y(lo)}" stroke="#334155"/>
 <rect x="${cx - bw / 2}" y="${Y(q3)}" width="${bw}" height="${Math.max(1, Y(q1) - Y(q3))}" fill="${g.c}" stroke="#334155" stroke-width=".8"/><line x1="${cx - bw / 2}" x2="${cx + bw / 2}" y1="${Y(q2)}" y2="${Y(q2)}" stroke="#0f172a" stroke-width="1.4"/>`;
      g.v.filter(v => v < lo || v > hi)
        .slice(0, 20)
        .forEach(v => (s += `<circle cx="${cx}" cy="${Y(v)}" r="2" fill="none" stroke="#334155"/>`));
    } else s += `<text x="${cx}" y="${h / 2}" text-anchor="middle" font-size="8" fill="#94a3b8">no data</text>`;
    s += `<text x="${cx}" y="${h - 6}" text-anchor="middle" font-size="8.5" fill="${WC.ink}">${esc(g.l)}</text>`;
  });
  if (base != null) s += `<line x1="${L}" x2="${w - R}" y1="${Y(base)}" y2="${Y(base)}" stroke="${WC.opt}" stroke-dasharray="5 3"/><text x="${w - R}" y="${Y(base) - 3}" text-anchor="end" font-size="8" fill="${WC.opt}">set point ${rptN(base)}</text>`;
  return `<svg viewBox="0 0 ${w} ${h}" font-family="Arial">${s}</svg>`;
}
function wkBars(items, w = 680, h = 200, unit = '', target = null) {
  if (!items.length) return '';
  const L = 40,
    B = 26,
    T = 14,
    R = 8,
    mx = Math.max(...items.map(i => i.v), target || 0) * 1.15 || 1,
    cw = (w - L - R) / items.length;
  const Y = v => T + (1 - v / mx) * (h - T - B);
  let s = '';
  for (let i = 0; i <= 4; i++) {
    const v = (mx * i) / 4;
    s += `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${WC.grid}"/><text x="${L - 4}" y="${Y(v) + 3}" text-anchor="end" font-size="8" fill="${WC.ink}">${rptN(v)}</text>`;
  }
  items.forEach((it, i) => {
    const x = L + cw * i + cw * 0.18,
      bw = cw * 0.64;
    s += `<rect x="${x}" y="${Y(it.v)}" width="${bw}" height="${Y(0) - Y(it.v)}" fill="${it.c || '#4f9a3a'}"/><text x="${x + bw / 2}" y="${Y(it.v) - 3}" text-anchor="middle" font-size="8" fill="${WC.ink}">${rptN(it.v)}${unit}</text><text x="${x + bw / 2}" y="${h - 9}" text-anchor="middle" font-size="8" fill="${WC.ink}">${esc(it.l)}</text>`;
  });
  if (target != null) s += `<line x1="${L}" x2="${w - R}" y1="${Y(target)}" y2="${Y(target)}" stroke="${WC.opt}" stroke-dasharray="5 3"/><text x="${w - R}" y="${Y(target) - 3}" text-anchor="end" font-size="8" fill="${WC.opt}">target ${rptN(target)}${unit}</text>`;
  return `<svg viewBox="0 0 ${w} ${h}" font-family="Arial">${s}</svg>`;
}

/* ---------- the weekly model ---------- */
function rptWeekModel(now = Date.now()) {
  const W = rptWeekWins(now),
    R = rptDoc(),
    T = rptTargets();
  const save = RPT_WIN;
  RPT_WIN = { ...W.cur, label: 'Current week' };
  const Mo = rptModel(null);
  RPT_WIN = { ...W.prev, label: 'Previous week' };
  const Mp = rptModel(null);
  RPT_WIN = save;
  /* sand properties: deviation from optimum, in standard deviations */
  const sand = Mo.quality.map(q => {
    const t = REG[q.t.id],
      sp = spec(t),
      opt = t.typ != null ? +t.typ : q.lo != null && q.hi != null ? (q.lo + q.hi) / 2 : null;
    const cur = rptTests(q.t.id, W.cur),
      prev = rptTests(q.t.id, W.prev),
      cv = cur.map(x => x.v),
      pv = prev.map(x => x.v);
    const m = rptMean(cv),
      mp = rptMean(pv),
      sd = sp.sd > 0 ? sp.sd : rptSd(cv) || 1;
    return { q, opt, cur, prev, m, mp, dev: opt != null && m != null ? Math.abs(m - opt) / sd : 0, inn: q.inn, n: cur.length };
  });
  const dev = sand.filter(s => s.n >= 2 && s.opt != null).sort((a, b) => b.dev - a.dev);
  /* consumption per batch */
  const cons = Mo.additions.map(a => {
    const id = a.t.id,
      cv = rptTests(id, W.cur).map(x => x.v),
      pv = rptTests(id, W.prev).map(x => x.v);
    return { a, cv, pv, base: REG[id].typ != null ? +REG[id].typ : null, m: rptMean(cv), mp: rptMean(pv) };
  });
  /* daily figures in the current week */
  const days = [];
  for (let t = W.cur.t0; t < W.cur.t1 - 3600e3; t += 864e5) days.push({ t0: t, t1: Math.min(W.cur.t1, t + 864e5) });
  const daily = days.map(d => {
    const s = RPT_WIN;
    RPT_WIN = { ...d, label: '' };
    const M = rptModel(null);
    RPT_WIN = s;
    return { d, util: M.K.util, avail: M.K.avail, out: M.K.actual, plan: M.K.plan, lost: M.K.lost, cnt: M.counters };
  });
  /* notes for the week */
  const notes = (R.notes || []).filter(n => n.t >= W.cur.t0 && n.t <= W.cur.t1).sort((a, b) => a.t - b.t);
  return { W, Mo, Mp, sand, dev, cons, daily, notes, T, week: rptWk.num(W.cur.t1 - 1000) };
}
function rptWeekStatus(X) {
  const S = [];
  const top = X.dev.filter(s => s.dev > 1).slice(0, 2);
  S.push(['Green Sand Statistics', top.length ? `${top.map(s => s.q.t.name + ' (' + s.q.t.b.name + ')').join(' and ')} ${top.length > 1 ? 'have' : 'has'} been identified to be deviating away from optimum levels.` : X.sand.length ? 'All sand properties stayed close to their optimum.' : 'No sand property tags connected.']);
  const cc = X.cons.filter(c => c.m != null && c.mp != null).map(c => ({ c, ch: (c.m - c.mp) / (Math.abs(c.mp) || 1) })).sort((a, b) => Math.abs(b.ch) - Math.abs(a.ch))[0];
  S.push(['Consumption Statistics', cc ? `${cc.c.a.t.name} per batch ${cc.ch >= 0 ? 'up' : 'down'} ${Math.abs(cc.ch * 100).toFixed(1)}% on the previous week.` : X.cons.length ? 'Consumption steady on the previous week.' : 'No addition tags connected.']);
  const K = X.Mo.K,
    Kp = X.Mp.K;
  S.push(['Production Statistics', K.plan ? `${K.est ? 'Estimated output' : 'Output'} ${rptMoulds(K.actual)} of ${rptMoulds(K.plan)} planned (${rptPct(K.actual / K.plan)})${Kp.plan ? `; previous week ${rptPct(Kp.actual / Kp.plan)}` : ''}.` : K.util != null ? `Key equipment ran ${rptPct(K.util)} of the time.` : 'No key equipment set.']);
  S.push(['Plant Running Statistics', K.util != null ? `Stopped ${rptDur(K.lost)} — most ${RPT_CAUSE[K.causes[0].c][0].toLowerCase()}${Kp.lost != null ? `; previous week ${rptDur(Kp.lost)}` : ''}.` : K.avail != null ? `Equipment ran ${rptPct(K.avail)} on average.` : 'No running signals connected.']);
  S.push(['Annotations', `${X.notes.length} system change${X.notes.length === 1 ? '' : 's'} recorded for the week.`]);
  S.push(['Instructions for plot', 'How to read the line chart, the distribution plot and the box plot.']);
  return S;
}
function rptWeekHtml(X) {
  const R = rptDoc(),
    T = X.T,
    d = rptWk.d,
    per = `${d(X.W.cur.t0)} to ${d(X.W.cur.t1)}`,
    foundry = T.foundry || DOC.plant?.name || '—',
    line = T.line || DOC.name || '—';
  const pg = (n, title, body) => `<section class="pg"><div class="hd">${esc(title)}</div><div class="bd">${body}</div><div class="ft"><b>${n}</b><span>www.sandman.co.in</span></div></section>`;
  const S = rptWeekStatus(X);
  const pages = [];
  /* 1 cover */
  pages.push(`<section class="pg cover"><div class="cv-tri"></div><div class="cv-in"><div class="cv-brand">${esc(foundry)}</div><h1>PROCESS MANAGEMENT REPORT</h1><div class="cv-wk">WEEK- ${X.week}</div><div class="cv-dt">${per}</div><div class="cv-sm">sand<b>man</b></div><div class="cv-tag">Green Sand · <i>Art to Analytics</i></div><div class="cv-dl">SandMan Digital Loop · built from ${X.Mo.tags.length} connected tags</div></div><div class="ft"><b>1</b><span>www.sandman.co.in</span></div></section>`);
  /* 2 summary */
  const pageOf = ['3', '4', '5', '6', '7', '8'];
  pages.push(
    pg(
      2,
      'Sandman Summary',
      `<table class="id"><tr><td>Foundry</td><td>${esc(foundry)}</td></tr><tr><td>Line</td><td>${esc(line)}</td></tr><tr><td>Period</td><td>${per}</td></tr></table>
 <p class="lead">The table below provides the summary of the statistics present in the report${X.W.full ? '' : ' (less than two weeks of data available: previous and current are the first and second half of the data)'}.</p>
 <table class="grid"><thead><tr><th>S.No</th><th>Description</th><th>Status &amp; Description</th><th>Page No</th></tr></thead><tbody>${S.map((s, i) => `<tr><td>${i + 1}</td><td>${s[0]}</td><td>${esc(s[1])}</td><td>${pageOf[i]}</td></tr>`).join('')}</tbody></table>`
    )
  );
  /* 3 green sand */
  const top = X.dev.slice(0, 2);
  pages.push(
    pg(
      3,
      'Green Sand Statistics',
      `<h3>A) Sand Properties Deviation</h3><p class="lead">The top two most deviated sand properties from optimum values${top.length ? ': ' + top.map((s, i) => `${'ab'[i]}) ${esc(s.q.t.name)} (${esc(s.q.t.unit)}) — ${esc(s.q.t.b.name)}`).join('  ') : ''}</p>
 ${
   top.length
     ? top
         .map(
           s => `<div class="pair"><div class="ttl">${esc(s.q.t.name)} (${esc(s.q.t.unit)}) · ${esc(s.q.t.b.name)}</div><div class="two"><div><div class="cap">Line chart · current week</div>${wkLine(s.cur, X.W.cur.t0, X.W.cur.t1, s.opt, s.q.lo, s.q.hi)}</div><div><div class="cap">Distribution plot · previous vs current week</div>${wkDensity(
             s.prev.map(x => x.v),
             s.cur.map(x => x.v),
             s.opt
           )}</div></div><div class="cap2">Current avg ${rptN(s.m)} · previous ${rptN(s.mp)} · optimum ${rptN(s.opt)} · ${s.n} tests · in spec ${rptPct(s.inn)}</div></div>`
         )
         .join('')
     : '<p class="lead">No sand property tags with an optimum are connected.</p>'
 }
 <h3>B) All Sand Properties</h3><table class="grid"><thead><tr><th>Parameter</th><th>Where</th><th>Optimum</th><th>Previous week</th><th>Current week</th><th>Tests</th><th>In spec</th></tr></thead><tbody>${X.sand
   .slice()
   .sort((a, b) => b.dev - a.dev)
   .map(s => `<tr><td>${esc(s.q.t.name)} (${esc(s.q.t.unit)})</td><td>${esc(s.q.t.b.name)}</td><td>${rptN(s.opt)}</td><td>${rptN(s.mp)}</td><td><b>${rptN(s.m)}</b> ${s.mp != null && s.m != null ? (s.m > s.mp ? '▲' : s.m < s.mp ? '▼' : '') : ''}</td><td>${s.n}</td><td>${s.inn == null ? '—' : rptPct(s.inn)}</td></tr>`)
   .join('')}</tbody></table><p class="note">*To understand the statistics of other sand parameters, visit SandMan.</p>`
    )
  );
  /* 4 consumption */
  pages.push(
    pg(
      4,
      'Consumption Statistics',
      `<p class="lead">Consumption Statistics ${per}</p><div class="boxes">${
        X.cons.length
          ? X.cons
              .map(
                c => `<div class="bx"><div class="ttl">${esc(c.a.t.name)} (${esc(c.a.t.unit)}/batch)</div>${wkBox(
                  [
                    { l: 'Previous week', v: c.pv, c: '#c9dcf0' },
                    { l: 'Current week', v: c.cv, c: '#2f6db5' },
                  ],
                  c.base
                )}<div class="cap2">Current avg ${rptN(c.m)} · previous ${rptN(c.mp)}${c.a.tot != null ? ` · total ${rptN(c.a.tot)} ${esc(c.a.t.unit)}` : ''}</div></div>`
              )
              .join('')
          : '<p class="lead">No addition tags connected.</p>'
      }</div><p class="note">*Kg/Batch based on the connected per-batch readings.</p>`
    )
  );
  /* 5 production */
  const K = X.Mo.K,
    Kp = X.Mp.K;
  const dl = t => new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  const outBars = X.daily.filter(x => x.out != null).map(x => ({ l: dl(x.d.t0), v: x.out, c: x.plan && x.out / x.plan >= 0.95 ? '#4f9a3a' : '#e0a030' }));
  const utilBars = X.daily.filter(x => x.util != null || x.avail != null).map(x => ({ l: dl(x.d.t0), v: +(((x.util ?? x.avail) || 0) * 100).toFixed(1), c: '#4f9a3a' }));
  pages.push(
    pg(
      5,
      'Production Statistics',
      `${outBars.length ? `<div class="ttl">${K.est ? 'Estimated output' : 'Output'} per day · current week</div>${wkBars(outBars, 680, 190, '', X.daily[0] && X.daily[0].plan ? X.daily[0].plan : null)}` : ''}
 <div class="ttl">${X.Mo.keys.length ? 'Key equipment' : 'Equipment'} running time per day (%)</div>${wkBars(utilBars, 680, 190, '%', T.util ?? 95)}
 <table class="grid"><thead><tr><th></th><th>Previous week</th><th>Current week</th></tr></thead><tbody>
 ${K.plan ? `<tr><td>${K.est ? 'Output (estimate)' : 'Output'} / plan</td><td>${Kp.plan ? `${rptMoulds(Kp.actual)} / ${rptMoulds(Kp.plan)}` : '—'}</td><td><b>${rptMoulds(K.actual)} / ${rptMoulds(K.plan)}</b> (${rptPct(K.actual / K.plan)})</td></tr>` : ''}
 ${K.util != null ? `<tr><td>Key equipment running</td><td>${rptPct(Kp.util)}</td><td><b>${rptPct(K.util)}</b></td></tr>` : ''}
 ${K.avail != null ? `<tr><td>All equipment running (average)</td><td>${rptPct(Kp.avail)}</td><td><b>${rptPct(K.avail)}</b></td></tr>` : ''}
 ${X.Mo.counters.map(c => `<tr><td>${esc(c.t.name)}</td><td>${(X.Mp.counters.find(p => p.t.id === c.t.id) || {}).n ?? '—'}</td><td><b>${c.n}</b></td></tr>`).join('')}</tbody></table>${K.est ? '<p class="note">*Estimated output = plan × running time. Connect an output counter in Report contents for actual figures.</p>' : ''}`
    )
  );
  /* 6 plant running & stops */
  pages.push(
    pg(
      6,
      'Plant Running Statistics',
      `${
        X.Mo.keys.length
          ? `<div class="ttl">Stopped time by cause · previous vs current week</div><table class="grid"><thead><tr><th>Equipment</th><th>Week</th><th style="width:44%">Stopped time by cause</th><th>Stopped</th><th>Running</th></tr></thead><tbody>${X.Mo.keys
              .map(r => {
                const p = X.Mp.keys.find(x => x.k.lamp === r.k.lamp) || {};
                const bar = q => `<div class="sb">${['starve', 'block', 'other'].filter(c => (q[c] || 0) > 0.05).map(c => `<i style="flex:${q[c].toFixed(2)} 1 0;background:${RPT_CAUSE[c][1]}"></i>`).join('') || '<i style="flex:1;background:#e5e7eb"></i>'}</div>`;
                return `<tr><td rowspan="2"><b>${esc(r.name)}</b></td><td>Previous</td><td>${bar(p)}</td><td>${p.lost != null ? rptDur(p.lost) : '—'}</td><td>${rptPct(p.util)}</td></tr><tr><td>Current</td><td>${bar(r)}</td><td><b>${rptDur(r.lost)}</b></td><td><b>${rptPct(r.util)}</b></td></tr>`;
              })
              .join('')}</tbody></table><div class="lg">${['starve', 'block', 'other'].map(c => `<span><i style="background:${RPT_CAUSE[c][1]}"></i>${RPT_CAUSE[c][0]}</span>`).join('')}</div>`
          : ''
      }
 <div class="ttl">Equipment with the most stopped time · current week</div><table class="grid"><thead><tr><th>Equipment</th><th>Area</th><th>Stops</th><th>Stopped</th><th>Previous week</th></tr></thead><tbody>${X.Mo.runs
   .slice()
   .sort((a, b) => b.lost - a.lost)
   .slice(0, 10)
   .map(r => {
     const p = X.Mp.runs.find(x => x.t.id === r.t.id);
     return `<tr><td>${esc(r.t.name)}</td><td>${esc(r.t.area)}</td><td>${r.st.stops}</td><td><b>${rptDur(r.lost)}</b></td><td>${p ? rptDur(p.lost) : '—'}</td></tr>`;
   })
   .join('')}</tbody></table>
 ${X.Mo.faults.length ? `<div class="ttl">Fault &amp; warning signals · current week</div><table class="grid"><tbody>${X.Mo.faults.slice(0, 8).map(f => `<tr><td>${esc(f.t.name)}</td><td>${esc(f.t.b.name)}</td><td><b>${rptDur(f.onMin)}</b></td></tr>`).join('')}</tbody></table>` : ''}`
    )
  );
  /* 7 annotations */
  pages.push(
    pg(
      7,
      'Annotations',
      `<div class="ttl">System Changes</div><table class="grid"><thead><tr><th>S.No</th><th>Date</th><th>Shift</th><th>Description</th></tr></thead><tbody>${X.notes.length ? X.notes.map((n, i) => `<tr><td>${i + 1}</td><td>${new Date(n.t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })}</td><td>${esc(n.shift || 'ALL')}</td><td>${esc(n.text)}</td></tr>`).join('') : '<tr><td>1</td><td></td><td></td><td>No system changes recorded for the week.</td></tr>'}</tbody></table>`
    )
  );
  /* 8 instructions */
  pages.push(
    pg(
      8,
      'Instructions for plot',
      `<div class="ttl">Line chart</div><p class="lead">Each point is one test or reading in the week. The red dashed line is the optimum; grey dotted lines are the low and high limits.</p>
 <div class="ttl">Distribution (density) plot</div><p class="lead">Shows where the values were concentrated. The peak is the most common value; a wide curve means the property varied a lot. Blue is the previous week, green the current week — a shift between them shows the property moved.</p>
 <div class="ttl">Box plot</div>${wkBox(
   [
     { l: 'Example', v: [10, 11, 11.5, 12, 12, 12.3, 12.8, 13, 13.5, 14, 17], c: '#c9dcf0' },
   ],
   null,
   330,
   170
 )}<p class="lead">The box spans the middle half of the values (Q1 to Q3); the black line is the median. Whiskers reach the lowest and highest values within 1.5 × the box height; circles beyond them are outliers. The red dashed line is the set point.</p>`
    )
  );
  const css = `.pgs{display:flex;flex-direction:column;align-items:center;gap:8mm;font-family:Calibri,'Segoe UI',Arial,sans-serif;color:#111}
.pg{width:210mm;height:297mm;background:#fff;position:relative;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.18);break-after:page}
.pg:last-child{break-after:auto}
.hd{background:#3b4a52;color:#fff;font:700 15pt Calibri,Arial,sans-serif;padding:3.5mm 9mm;position:relative}
.hd:after{content:"";position:absolute;right:0;top:0;border-top:12mm solid #5e9e2a;border-left:16mm solid transparent}
.bd{padding:6mm 10mm 0}
.ft{position:absolute;left:0;right:0;bottom:0;height:11mm;background:#5e9e2a;color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 9mm;font:700 11pt Calibri,Arial}
.ft b{font-size:13pt}
h3{font-size:12pt;margin:2mm 0 1mm}.lead{font-size:9.5pt;margin:1mm 0 3mm;line-height:1.35}.note{font-size:8pt;color:#475569}
.ttl{font-weight:700;font-size:10.5pt;text-align:center;margin:3mm 0 1mm}.cap{font-size:8.5pt;font-weight:700;text-align:center}.cap2{font-size:8pt;color:#475569;text-align:center;margin-bottom:2mm}
.two{display:grid;grid-template-columns:1fr 1fr;gap:3mm;border:1px solid #111;padding:2mm}
.pair{margin-bottom:3mm}.pair svg,.bx svg{width:100%;height:auto;display:block}
.boxes{display:grid;grid-template-columns:1fr 1fr;gap:4mm}.bx{border:1px solid #111;padding:2mm}
table.grid{border-collapse:collapse;width:100%;font-size:9pt;margin:2mm 0}table.grid th{background:#5e9e2a;color:#fff;padding:1.6mm;border:1px solid #333;font-size:8.5pt}table.grid td{border:1px solid #333;padding:1.6mm}
table.id{border-collapse:collapse;width:80%;margin:4mm auto 5mm;font-size:12pt}table.id td{border:2px solid #111;padding:1.2mm 4mm}table.id td:first-child{width:35%;text-align:center}
.sb{display:flex;height:3.4mm;border-radius:.6mm;overflow:hidden;background:#f1f5f9}.sb i{display:block}
.lg{display:flex;gap:5mm;font-size:8pt;justify-content:center}.lg i{display:inline-block;width:2.6mm;height:2.6mm;margin-right:1mm;vertical-align:-.3mm}
.pg>svg{width:100%}
.cover{background:#fff}.cv-tri{position:absolute;left:0;top:0;width:28mm;height:100%;background:#3b4a52}.cover:before{content:"";position:absolute;right:0;bottom:11mm;border-bottom:150mm solid #5e9e2a;border-left:110mm solid transparent;opacity:.95}
.cv-in{position:relative;padding:22mm 18mm 0 42mm}.cv-brand{text-align:right;font-weight:700;color:#c62828;font-size:12pt}
.cover h1{font:italic 700 17pt Calibri,Arial;text-decoration:underline;margin:10mm 0 12mm}.cv-wk{font:900 36pt Arial;color:#3e6b1d;text-align:center}.cv-dt{font:700 14pt Calibri;text-align:center;margin:4mm 0 22mm}
.cv-sm{font:44pt Arial;color:#3b4a52;text-align:center}.cv-sm b{color:#7fb03c;font-weight:400}.cv-tag{text-align:center;font-size:12pt;color:#3b4a52}.cv-dl{text-align:center;font-size:9pt;color:#64748b;margin-top:6mm}`;
  return { css, body: `<div class="pgs">${pages.join('')}</div>` };
}
function rptWeekPdf(c) {
  const X = rptWeekModel(),
    H = rptWeekHtml(X);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Process Management Report — Week ${X.week}</title><style>@page{size:A4;margin:0}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0;background:#cbd5e1}@media print{body{background:#fff}.pgs{gap:0!important}.pg{box-shadow:none}}${H.css}</style></head><body>${H.body}<script>setTimeout(()=>print(),400)<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups for this page to open the PDF report');
  w.document.open();
  w.document.write(html);
  w.document.close();
  const R = rptDoc();
  R.hist.unshift({ at: Date.now(), cid: (c && c.id) || '', name: `Process Management Report — Week ${X.week}`, period: `${rptWk.d(X.W.cur.t0)} to ${rptWk.d(X.W.cur.t1)}`, fmt: 'pdf', how: 'Made by hand', status: c && c.to && c.to.length ? 'Waiting for e-mail service' : 'Downloaded' });
  save();
}
/* in-app page: the same pages, scaled, plus the notes form */
function rptWeekPage() {
  return `<section class="rq-card"><h4>Weekly Process Management Report <small>same format as the SandMan weekly report · built from the connected tags</small></h4>
 <div class="rq-row" style="align-items:flex-end"><div class="rq-grow"><div class="rq-note">Previous week vs current week, with optimum and set points from the tag specification. Foundry and line names come from My reports → Targets.</div></div><button class="ib pri" id="rwPdf">Open as PDF</button></div></section>
 <section class="rq-card"><h4>System changes for the week <small>shown on the Annotations page</small></h4>
 <div class="rq-shr"><label>Date <input class="rq-in t" type="date" id="rnD" value="${new Date().toISOString().slice(0, 10)}"></label><label>Shift <select class="rq-in t" id="rnS"><option>ALL</option>${rptDoc().shifts.map(s => `<option>${esc(s.name)}</option>`).join('')}</select></label><input class="rq-in" id="rnT" placeholder="e.g. New sand reduced from 10 to 7 kg at line 1 — hopper stock high" style="flex:1;min-width:260px"><button class="ib" id="rnAdd">Add</button></div>
 ${(rptDoc().notes || [])
   .slice()
   .sort((a, b) => b.t - a.t)
   .slice(0, 8)
   .map((n, i) => `<div class="rq-li"><div><b>${esc(n.text)}</b><small>${new Date(n.t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} · ${esc(n.shift)}</small></div><button class="ib" data-ndel="${n.id}" aria-label="Remove">✕</button></div>`)
   .join('')}</section>
 <div id="rwPrev" class="rq-wprev"></div>`;
}
function rptWireWeek() {
  const R = rptDoc();
  if (!R.notes) R.notes = [];
  const host = $('#rwPrev');
  if (host) {
    const X = rptWeekModel(),
      H = rptWeekHtml(X);
    const sh = host.shadowRoot || host.attachShadow({ mode: 'open' });
    sh.innerHTML = `<style>${H.css}.pgs{zoom:.62;padding:6mm 0}</style>${H.body}`;
  }
  $('#rwPdf') && ($('#rwPdf').onclick = () => rptWeekPdf());
  $('#rnAdd') &&
    ($('#rnAdd').onclick = () => {
      const t = $('#rnT').value.trim();
      if (!t) return toast('Write what changed');
      const d = new Date($('#rnD').value + 'T12:00');
      R.notes.push({ id: 'n' + Date.now().toString(36), t: isNaN(d) ? Date.now() : d.getTime(), shift: $('#rnS').value, text: t });
      save();
      rptRender();
    });
  $$('#rptW [data-ndel]').forEach(b => (b.onclick = () => ((R.notes = R.notes.filter(n => n.id !== b.dataset.ndel)), save(), rptRender())));
}
