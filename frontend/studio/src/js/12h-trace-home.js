/*! SandMan Digital Loop Studio — 12h-trace-home.js
 *  v9.44 — Traceability, Approach B, phase 1: one search, then results.
 *
 *  DATA LAYER (TDATA). The screens only ask TDATA for production runs, readings over a period, incidents and castings.
 *  Today TDATA.source = 'simulation' (the replay history generator + a simulated production booking). In production the
 *  team replaces the four functions below with calls to the SandMan backend — the screens do not change:
 *    TDATA.runs(from, to, lineId?)      → [{line, component, start, end, moulds, first, last, conf}]   (production booking)
 *    TDATA.series(tagId, from, to, n)   → [{t, v}]                                                     (historian)
 *    TDATA.incidents(from, to)          → [{name, start, end, roles, where}]                            (alarm / event log)
 *    TDATA.castings(lineId, from, to)   → [{id, t, group, defect, cause, batch, heat}]                  (trace table / rejections)
 *
 *  SCREEN (Search… in the workspace bar). Opens on the last completed shift with all components; date + period
 *  (required), line / component (optional; components = only those produced in the period). v9.46: defects are not
 *  linked (no defect filter, counts or types). Results: summary, a timeline per line with the matching production
 *  windows highlighted and incidents shaded, the runs (moulds, poured / unpoured from the booking, sand health,
 *  incidents, Replay), how the sand and pouring readings behaved. Every link is marked WINDOW (line + time); EXACT needs a mould
 *  counter. Replay stays one click away. */

const TDATA = {
  source: 'simulation',
  label: 'Simulated data — prototype',
  /* production runs: in the prototype, the product schedule of each moulding line, split where the line stopped */
  runs(from, to, lineId) {
    const out = [];
    const lines = moldingMachines().filter(m => !lineId || m.id === lineId);
    for (let t = shiftOf(from).t0; t < to; t += SHIFT_MS) {
      const sh = shiftOf(t + 1000);
      GROUPS.forEach(([f, name], gi) => {
        const a = sh.t0 + f * SHIFT_MS,
          b = sh.t0 + (gi + 1 < GROUPS.length ? GROUPS[gi + 1][0] : 1) * SHIFT_MS,
          s = Math.max(a, from),
          e = Math.min(b, to, Date.now());
        if (e <= s) return;
        lines.forEach(m => {
          const md = moldsIn_(m, s, e - 1); // e - 1: a window ending at 22:00 still belongs to its own shift
          if (!md.length) return;
          out.push({ line: m, component: name, start: s, end: e, moulds: md.length, first: md[0].id, last: md[md.length - 1].id, conf: 'window', src: 'Simulated booking', casts: md });
        });
      });
    }
    return out.sort((x, y) => x.start - y.start || x.line.name.localeCompare(y.line.name));
  },
  series(tagId, from, to, n) {
    const P = [],
      k = Math.max(2, n || 60);
    for (let i = 0; i < k; i++) {
      const t = from + ((to - from) * i) / (k - 1),
        v = histVal(tagId, t);
      if (v != null) P.push({ t, v });
    }
    return P;
  },
  incidents(from, to) {
    const out = [];
    for (let t = shiftOf(from).t0; t < to; t += SHIFT_MS) {
      const sh = shiftOf(t + 1000);
      INCIDENTS.forEach(i => {
        const s = sh.t0 + i.from * SHIFT_MS,
          e = sh.t0 + i.to * SHIFT_MS;
        if (e < from || s > to || s > Date.now()) return;
        const roles = i.fx ? Object.keys(i.fx) : [];
        const where = i.stopIdx != null ? [moldingMachines()[i.stopIdx]?.name].filter(Boolean) : trWhere(roles);
        out.push({ key: i.id + ':' + sh.code, name: i.n, start: s, end: Math.min(e, Date.now()), roles, where, stopIdx: i.stopIdx });
      });
    }
    return out.sort((a, b) => a.start - b.start);
  },
  castings(lineId, from, to) {
    const m = B(lineId);
    return m ? moldsIn_(m, from, Math.min(to, Date.now()) - 1) : [];
  },
};
function trWhere(roles) {
  const W = new Set();
  Object.keys(REG).forEach(id => {
    if (!roles.includes(roleOf(id))) return;
    const b = DOC.blocks.find(x => x.tags.some(t => t.id === id));
    if (b) W.add(b.name);
  });
  return [...W].slice(0, 4);
}

/* ---------- state ---------- */
const TRH = { q: null, res: null, sel: null };
const TR_DEFECTS = ['Gas porosity', 'Sand inclusion', 'Cold shut / misrun', 'Mold wall movement', 'Burn-on / penetration'];
const TR_COL = { 'Brake Disc': '#3b82f6', Hub: '#8b5cf6', Housing: '#0d9488' };
const trCol = c => TR_COL[c] || (typeof bkCompCol === 'function' ? bkCompCol(c, 1) : '#64748b');
/* component dropdown: only the components produced in the chosen date / period / line (from the production booking) */
function trCompOptions(q) {
  let L = [];
  try {
    let [from, to] = trRange(q);
    to = Math.min(to, Date.now());
    if (to > from) {
      const M = {};
      TDATA.runs(from, to, q.line || null).forEach(r => (M[r.component] = (M[r.component] || 0) + 1));
      L = Object.entries(M).sort((a, b) => (/^\d+$/.test(a[0]) && /^\d+$/.test(b[0]) ? +a[0] - +b[0] : a[0].localeCompare(b[0])));
    }
  } catch (e) {}
  if (q.comp && !L.some(([c]) => c === q.comp)) q.comp = '';
  const o = (v, l) => `<option value="${esc(v)}" ${v === q.comp ? 'selected' : ''}>${esc(l)}</option>`;
  return o('', L.length ? `Any component (${L.length})` : 'No production in this period') + L.map(([c, n]) => o(c, `${typeof compLabel === 'function' ? compLabel(c) : c} · ${n} run${n > 1 ? 's' : ''}`)).join('');
}
function trCompRefresh() {
  const q = Object.assign({}, TRH.q, trReadQ());
  $('#trComp').innerHTML = trCompOptions(q);
}
const trDay = t => new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
const trHM = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
const trDur = ms => (ms >= 3600e3 ? `${Math.floor(ms / 3600e3)} h ${Math.round((ms % 3600e3) / 60e3)} min` : `${Math.round(ms / 60e3)} min`);
function trDateStr(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function trDefaultQ() {
  // v9.46: open on the last completed shift, all components
  const sh = lastDoneShift();
  return { date: trDateStr(sh.pday ?? sh.t0), period: sh.code.slice(-1), from: '08:00', to: '16:00', line: '', comp: '', defect: '' };
}
/* period → [from, to] (a production day runs 06:00 → 06:00) */
function trRange(q) {
  const [y, mo, d] = q.date.split('-').map(Number),
    base = new Date(y, mo - 1, d, SHIFT_H0, 0, 0, 0).getTime(); // production day starts with shift A
  if (q.period === 'A') return [base, base + SHIFT_MS];
  if (q.period === 'B') return [base + SHIFT_MS, base + 2 * SHIFT_MS];
  if (q.period === 'C') return [base + 2 * SHIFT_MS, base + 3 * SHIFT_MS];
  if (q.period === 'custom') {
    const hm = s => s.split(':').map(Number);
    const [h1, m1] = hm(q.from),
      [h2, m2] = hm(q.to);
    let a = new Date(y, mo - 1, d, h1, m1).getTime(),
      b = new Date(y, mo - 1, d, h2, m2).getTime();
    if (h1 < SHIFT_H0) a += 864e5; // before shift A = next calendar morning of the production day
    if (b <= a) b += 864e5;
    return [a, b];
  }
  return [base, base + 3 * SHIFT_MS];
}

/* ---------- the search ---------- */
function trSearch(q) {
  let [from, to] = trRange(q);
  to = Math.min(to, Date.now());
  if (to <= from) return { q, from, to, empty: 'That period has not started yet.' };
  let runs = TDATA.runs(from, to, q.line || null);
  const allRuns = runs;
  if (q.comp) runs = runs.filter(r => r.component === q.comp);
  const inc = TDATA.incidents(from, to);
  runs.forEach(r => {
    const C = r.casts || (r.casts = TDATA.castings(r.line.id, r.start, r.end));
    r.defects = 0; // v9.46: defects not linked
    r.inc = inc.filter(i => i.start < r.end && i.end > r.start && (i.stopIdx == null || moldingMachines()[i.stopIdx] === r.line));
    // sand health over the run: a few samples
    if (typeof shiCompute === 'function') {
      const U = shiUnits().find(u => u.id === r.line.id);
      if (U) {
        const S = [0.15, 0.5, 0.85].map(f => shiCompute(U, r.start + (r.end - r.start) * f).score).filter(x => x != null);
        r.shi = S.length ? Math.round(S.reduce((a, b) => a + b, 0) / S.length) : null;
        r.shiMin = S.length ? Math.min(...S) : null;
      }
    }
  });
  const moulds = runs.reduce((a, r) => a + r.moulds, 0),
    defects = runs.reduce((a, r) => a + r.defects, 0);
  const res = { q, from, to, runs, allRuns, inc, moulds, defects, rate: moulds ? (100 * defects) / moulds : 0 };
  res.cond = trConditions(res);
  res.byType = trByType(res);
  return res;
}
/* how the key readings behaved during the matching windows */
function trConditions(res) {
  const W = res.runs.length ? res.runs.map(r => [r.start, r.end, r.line]) : [[res.from, res.to, null]];
  const want = ['moist', 'compact', 'gcs', 'aclay', 'pourT', 'cooltemp', 'bent', 'perm'];
  const seen = new Set(),
    rows = [];
  Object.keys(REG).forEach(id => {
    const t = REG[id],
      r = roleOf(id);
    if (!want.includes(r) || t.text) return;
    const owner = DOC.blocks.find(b => b.tags.some(x => x.id === id));
    if (!owner) return;
    // line readings only for the lines in the windows
    // which moulding line this reading belongs to: the line itself, or its pouring unit / shakeout
    const lineOwn = moldingMachines().find(m => m === owner || chainFor(m).ladle === owner || chainFor(m).so === owner) || null;
    const wins = W.filter(([, , m]) => !m || !lineOwn || m === lineOwn);
    if (!wins.length) return;
    const key = r + ':' + (lineOwn ? owner.id : 'shared');
    if (seen.has(key)) return;
    seen.add(key);
    let L = spec(t);
    if (L.min == null && L.max == null && typeof CP_ROLE_DEF !== 'undefined' && CP_ROLE_DEF[r]) L = Object.assign({}, L, { min: CP_ROLE_DEF[r][0], max: CP_ROLE_DEF[r][1] });
    let n = 0,
      out = 0,
      mn = Infinity,
      mx = -Infinity,
      sum = 0;
    const lag = ['moist', 'compact', 'bent'].includes(r) && !lineOwn ? DELAY.sand : r === 'pourT' ? -DELAY.pour : 0;
    wins.forEach(([a, b]) => {
      TDATA.series(id, a - lag, b - lag, Math.min(120, Math.max(12, Math.round((b - a) / 120e3)))).forEach(p => {
        n++;
        sum += p.v;
        mn = Math.min(mn, p.v);
        mx = Math.max(mx, p.v);
        if ((L.min != null && p.v < L.min) || (L.max != null && p.v > L.max)) out++;
      });
    });
    if (!n) return;
    const dur = wins.reduce((a, [x, y]) => a + (y - x), 0);
    rows.push({ id, name: t.desc || id, where: owner.name, role: r, unit: t.unit || '', d: t.d, L, min: mn, max: mx, avg: sum / n, outPct: (100 * out) / n, outMin: Math.round(((out / n) * dur) / 60e3), def: !!(L.defLim || (spec(t).min == null && spec(t).max == null)) });
  });
  return rows.sort((a, b) => b.outPct - a.outPct || a.name.localeCompare(b.name));
}
function trByType(res) {
  const M = {};
  res.runs.forEach(r => r.casts.forEach(c => c.defect && (M[c.cause] = (M[c.cause] || 0) + 1)));
  return Object.entries(M).sort((a, b) => b[1] - a[1]);
}

/* ---------- screen ---------- */
function trOpen(q) {
  TRH.q = Object.assign(trDefaultQ(), TRH.q || {}, q || {});
  openModal('<div class="tr" id="trRoot"></div>', 'xxl');
  trRender();
  if (!TRH.res) trGo(); // show all components of the shift straight away
}
function trRender() {
  const q = TRH.q,
    lines = moldingMachines(),
    comps = GROUPS.map(g => g[1]);
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
  const R = TRH.res;
  $('#trRoot').innerHTML = `
<div class="tr-h"><div><h3>Traceability</h3><div class="note">Find when and how something was made. ${esc(TDATA.label)}.</div></div>
 <div class="tr-hb"><button class="ib" id="trReplay" title="Open the shift replay">Replay a shift</button><button class="ib" id="trX">Close</button></div></div>
<form class="tr-q" id="trForm">
 <label>Date<input type="date" id="trDate" value="${esc(q.date)}" max="${trDateStr(Date.now())}" required></label>
 <label>Period<select id="trPer">${opt('day', `Whole day (${shiftHH(SHIFT_H0)}–${shiftHH(SHIFT_H0)})`, q.period)}${[0, 1, 2].map(i => opt(SHIFTS[i][0], 'Shift ' + shiftLabelShort(i), q.period)).join('')}${opt('custom', 'Custom time…', q.period)}</select></label>
 <label class="tr-cus" ${q.period === 'custom' ? '' : 'hidden'}>From<input type="time" id="trFrom" value="${esc(q.from)}"></label>
 <label class="tr-cus" ${q.period === 'custom' ? '' : 'hidden'}>To<input type="time" id="trTo" value="${esc(q.to)}"></label>
 <label>Line <small>optional</small><select id="trLine">${opt('', 'All lines', q.line)}${lines.map(m => opt(m.id, m.name, q.line)).join('')}</select></label>
 <label>Component <small>optional</small><select id="trComp">${trCompOptions(q)}</select></label>
 <button class="ib pri tr-go" id="trGo" type="submit">Search</button>
</form>
<div class="tr-quick"><span class="note">Quick:</span><button class="sb" data-trq="y">Yesterday</button><button class="sb" data-trq="last">Last shift</button><button class="sb" data-trq="today">Today so far</button></div>
<div id="trOut">${R ? trResultsHtml(R) : trHomeHtml()}</div>`;
  $('#trForm').addEventListener('submit', e => e.preventDefault()); // v9.55 — no inline handler (CSP)
  trBind();
}
function trHomeHtml() {
  const to = Date.now(),
    from = to - 864e5,
    inc = TDATA.incidents(from, to).reverse().slice(0, 6);
  return `<div class="tr-home">
 <section class="tr-card"><h4>How to use it</h4><ol class="tr-how"><li><b>Pick a day and period</b> — that is all you need to see what was made and how.</li><li><b>Add a component</b> to see only its production windows (from the production booking).</li></ol><p class="note">Every result shows how sure the link is: <span class="tr-conf w">WINDOW</span> = line + time (booking data); <span class="tr-conf x">EXACT</span> = mould number (needs the DISA mould counter).</p></section>
 <section class="tr-card"><h4>Incidents in the last 24 hours</h4>${
   inc.length
     ? inc.map(i => `<button class="tr-inc" data-tri="${i.start}|${i.end}"><b>${esc(i.name)}</b><span class="mono">${trDay(i.start)} ${trHM(i.start)}–${trHM(i.end)}</span><small>${esc(i.where.join(' · ') || '—')}</small></button>`).join('')
     : '<p class="note">None.</p>'
 }</section></div>`;
}
function trTimeline(R) {
  const lines = moldingMachines().filter(m => !R.q.line || m.id === R.q.line),
    W = 1000,
    LH = 26,
    top = 22,
    H = top + lines.length * (LH + 8) + 8,
    X = t => 90 + ((t - R.from) / (R.to - R.from)) * (W - 100);
  const ticks = [];
  const step = R.to - R.from > 12 * 3600e3 ? 3 * 3600e3 : R.to - R.from > 4 * 3600e3 ? 3600e3 : 1800e3;
  const tz = -new Date(R.from).getTimezoneOffset() * 60e3; // v9.49: ticks on local whole hours (IST is UTC+5:30)
  for (let t = Math.ceil((R.from + tz) / step) * step - tz; t <= R.to; t += step) ticks.push(t);
  const runsAll = R.allRuns;
  return `<svg class="tr-tl" viewBox="0 0 ${W} ${H}" role="img" aria-label="Production windows per line">
${ticks.map(t => `<line x1="${X(t)}" y1="${top - 4}" x2="${X(t)}" y2="${H - 4}" stroke="var(--line)"/><text x="${X(t)}" y="12" text-anchor="middle" class="tr-tk">${trHM(t)}</text>`).join('')}
${R.inc.map(i => `<rect x="${X(Math.max(i.start, R.from))}" y="${top - 4}" width="${Math.max(2, X(Math.min(i.end, R.to)) - X(Math.max(i.start, R.from)))}" height="${H - top}" fill="#f59e0b" opacity=".14"><title>${esc(i.name)} ${trHM(i.start)}–${trHM(i.end)}</title></rect>`).join('')}
${lines
  .map((m, li) => {
    const y = top + li * (LH + 8);
    return `<text x="0" y="${y + 17}" class="tr-ln">${esc(m.name)}</text><rect x="90" y="${y}" width="${W - 100}" height="${LH}" rx="4" fill="var(--panel2)"/>${runsAll
      .filter(r => r.line === m)
      .map(r => {
        const hit = !R.q.comp || r.component === R.q.comp,
          x = X(r.start),
          w = Math.max(2, X(r.end) - x);
        return `<g class="tr-run ${hit ? 'hit' : ''}" data-trr="${m.id}|${r.start}"><rect x="${x}" y="${y}" width="${w}" height="${LH}" rx="4" fill="${trCol(r.component)}" opacity="${hit ? 1 : 0.18}"/>${w > 60 ? `<text x="${x + 6}" y="${y + 17}" class="tr-rt" style="fill:${hit ? '#fff' : 'var(--muted)'}">${esc(r.component)}</text>` : ''}<title>${esc(m.name)} · ${esc(r.component)} · ${trHM(r.start)}–${trHM(r.end)} · ${r.moulds} moulds</title></g>`;
      })
      .join('')}`;
  })
  .join('')}
</svg>`;
}
function trResultsHtml(R) {
  if (R.empty) return `<div class="tr-empty">${esc(R.empty)}</div>`;
  const q = R.q,
    per = q.period === 'day' ? 'whole day' : q.period === 'custom' ? `${q.from}–${q.to}` : `Shift ${q.period}`;
  const head = q.comp
    ? R.runs.length
      ? `<b>${esc(typeof compLabel === 'function' ? compLabel(q.comp) : q.comp)}</b> was made in <b>${R.runs.length} production window${R.runs.length > 1 ? 's' : ''}</b> on ${esc([...new Set(R.runs.map(r => r.line.name))].join(', '))} — ${R.moulds.toLocaleString()} moulds`
      : `<b>${esc(typeof compLabel === 'function' ? compLabel(q.comp) : q.comp)}</b> was not made in this period${q.line ? ' on ' + esc(B(q.line)?.name || '') : ''}.`
    : `${R.moulds.toLocaleString()} moulds in ${R.runs.length} production windows`;
  const kpi = (l, v, s, c) => `<div class="tr-k"><span>${l}</span><b style="${c ? 'color:' + c : ''}">${v}</b><small>${s}</small></div>`;
  const runRows = R.runs
    .map(r => {
      const sb = r.shi == null ? '—' : `<span class="shi-pill b-${SHI_BAND(r.shi)[1]}">${r.shi}</span>${r.shiMin != null && r.shiMin < r.shi - 5 ? ` <small class="note">low ${r.shiMin}</small>` : ''}`;
      return `<tr class="${TRH.sel === r.line.id + '|' + r.start ? 'on' : ''}"><td><b>${esc(r.line.name)}</b></td><td><span class="tr-dot" style="background:${trCol(r.component)}"></span>${esc(r.component)}</td><td class="mono">${trDay(r.start)} ${trHM(r.start)}–${trHM(r.end)}<small class="note"> · ${trDur(r.end - r.start)}</small></td><td class="mono">${r.moulds.toLocaleString()}</td><td class="mono">${r.booking ? `${r.booking.poured} / ${r.booking.unp}` : '<span class="note">—</span>'}</td><td>${sb}</td><td>${r.inc.length ? r.inc.map(i => `<span class="tr-ic" title="${trHM(i.start)}–${trHM(i.end)}">${esc(i.name)}</span>`).join(' ') : '<span class="note">none</span>'}</td><td><span class="tr-conf w" title="Linked by line and time (production booking). Exact mould numbers need the DISA mould counter.">WINDOW</span></td><td style="text-align:right;white-space:nowrap"><button class="sb" data-trp="${r.line.id}|${r.start}">Replay</button></td></tr>`;
    })
    .join('');
  const cond = R.cond
    .slice(0, 10)
    .map(c => {
      const lo = c.L.min,
        hi = c.L.max,
        x0 = Math.min(c.min, lo ?? c.min),
        x1 = Math.max(c.max, hi ?? c.max),
        sp = x1 - x0 || 1,
        P = v => (((v - x0) / sp) * 100).toFixed(1);
      const bad = c.outPct > 0;
      return `<tr><td><b>${esc(c.name)}</b><small class="note"> · ${esc(c.where)}</small></td><td class="mono">${fmtN(c.min, c.d)} – ${fmtN(c.max, c.d)} ${esc(c.unit)}</td><td><div class="tr-rb"><span class="tr-rl" style="left:${lo != null ? P(lo) : 0}%;width:${(lo != null && hi != null ? P(hi) - P(lo) : 100).toString()}%"></span><span class="tr-rv" style="left:${P(c.min)}%;width:${Math.max(1, P(c.max) - P(c.min))}%;background:${bad ? '#d93636' : '#1f9d55'}"></span><span class="tr-ra" style="left:${P(c.avg)}%"></span></div></td><td class="mono">${lo != null || hi != null ? cpSpecTxt({ num: true, min: lo, max: hi, d: c.d }) : '—'}${c.def ? '<small class="note tr-sl">starting limit</small>' : ''}</td><td class="mono" style="color:${bad ? '#b91c1c' : lo == null && hi == null ? 'var(--muted)' : '#15803d'};font-weight:600">${bad ? `${c.outMin} min out` : lo == null && hi == null ? 'no limit' : 'in limit'}</td></tr>`;
    })
    .join('');
  const bt = R.byType.length
    ? R.byType.map(([n, v]) => `<div class="tr-bt"><span>${esc(n)}</span><i style="width:${Math.round((100 * v) / R.byType[0][1])}%"></i><b>${v}</b></div>`).join('')
    : '<p class="note">No defects recorded for these windows.</p>';
  return `<div class="tr-res">
 <div class="tr-sum"><div class="tr-st">${head}</div><div class="note">${trDay(R.from)} · ${per}${q.line ? ' · ' + esc(B(q.line)?.name || '') : ''}</div></div>
 <div class="tr-ks">${kpi('Moulds', R.moulds.toLocaleString(), q.comp ? 'of ' + esc(typeof compLabel === 'function' ? compLabel(q.comp) : q.comp) : 'all components')}${kpi('Components', [...new Set(R.runs.map(r => r.component))].length, R.runs.some(r => r.booking) ? 'from production booking' : 'simulated schedule')}${kpi('Incidents', R.inc.length, 'in the period', R.inc.length ? '#a16207' : '')}${kpi('Readings out of limit', R.cond.filter(c => c.outPct > 0).length, `of ${R.cond.length} key readings`, R.cond.some(c => c.outPct > 0) ? '#b91c1c' : '')}</div>
 <section class="tr-card"><h4>When it was made <small class="note">· coloured = matching windows · shaded = incidents · click a window to replay it</small></h4>${trTimeline(R)}</section>
 ${R.runs.length ? `<section class="tr-card"><h4>Production windows</h4><div class="tbl-wrap"><table class="tr-t"><thead><tr><th>Line</th><th>Component</th><th>When</th><th>Moulds</th><th>Poured / unpoured</th><th>Sand health</th><th>Incidents</th><th>Link</th><th></th></tr></thead><tbody>${runRows}</tbody></table></div></section>` : ''}
 <div class="tr-g2">
  <section class="tr-card"><h4>How the sand and pouring behaved <small class="note">· during these windows, worst first</small></h4><div class="tbl-wrap"><table class="tr-t tr-c"><thead><tr><th>Reading</th><th>Range seen</th><th>vs limit</th><th>Limit</th><th>Result</th></tr></thead><tbody>${cond}</tbody></table></div><p class="note">Mixer readings are taken about ${Math.round(DELAY.sand / 60e3)} min earlier (sand travel time); pouring ${Math.round(DELAY.pour / 60e3)} min later.</p></section>
  <section class="tr-card">${R.inc.length ? `<h4>Incidents</h4>${R.inc.map(i => `<div class="tr-il"><b>${esc(i.name)}</b><span class="mono">${trHM(i.start)}–${trHM(i.end)}</span><small class="note">${esc(i.where.join(' · '))}</small></div>`).join('')}` : '<h4>Incidents</h4><p class="note">None in this period.</p>'}</section>
 </div></div>`;
}
function trReadQ() {
  return {
    date: $('#trDate').value || trDefaultQ().date,
    period: $('#trPer').value,
    from: $('#trFrom').value || '06:00',
    to: $('#trTo').value || '14:00',
    line: $('#trLine').value,
    comp: $('#trComp').value,
    defect: '',
  };
}
function trGo() {
  TRH.q = trReadQ();
  $('#trOut').innerHTML = '<div class="tr-empty">Searching…</div>';
  setTimeout(() => {
    TRH.res = trSearch(TRH.q);
    TRH.sel = null;
    trRender();
  }, 20);
}
function trReplayAt(lineId, t) {
  const sh = shiftOf(t + 1000);
  closeModal(true);
  if (RP) exitReplay();
  enterReplay(sh, Math.max(sh.t0, t));
  const m = B(lineId);
  if (m) {
    SEL = { t: 'b', id: m.id };
    renderAll();
  }
}
function trBind() {
  $('#trX').onclick = () => closeModal(true);
  $('#trReplay').onclick = () => {
    closeModal(true);
    enterReplay();
  };
  $('#trPer').onchange = () => {
    $$('#trRoot .tr-cus').forEach(l => (l.hidden = $('#trPer').value !== 'custom'));
    trCompRefresh();
  };
  ['#trDate', '#trLine', '#trFrom', '#trTo'].forEach(id => ($(id).onchange = trCompRefresh));
  $('#trGo').onclick = trGo;
  $$('#trRoot [data-trq]').forEach(
    b =>
      (b.onclick = () => {
        const k = b.dataset.trq,
          now = Date.now();
        if (k === 'y') Object.assign(TRH.q, trReadQ(), { date: trDateStr(now - 864e5), period: 'day' });
        else if (k === 'today') Object.assign(TRH.q, trReadQ(), { date: trDateStr(now - 6 * 3600e3), period: 'day' });
        else {
          const sh = lastDoneShift();
          Object.assign(TRH.q, trReadQ(), { date: trDateStr(sh.pday ?? sh.t0), period: sh.code.slice(-1) });
        }
        trRender();
        trGo();
      }),
  );
  $$('#trRoot [data-tri]').forEach(
    b =>
      (b.onclick = () => {
        const [s, e] = b.dataset.tri.split('|').map(Number),
          pad = 30 * 60e3,
          a = new Date(s - pad);
        Object.assign(TRH.q, { date: trDateStr(a.getHours() < 6 ? a.getTime() - 864e5 : a.getTime()), period: 'custom', from: trHM(s - pad), to: trHM(e + pad), comp: '', defect: '' });
        trRender();
        trGo();
      }),
  );
  $$('#trRoot [data-trp]').forEach(b => (b.onclick = () => trReplayAt(...b.dataset.trp.split('|').map((x, i) => (i ? +x : x)))));
  $$('#trRoot .tr-run.hit').forEach(g => (g.onclick = () => trReplayAt(...g.dataset.trr.split('|').map((x, i) => (i ? +x : x)))));
}
/* the ribbon Traceability button opens the home screen; while replaying it still means "back to live" */
$('#bReplay').onclick = () => (RP ? exitReplay() : trOpen());

/* ---------- equipment panel (Design mode): traceability stage ---------- */
function tsIxInsert(T, b) {
  if (MODE !== 'design' || !EQ[b.type] || EQ[b.type].widget) return;
  const auto = traceStageAuto(b),
    cur = (b.props && b.props.tstage) || '',
    opt = (v, l) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`;
  const h = `<section class="ix-sec ts-ix"><h4>Traceability stage</h4>
 <label class="ts-l"><span class="note">Where this equipment sits in the casting's journey</span><select id="tsSel">${opt('', `Automatic${auto ? ' — ' + TSTAGE_NAMES[auto] : ' — not part of traceability'}`)}${Object.entries(TSTAGE_NAMES)
   .map(([k, n]) => opt(k, n))
   .join('')}${opt('none', 'Not part of traceability')}</select></label></section>`;
  const anchor = T.querySelector('.ix-more');
  if (anchor) anchor.insertAdjacentHTML('beforebegin', h);
  else (T.querySelector('.ix') || T).insertAdjacentHTML('beforeend', h);
  const s = T.querySelector('#tsSel');
  if (s)
    s.onchange = () => {
      if (s.value) b.props.tstage = s.value;
      else delete b.props.tstage;
      chainFor.c = {};
      TRC.clear();
      if (typeof shiUnits === 'function') shiUnits.c = null;
      save();
      logEv(`${b.name}: traceability stage ${s.value ? TSTAGE_NAMES[s.value] || 'none' : 'automatic'}`);
      toast('Traceability stage saved');
    };
}
