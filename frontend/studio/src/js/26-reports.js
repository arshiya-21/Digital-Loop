/*! SandMan Digital Loop Studio — 26-reports.js
 *  v9.65 — Digital Reports, inside Digital Loop
 *  · A "Reports" button in the bottom bar (publish view) and in the editor opens the Reports window.
 *  · Pages: Dashboard · Area report · Equipment · Alarms · My reports · Scheduled · Report history.
 *  · Everything is worked out from the loop itself: the areas (area frames), the machines and signal lamps inside
 *    each area, the readings on each machine, the lamp history and the alarm log. Nothing is typed in by hand.
 *  · Equipment state comes from the signal lamps:
 *      a lamp whose "true" colour is green is a RUNNING signal (on = running, off = stopped);
 *      a lamp whose "true" colour is red/amber is a FAULT / WARNING signal (on = in fault).
 *      no value = No data — never counted as stopped.
 *    Availability = running time ÷ (period − no data).
 *  · Report set-ups (name, type, areas, frequency, shifts, format, recipients) are saved in the layout (DOC.reports),
 *    so they travel with the layout JSON. "Generate now" makes the report: PDF (print) or Excel (CSV).
 *    Scheduled e-mail is sent by the report service on the server; this window shows what it will send and when.
 *  · Period: in this window the figures cover the history the app holds (since the screen opened, or the replay
 *    period). The report service runs the same calculation over the chosen period from the database.
 */

const RPT_TABS = [
  ['shift', 'Shift report'],
  ['week', 'Weekly report'],
  ['equip', 'Equipment'],
  ['alarm', 'Alarms'],
  ['contents', 'Report contents'],
  ['mine', 'My reports'],
  ['sched', 'Scheduled'],
  ['hist', 'Report history'],
];
let RPT_TAB = 'shift',
  RPT_AREA = 0,
  RPT_EQ = null,
  RPT_FORM = null;
const RPT_FREQ = ['Every 1 hour', 'Every 2 hours', 'Every 4 hours', 'Custom hours', 'Each shift', 'Daily', 'Weekly', 'Monthly', 'Date range'];
const RPT_TYPES = [
  ['shift', 'Shift report', 'Built from the connected tags: output, stops by cause, quality, readings, actions'],
  ['week', 'Weekly process report', 'SandMan weekly format: sand deviation, consumption, production, running, changes'],
  ['perf', 'Shift performance report', 'Moulding time and moulds lost, why, sand quality, actions'],
  ['sand', 'Sand quality report', 'Every sand property against its limit, hot sand effect, additions'],
  ['area', 'Area report', 'One area: machines, readings, stops and alarms'],
  ['plant', 'Overall plant report', 'All areas compared on one page'],
  ['equip', 'Equipment report', 'Running / stopped / fault time per machine'],
  ['alarm', 'Alarm & alert report', 'Counts, duration, acknowledgement'],
];
const RPT_MAIL = /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i;
const RPT_GREEN = /^#(22c55e|16a34a|15803d|4ade80|10b981|059669|1f9d55|00ff00|0f0|22aa55|2e7d32|43a047)/i;

function rptDoc() {
  if (!DOC.reports) DOC.reports = {};
  const R = DOC.reports;
  if (!R.configs) R.configs = [];
  if (!R.shifts)
    R.shifts = [
      { name: 'Shift A', from: '06:00', to: '14:00' },
      { name: 'Shift B', from: '14:00', to: '22:00' },
      { name: 'Shift C', from: '22:00', to: '06:00' },
    ];
  if (!R.hist) R.hist = [];
  return R;
}

/* ---------- the loop, read for reporting ---------- */
function rptAreas() {
  return DOC.blocks
    .filter(b => b.type === 'areaBox')
    .sort((a, b) => afName(a).localeCompare(afName(b), undefined, { numeric: true }));
}
function rptIn(z, b) {
  const R = afRect(z),
    d = dims(b),
    cx = b.x + d.W / 2,
    cy = b.y + d.H / 2;
  return cx >= R.x && cx <= R.x + R.w && cy >= R.y && cy <= R.y + R.h;
}
function rptAreaOf(b) {
  return rptAreas().find(z => rptIn(z, b)) || null;
}
const rptAreaName = z => {
  const n = afName(z);
  const m = n.match(/^\s*([A-Z0-9]{1,3})\s*[·.\-:]\s*(.+)$/i);
  return m ? m[1].toUpperCase() + ' · ' + m[2].toLowerCase().replace(/(^|\s|&)\S/g, s => s.toUpperCase()) : n;
};
/* the text label next to a lamp: same row, just to its right; else the closest label */
function rptLampLabel(l) {
  const labs = DOC.blocks.filter(b => b.type === 'label' && b.props.text);
  const d = dims(l);
  let best = null,
    bd = 1e9;
  for (const t of labs) {
    const dx = t.x - (l.x + d.W),
      dy = Math.abs(t.y + 8 - (l.y + d.H / 2));
    if (dx >= -10 && dx <= 30 && dy <= 12) {
      const s = dx + dy;
      if (s < bd) (bd = s), (best = t);
    }
  }
  if (!best) {
    const tg = rptLampTag(l),
      ds = tg && REG[tg] && (REG[tg].desc || '').trim();
    if (ds) return ds;
  }
  if (!best)
    for (const t of labs) {
      const s = Math.hypot(t.x - l.x, t.y - l.y);
      if (s < 60 && s < bd) (bd = s), (best = t);
    }
  return best ? String(best.props.text) : l.name;
}
function rptLampTag(l) {
  const t = (l.tags || [])[0];
  return t && REG[t.id] ? t.id : null;
}
/* kind: 'run' = on means running; 'fault' = on means fault / warning */
function rptLampKind(l) {
  const cfg = lampCfg(l),
    on = cfg.rules.find(r => r.t === 'bool' && r.v === 'true');
  const lbl = rptLampLabel(l).toLowerCase();
  if (/fault|warning|alarm|low|full|empty|open|waiting|trip|added|adding|valve|request|mode|door|down/.test(lbl)) return 'fault';
  if (on && RPT_GREEN.test(on.c)) return 'run';
  return /running|belt|disa|motor|elevator|feeder|screw|sieve|shakeout|blower|rotor/.test(lbl) ? 'run' : 'fault';
}
function rptHist(id) {
  const V = VAL[id];
  return V && V.h ? V.h : [];
}
/* time in each state from a lamp's history: on / off / no data, number of stops, and the bar segments */
function rptLampStats(l) {
  const id = rptLampTag(l),
    H = id ? rptHist(id) : [];
  if (!H.length) return { on: 0, off: 0, nod: 1, stops: 0, stopList: [], segs: [{ s: 'nod', f: 1 }], now: null, span: 0 };
  let on = 0,
    off = 0,
    nod = 0,
    stops = 0,
    prev = null;
  const segs = [];
  for (let i = 0; i < H.length; i++) {
    const dt = i + 1 < H.length ? H[i + 1].t - H[i].t : 1000;
    const v = H[i].v,
      b = v == null || v === '' ? null : lampBool(v);
    const s = b == null ? 'nod' : b ? 'on' : 'off';
    if (s === 'on') on += dt;
    else if (s === 'off') off += dt;
    else nod += dt;
    if (prev === 'on' && s === 'off') stops++;
    if (segs.length && segs[segs.length - 1].s === s) segs[segs.length - 1].f += dt;
    else segs.push({ s, f: dt, t0: H[i].t });
    prev = s;
  }
  const tot = on + off + nod || 1;
  /* every stop: when it started and how long it lasted (a stop still running at the end counts up to now) */
  const stopList = [];
  segs.forEach((x, i) => {
    if (x.s === 'off' && i > 0 && segs[i - 1].s === 'on') stopList.push({ t0: x.t0, min: x.f / 60000, open: i === segs.length - 1 });
  });
  segs.forEach(x => (x.f /= tot));
  const cur = H[H.length - 1].v;
  return { on: on / tot, off: off / tot, nod: nod / tot, stops, stopList, segs, now: cur == null || cur === '' ? null : lampBool(cur), span: H[H.length - 1].t - H[0].t };
}
function rptMachines(z) {
  return DOC.blocks
    .filter(b => b.type === 'statusLamp' && rptLampTag(b) && (!z || rptIn(z, b)))
    .map(l => ({ l, name: rptLampLabel(l), kind: rptLampKind(l), st: rptLampStats(l) }))
    .map((m, i, all) => {
      /* the same text on several lamps (Vibrator, Hopper full … once per line): number them top to bottom */
      m.base = m.base || m.name;
      const same = all.filter(x => (x.base || x.name) === m.base);
      if (same.length > 1 && !/\d\s*$/.test(m.base)) m.name = m.base + ' ' + (same.sort((a, b) => a.l.y - b.l.y || a.l.x - b.l.x).indexOf(m) + 1);
      return m;
    });
}
function rptParams(z) {
  const out = [];
  DOC.blocks
    .filter(b => EQ[b.type] && !EQ[b.type].widget && b.type !== 'statusLamp' && (!z || rptIn(z, b)))
    .forEach(b =>
      (b.tags || []).forEach(tg => {
        const t = REG[tg.id];
        if (!t || tg.show === false || tagIsText(t)) return;
        const H = rptHist(tg.id).map(p => +p.v).filter(v => isFinite(v));
        if (!H.length) return;
        let mn = Infinity,
          mx = -Infinity,
          sm = 0,
          oo = 0;
        H.forEach(v => {
          mn = Math.min(mn, v);
          mx = Math.max(mx, v);
          sm += v;
          if ((t.hi != null && v >= t.hi) || (t.lo != null && v <= t.lo)) oo++;
        });
        out.push({
          id: tg.id,
          name: t.short || t.name || tg.id,
          unit: t.unit || '',
          min: mn,
          avg: sm / H.length,
          max: mx,
          lim: t.lo != null && t.hi != null ? `${rptN(t.lo)} – ${rptN(t.hi)}` : t.hi != null ? `< ${rptN(t.hi)}` : t.lo != null ? `> ${rptN(t.lo)}` : '—',
          out: t.lo == null && t.hi == null ? null : oo / H.length,
          area: z ? rptAreaName(z) : '',
          owner: b.name,
        });
      })
    );
  const cnt = {};
  out.forEach(p => (cnt[p.name] = (cnt[p.name] || 0) + 1));
  out.forEach(p => cnt[p.name] > 1 && (p.name = p.owner + ' · ' + p.name));
  return out;
}
const rptN = v => (v == null || !isFinite(v) ? '—' : Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-IN') : (+v).toFixed(Math.abs(v) >= 10 ? 1 : 2));
const rptPct = f => (f == null ? '—' : (f * 100).toFixed(1) + '%');
function rptAreaSummary(z) {
  const M = rptMachines(z),
    run = M.filter(m => m.kind === 'run'),
    flt = M.filter(m => m.kind === 'fault');
  const avail = run.length ? run.reduce((s, m) => s + (m.st.on / Math.max(0.0001, 1 - m.st.nod)), 0) / run.length : null;
  const P = rptParams(z),
    oolP = P.filter(p => p.out > 0).length,
    limP = P.filter(p => p.out != null).length;
  return {
    z,
    name: rptAreaName(z),
    machines: run.length,
    runningNow: run.filter(m => m.st.now === true).length,
    stoppedNow: run.filter(m => m.st.now === false).length,
    faultsNow: flt.filter(m => m.st.now === true).length,
    signals: flt.length,
    avail,
    stops: run.reduce((s, m) => s + m.st.stops, 0),
    oolP,
    limP,
    alarms: rptAlarms().filter(a => a.area === z).length,
  };
}
function rptAlarms() {
  const owner = id => {
    for (const b of DOC.blocks) if ((b.tags || []).some(t => t.id === id)) return b;
    return null;
  };
  const byName = n => DOC.blocks.find(b => b.name === n);
  return Object.values(ALERTS).map(a => {
    const b = (a.tagId && owner(a.tagId)) || (a.where && byName(a.where)) || null;
    return {
      t: a.t,
      where: a.where || (b && b.name) || '',
      msg: a.msg || '',
      sev: a.sev,
      active: a.active,
      acked: a.acked,
      dur: ((a.active ? Date.now() : +(a.cleared || Date.now())) - +a.t) / 60000,
      area: b ? rptAreaOf(b) : null,
    };
  });
}

/* =================== insights: turn the signals into findings, losses and actions =================== */
const RPT_SHORT = 2, // a stop of 2 min or less = a short stop (jam, sensor, interlock)
  RPT_LONG = 15; // a stop of 15 min or more = a breakdown-type stop
const RPT_WAIT_RX = /waiting|empty|request|low/i;
function rptSplit(H) {
  const m = Math.floor(H.length / 2);
  return [H.slice(0, m), H.slice(m)];
}
function rptAvgOf(H) {
  const v = H.map(p => +p.v).filter(isFinite);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
function rptInsights(sel) {
  const Z = sel || rptAreas();
  const M = Z.flatMap(z => rptMachines(z).map(m => Object.assign(m, { area: rptAreaName(z), z })));
  const run = M.filter(m => m.kind === 'run'),
    sig = M.filter(m => m.kind !== 'run');
  const span = Math.max(0, ...run.map(m => m.st.span), 0),
    hrs = span / 3600000;
  /* machine time */
  run.forEach(m => {
    const st = m.st;
    m.lost = (st.off * st.span) / 60000;
    m.runMin = (st.on * st.span) / 60000;
    m.avail = st.on / Math.max(0.0001, 1 - st.nod);
    m.short = st.stopList.filter(x => x.min <= RPT_SHORT).length;
    m.long = st.stopList.filter(x => x.min >= RPT_LONG).length;
    m.longest = st.stopList.reduce((a, x) => Math.max(a, x.min), 0);
    m.mtbf = st.stops ? m.runMin / st.stops : null;
    m.mttr = st.stops ? m.lost / st.stops : null;
    /* first half vs second half of the period */
    const H = rptHist(rptLampTag(m.l)),
      [a, b] = rptSplit(H),
      fr = X => {
        const k = X.filter(p => p.v != null && p.v !== '');
        return k.length ? k.filter(p => lampBool(p.v)).length / k.length : null;
      };
    m.h1 = fr(a);
    m.h2 = fr(b);
  });
  const lostTot = run.reduce((a, m) => a + m.lost, 0),
    avTot = run.length ? run.reduce((a, m) => a + m.avail, 0) / run.length : null,
    h1 = run.filter(m => m.h1 != null),
    trend = h1.length ? h1.reduce((a, m) => a + (m.h2 - m.h1), 0) / h1.length : null;
  const pareto = run.filter(m => m.lost > 0.05).sort((a, b) => b.lost - a.lost);
  let cum = 0;
  pareto.forEach(m => ((cum += m.lost), (m.cum = lostTot ? cum / lostTot : 0)));
  const stopsTot = run.reduce((a, m) => a + m.st.stops, 0),
    shortTot = run.reduce((a, m) => a + m.short, 0),
    longTot = run.reduce((a, m) => a + m.long, 0);
  /* moulding lines = running signals named DISA n */
  const disa = run.filter(m => /^disa\s*\d/i.test(m.name));
  const mouldAv = disa.length ? disa.reduce((a, m) => a + m.avail, 0) / disa.length : null,
    mouldLost = disa.reduce((a, m) => a + m.lost, 0);
  /* waiting / starving signals */
  const waits = sig
    .filter(m => RPT_WAIT_RX.test(m.name) && m.st.on > 0)
    .map(m => Object.assign(m, { onMin: (m.st.on * m.st.span) / 60000 }))
    .sort((a, b) => b.onMin - a.onMin);
  /* readings */
  const P = Z.flatMap(z => rptParams(z));
  P.forEach(p => {
    const H = rptHist(p.id),
      v = H.map(x => +x.v).filter(isFinite),
      sd = v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - p.avg) ** 2, 0) / (v.length - 1)) : 0;
    p.cv = p.avg ? Math.abs(sd / p.avg) : null;
    const [a, b] = rptSplit(H),
      A = rptAvgOf(a),
      B = rptAvgOf(b),
      t = REG[p.id],
      band = t && t.lo != null && t.hi != null ? t.hi - t.lo : sd * 4 || 1;
    p.drift = A != null && B != null ? (B - A) / band : 0;
    const counter = /today|cycle no|doses|count|batches/i.test(String(REG[p.id]?.short || p.name));
    p.flag = p.out > 0.02 ? 'out' : counter ? '' : Math.abs(p.drift) > 0.25 ? 'drift' : p.cv > 0.15 ? 'unstable' : '';
  });
  const watch = P.filter(p => p.flag).sort((a, b) => (b.out || 0) - (a.out || 0) || Math.abs(b.drift) - Math.abs(a.drift));
  /* alarms */
  const AL = rptAlarms().filter(a => !a.area || Z.includes(a.area)),
    rep = {};
  const allAreas = Z.length === rptAreas().length,
    names = new Set(Z.flatMap(z => DOC.blocks.filter(b => !['areaBox', 'label', 'junction', 'statusLamp'].includes(b.type) && String(b.name).length >= 3 && rptIn(z, b)).map(b => b.name)));
  EVENTS.filter(e => e.sev > 0 && (allAreas || [...names].some(n => n && String(e.msg).includes(n)))).forEach(e => {
    const k = String(e.msg).replace(/^(Escalated to )?\w+: /, '').replace(/[\d.,]+/g, '#');
    (rep[k] = rep[k] || { msg: String(e.msg).replace(/^(Escalated to )?\w+: /, ''), n: 0, sev: 0 }).n++;
    rep[k].sev = Math.max(rep[k].sev, e.sev);
  });
  const repeats = Object.values(rep)
    .filter(r => r.n >= 2)
    .sort((a, b) => b.n - a.n);
  const perHr = hrs > 0.05 ? EVENTS.filter(e => e.sev > 0).length / hrs : null;
  /* findings — plain sentences, biggest first */
  const F = [];
  if (pareto.length) {
    const top = pareto.slice(0, 3),
      share = top.reduce((a, m) => a + m.lost, 0) / (lostTot || 1);
    F.push({
      k: 'loss',
      t: top.length === 1 ? `${top[0].name} caused all the lost machine time: ${rptDur(top[0].lost)} in ${top[0].st.stops} stop${top[0].st.stops > 1 ? 's' : ''}.` : `${top.length === 2 ? 'Two' : 'Three'} machines caused ${rptPct(share)} of all lost machine time: ${top.map(m => `${m.name} ${rptDur(m.lost)}`).join(', ')}.`,
    });
  }
  if (longTot) F.push({ k: 'loss', t: `${longTot} long stop${longTot > 1 ? 's' : ''} (${RPT_LONG} min or more) — breakdown-type stops: ${run.filter(m => m.long).map(m => `${m.name} (longest ${rptDur(m.longest)})`).slice(0, 3).join(', ')}.` });
  const chatty = run.filter(m => m.short >= 3).sort((a, b) => b.short - a.short);
  if (chatty.length) F.push({ k: 'loss', t: `Frequent short stops (${RPT_SHORT} min or less) on ${chatty.slice(0, 3).map(m => `${m.name} ×${m.short}`).join(', ')} — usually jams, blockages, sensors or interlocks rather than breakdowns.` });
  if (disa.length && !rptMould(Z).lines.length) F.push({ k: mouldAv >= 0.95 ? 'good' : 'loss', t: `Moulding lines were available ${rptPct(mouldAv)} of the time; ${rptDur(mouldLost)} of moulding time lost across ${disa.length} lines.` });
  if (waits.length) F.push({ k: 'flow', t: `Waiting and starving: ${waits.slice(0, 3).map(w => `${w.name} on ${rptDur(w.onMin)}`).join(', ')}.` });
  const outs = watch.filter(p => p.flag === 'out');
  if (outs.length) F.push({ k: 'qual', t: `${outs.length} reading${outs.length > 1 ? 's' : ''} went out of limit: ${outs.slice(0, 3).map(p => `${p.name} ${rptPct(p.out)} of the time (limit ${p.lim})`).join('; ')}.` });
  const drifts = watch.filter(p => p.flag === 'drift');
  if (drifts.length) F.push({ k: 'qual', t: `Drifting during the period: ${drifts.slice(0, 3).map(p => `${p.name} ${p.drift > 0 ? 'rising' : 'falling'}`).join(', ')} — check before it goes out of limit.` });
  if (repeats.length) F.push({ k: 'alarm', t: `Repeating alarms: ${repeats.slice(0, 2).map(r => `“${r.msg.slice(0, 60)}” ×${r.n}`).join(', ')} — fix the cause or the limit, otherwise operators stop reacting.` });
  if (trend != null && Math.abs(trend) >= 0.02) F.push({ k: trend > 0 ? 'good' : 'loss', t: `Availability ${trend > 0 ? 'improved' : 'fell'} by ${(Math.abs(trend) * 100).toFixed(1)} points in the second half of the period.` });
  if (!F.length) F.push({ k: 'good', t: 'No stops, no readings out of limit and no repeating alarms in this period.' });
  /* recommended actions */
  const A = [];
  run.filter(m => m.long).slice(0, 2).forEach(m => A.push({ who: 'Maintenance', t: `Find the root cause of the ${rptDur(m.longest)} stop on ${m.name} (${m.area}) and record it as corrective maintenance.` }));
  chatty.slice(0, 2).forEach(m => A.push({ who: 'Shift in-charge', t: `${m.name}: ${m.short} short stops — inspect for spillage, blockage, belt tracking or a faulty sensor.` }));
  outs.slice(0, 2).forEach(p => A.push({ who: 'Sand engineer', t: `${p.name} (${p.area}) out of limit ${rptPct(p.out)} of the time — check the set point and the last lab result.` }));
  drifts.slice(0, 1).forEach(p => A.push({ who: 'Sand engineer', t: `${p.name} is ${p.drift > 0 ? 'rising' : 'falling'} — act before it crosses the limit.` }));
  repeats.slice(0, 1).forEach(r => A.push({ who: 'Automation', t: `Alarm “${r.msg.slice(0, 50)}” repeated ${r.n} times — review its limit, delay or the sensor.` }));
  if (waits.length) A.push({ who: 'Production', t: `${waits[0].name} was on ${rptDur(waits[0].onMin)} — balance the upstream supply so moulding does not wait.` });
  const V = rptValueFindings(Z, F, A);
  if (F.length > 1) {
    const g = F.findIndex(f => f.t.startsWith('No stops, no readings'));
    if (g >= 0) F.splice(g, 1);
  }
  return { MO: V.MO, SQ: V.SQ, AD: V.AD, Z, M, run, sig, span, hrs, lostTot, avTot, trend, pareto, stopsTot, shortTot, longTot, disa, mouldAv, mouldLost, waits, P, watch, AL, repeats, perHr, F, A: A.slice(0, 7) };
}
const RPT_FK = { loss: ['#dc2626', 'Loss'], flow: ['#b45309', 'Flow'], qual: ['#7c3aed', 'Quality'], alarm: ['#c2410c', 'Alarms'], good: ['#16a34a', 'Good'] };
function rptFindingsHtml(I) {
  return I.F.map(f => `<li><span class="rq-fk" style="background:${RPT_FK[f.k][0]}">${RPT_FK[f.k][1]}</span><span>${esc(f.t)}</span></li>`).join('');
}
function rptActionsHtml(I) {
  return I.A.length ? I.A.map((a, i) => `<li><b>${i + 1}</b><div><span>${esc(a.t)}</span><small>${esc(a.who)}</small></div></li>`).join('') : '<li class="rq-note">Nothing to act on — keep the current settings.</li>';
}
function rptParetoHtml(I, n = 8) {
  if (!I.pareto.length) return '<div class="rq-note">No machine time lost in this period.</div>';
  const mx = I.pareto[0].lost;
  return `<div class="rq-par">${I.pareto
    .slice(0, n)
    .map(m => `<button class="rq-parr" data-eq="${m.l.id}"><span>${esc(m.name)}<small>${esc(m.area)}</small></span><div><i style="width:${((m.lost / mx) * 100).toFixed(1)}%"></i></div><b class="rq-mono">${rptDur(m.lost)}</b><small class="rq-mono">${m.st.stops} stops · ${rptPct(m.cum)}</small></button>`)
    .join('')}</div><div class="rq-note">Bar = stopped time. Last figure = running share of all lost time — fixing the top few removes most of the loss.</div>`;
}
function rptWatchHtml(I, n = 8) {
  if (!I.watch.length) return '<div class="rq-note">All readings stayed steady and inside their limits.</div>';
  const lab = { out: ['Out of limit', 'red'], drift: ['Drifting', 'amb'], unstable: ['Unsteady', 'blu'] };
  return `<div class="rq-tw"><table><thead><tr><th>Reading</th><th>Area</th><th>Avg</th><th>Range</th><th>Limit</th><th>Why</th></tr></thead><tbody>${I.watch
    .slice(0, n)
    .map(p => `<tr><td><b>${esc(p.name)}</b> <small>${esc(p.unit)}</small></td><td>${esc(p.area.split(' · ')[0])}</td><td class="rq-mono">${rptN(p.avg)}</td><td class="rq-mono">${rptN(p.min)} – ${rptN(p.max)}</td><td>${esc(p.lim)}</td><td>${rptPill(lab[p.flag][0], lab[p.flag][1])} <small>${p.flag === 'out' ? rptPct(p.out) + ' of the time' : p.flag === 'drift' ? (p.drift > 0 ? 'rising' : 'falling') : 'varies ±' + rptPct(p.cv)}</small></td></tr>`)
    .join('')}</tbody></table></div>`;
}

const rptDur = m => (m < 1 ? '< 1 m' : m < 60 ? Math.round(m) + ' m' : Math.floor(m / 60) + ' h ' + String(Math.round(m % 60)).padStart(2, '0') + ' m');
const RPT_SC = { on: '#16a34a', off: '#dc2626', nod: '#94a3b8', fault: '#7c3aed' };
function rptBar(st, kind) {
  return `<div class="rq-bar">${st.segs
    .map(s => `<i style="flex:${s.f.toFixed(4)} 1 0;background:${s.s === 'nod' ? RPT_SC.nod : kind === 'fault' ? (s.s === 'on' ? RPT_SC.fault : '#e2e8f0') : RPT_SC[s.s]}"></i>`)
    .join('')}</div>`;
}
const rptPill = (txt, k) => `<span class="rq-pill ${k}">${esc(txt)}</span>`;
function rptPeriodTxt() {
  let t0 = Infinity,
    t1 = 0;
  for (const id in VAL) {
    const H = VAL[id].h;
    if (H && H.length) (t0 = Math.min(t0, H[0].t)), (t1 = Math.max(t1, H[H.length - 1].t));
  }
  if (!isFinite(t0)) return 'no history yet';
  const f = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${f(t0)} – ${f(t1)} (${rptDur((t1 - t0) / 60000)} of history in this screen)`;
}

/* ---------- window ---------- */
function rptWindow(tab, area, eq) {
  rptDoc();
  if (tab) RPT_TAB = tab;
  if (area != null) RPT_AREA = area;
  if (eq !== undefined) RPT_EQ = eq;
  openModal(`<div id="rptW" class="rq"></div>`, 'xxl');
  rptRender();
}
function rptRender() {
  const W = $('#rptW');
  if (!W) return;
  RPT_WIN = ['shift', 'equip', 'alarm'].includes(RPT_TAB) ? rptWinFor(RPT_PER) : null;
  const head = { shift: 'Shift report', week: 'Weekly Process Management Report', contents: 'Report contents', perf: 'Shift performance', sand: 'Sand quality', dash: 'Downtime & losses', area: 'Area report', equip: 'Equipment report', alarm: 'Alarm & alert report', mine: 'My reports', sched: 'Scheduled reports', hist: 'Report history' }[RPT_TAB];
  const showGen = ['shift', 'perf', 'sand', 'dash', 'area', 'equip', 'alarm'].includes(RPT_TAB);
  W.innerHTML = `<div class="rq-head"><span class="rq-chip">REPORTS</span><div class="rq-ttl"><b>${head}</b><span>${esc(DOC.name || 'Digital Loop')} · ${esc(rptPeriodTxt())}</span></div>
 ${showGen ? `<button class="ib" data-gen="pdf">PDF</button><button class="ib" data-gen="csv">Excel</button>` : ''}
 <button class="ib pri rq-new" id="rpNew">+ New report</button></div>
 <nav class="rq-tabs" aria-label="Report pages">${RPT_TABS.map(([k, l]) => `<button class="${k === RPT_TAB ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</nav>
 <div class="rq-body" id="rpBody">${RPT_FORM ? rptFormHtml() : rptPage()}</div>`;
  W.querySelectorAll('[data-tab]').forEach(b => (b.onclick = () => ((RPT_TAB = b.dataset.tab), (RPT_FORM = null), rptRender())));
  W.querySelectorAll('[data-gen]').forEach(b => (b.onclick = () => rptGenerate({ name: head, type: RPT_TAB === 'dash' ? 'plant' : RPT_TAB, areas: RPT_TAB === 'area' ? [RPT_AREA] : null, fmt: b.dataset.gen }, true)));
  $('#rpNew').onclick = () => rptOpenForm();
  W.querySelectorAll('[data-area]').forEach(b => (b.onclick = () => ((RPT_AREA = +b.dataset.area), (RPT_TAB = 'area'), rptRender())));
  W.querySelectorAll('[data-eq]').forEach(b => (b.onclick = () => ((RPT_EQ = b.dataset.eq), (RPT_TAB = 'equip'), rptRender())));
  const es = $('#rpEqSel');
  if (es) es.onchange = () => ((RPT_EQ = es.value), rptRender());
  if (RPT_FORM) rptWireForm();
  else rptWirePage();
  if (RPT_TAB === 'contents' && !RPT_FORM) rptWireContents();
  if (RPT_TAB === 'week' && !RPT_FORM) rptWireWeek();
  W.querySelectorAll('[data-per]').forEach(b => (b.onclick = () => ((RPT_PER = b.dataset.per), rptRender())));
}
function rptKpi(label, value, note, cls = '') {
  return `<div class="rq-kpi"><span>${esc(label)}</span><b class="${cls}">${value}</b><small>${esc(note || '')}</small></div>`;
}
function rptPage() {
  if (RPT_TAB === 'shift') return rptPeriodBar() + rptShiftPage();
  if (RPT_TAB === 'week') return rptWeekPage();
  if (RPT_TAB === 'equip' || RPT_TAB === 'alarm') return rptPeriodBar() + rptPageOld();
  return rptPageOld();
}
function rptPageOld() {
  const Z = rptAreas(),
    S = Z.map(rptAreaSummary);
  if (!Z.length) return `<div class="rq-empty">This layout has no areas yet. Draw area frames (A · Sand Preparation, B · Moulding …) and the reports fill in by themselves.</div>`;
  if (RPT_TAB === 'contents') return rptContentsPage();
  if (RPT_TAB === 'perf') return rptPerfPage();
  if (RPT_TAB === 'sand') return rptSandPage();
  if (RPT_TAB === 'dash') {
    const I = rptInsights(),
      R = rptDoc(),
      crit = I.AL.filter(a => a.sev >= 3).length,
      tr = I.trend == null || Math.abs(I.trend) < 0.005 ? '' : I.trend > 0 ? ` ▲ ${(I.trend * 100).toFixed(1)} pts` : ` ▼ ${(Math.abs(I.trend) * 100).toFixed(1)} pts`;
    const head = I.pareto.length
      ? `Plant availability ${rptPct(I.avTot)} — ${rptDur(I.lostTot)} of machine time lost in ${I.stopsTot} stops. Biggest loss: ${I.pareto[0].name} (${rptDur(I.pareto[0].lost)}).`
      : `Plant availability ${rptPct(I.avTot)} — no stops in this period.`;
    return `<div class="rq-kpis">${rptKpi('Plant availability', rptPct(I.avTot) + `<small class="${I.trend > 0 ? 'up' : 'dn'}">${tr}</small>`, 'running ÷ (period − no data)', 'blu')}
 ${rptKpi('Machine time lost', rptDur(I.lostTot), `${I.run.length} machines watched`, 'red')}
 ${rptKpi('Stops', String(I.stopsTot), `${I.shortTot} short (≤${RPT_SHORT} m) · ${I.longTot} long (≥${RPT_LONG} m)`)}
 ${rptKpi('Moulding lines available', rptPct(I.mouldAv), I.disa.length ? `${rptDur(I.mouldLost)} moulding time lost` : 'no DISA running signals', 'blu')}
 ${rptKpi('Readings to watch', String(I.watch.length), `${I.watch.filter(p => p.flag === 'out').length} out of limit`, I.watch.length ? 'amb' : '')}
 ${rptKpi('Alarms', String(I.AL.length), I.perHr != null ? `${I.perHr.toFixed(1)} per hour · ${crit} critical` : `${crit} critical`, crit ? 'red' : '')}</div>
 <section class="rq-card rq-hero"><div class="rq-hl">${esc(head)}</div><div class="rq-row"><div class="rq-grow"><h4>Key findings</h4><ul class="rq-find">${rptFindingsHtml(I)}</ul></div>
 <div class="rq-side"><h4>What to do next</h4><ol class="rq-act">${rptActionsHtml(I)}</ol></div></div></section>
 <div class="rq-row"><section class="rq-card rq-grow"><h4>Where time was lost <small>machines with the most stopped time</small></h4>${rptParetoHtml(I)}</section>
 <section class="rq-card rq-side"><h4>Area health</h4>${rptAreas()
   .map((z, i) => {
     const s = rptAreaSummary(z),
       k = s.avail == null ? 'gry' : s.avail >= 0.95 ? 'grn' : s.avail >= 0.9 ? 'amb' : 'red';
     return `<button class="rq-ah" data-area="${i}"><span>${esc(s.name)}</span><div class="rq-meter"><i class="${k}" style="width:${((s.avail || 0) * 100).toFixed(1)}%"></i></div><b class="rq-mono">${rptPct(s.avail)}</b>${rptPill(s.avail == null ? 'No signals' : k === 'grn' ? 'Good' : k === 'amb' ? 'Watch' : 'Act', k)}</button>`;
   })
   .join('')}<div class="rq-note">Good ≥ 95% · Watch 90–95% · Act &lt; 90%. Click an area for its report.</div></section></div>
 <div class="rq-row"><section class="rq-card rq-grow"><h4>Readings to watch <small>out of limit, drifting or unsteady</small></h4>${rptWatchHtml(I)}</section>
 <section class="rq-card rq-side"><h4>Waiting &amp; starving</h4>${
   I.waits.length
     ? I.waits.slice(0, 6).map(w => `<div class="rq-li"><i class="dot" style="background:#b45309"></i><div><b>${esc(w.name)}</b><small>${esc(w.area)}</small></div><span class="rq-mono">${rptDur(w.onMin)}</span></div>`).join('')
     : '<div class="rq-note">Nothing waited for material.</div>'
 }
 <h4 style="margin-top:14px">Repeating alarms</h4>${
   I.repeats.length
     ? I.repeats.slice(0, 5).map(r => `<div class="rq-li"><i class="dot" style="background:${SEVHEX[r.sev]}"></i><div><b>${esc(r.msg)}</b></div><span class="rq-mono">×${r.n}</span></div>`).join('')
     : '<div class="rq-note">No alarm repeated.</div>'
 }</section></div>`;
  }
  if (RPT_TAB === 'area') {
    const z = Z[Math.min(RPT_AREA, Z.length - 1)],
      s = rptAreaSummary(z),
      M = rptMachines(z),
      run = M.filter(m => m.kind === 'run'),
      flt = M.filter(m => m.kind === 'fault'),
      P = rptParams(z),
      AL = rptAlarms().filter(a => a.area === z);
    return `<div class="rq-pills">${Z.map((q, i) => `<button class="${q === z ? 'on' : ''}" data-area="${i}">${esc(rptAreaName(q))}</button>`).join('')}</div>
 <div class="rq-kpis">${rptKpi('Availability', rptPct(s.avail), '', 'blu')}${rptKpi('Running now', `${s.runningNow} / ${s.machines}`, '')}${rptKpi('Stops', String(s.stops), 'in period')}${rptKpi('Other signals on now', String(s.faultsNow), `of ${s.signals} signals`, s.faultsNow ? 'red' : '')}${rptKpi('Readings out of limit', `${s.oolP} of ${s.limP}`, 'with limits set', s.oolP ? 'amb' : '')}</div>
 ${(() => {
   const I = rptInsights([z]);
   return `<section class="rq-card rq-hero"><div class="rq-row"><div class="rq-grow"><h4>Findings in ${esc(rptAreaName(z))}</h4><ul class="rq-find">${rptFindingsHtml(I)}</ul></div><div class="rq-side"><h4>What to do next</h4><ol class="rq-act">${rptActionsHtml(I)}</ol></div></div></section>
 <div class="rq-row"><section class="rq-card rq-grow"><h4>Where time was lost</h4>${rptParetoHtml(I, 6)}</section><section class="rq-card rq-side"><h4>Readings to watch</h4>${rptWatchHtml(I, 6)}</section></div>`;
 })()}
 <section class="rq-card"><h4>Machine status <small><i class="sw" style="background:${RPT_SC.on}"></i>Running <i class="sw" style="background:${RPT_SC.off}"></i>Stopped <i class="sw" style="background:${RPT_SC.fault}"></i>Signal on <i class="sw" style="background:${RPT_SC.nod}"></i>No data</small></h4>
 <div class="rq-tl">${run
   .map(m => `<button class="rq-tlr" data-eq="${m.l.id}"><span>${esc(m.name)}</span>${rptBar(m.st, 'run')}<span class="rq-mono">${rptPct(m.st.on)} run · ${m.st.stops} stops</span></button>`)
   .join('') || '<div class="rq-note">No running signals in this area.</div>'}
 ${flt.length ? `<div class="rq-sub">Other signals — faults, warnings, valves, levels (bar shows when the signal was on)</div>` + flt.map(m => `<div class="rq-tlr"><span>${esc(m.name)}</span>${rptBar(m.st, 'fault')}<span class="rq-mono">${rptPct(m.st.on)} on</span></div>`).join('') : ''}</div></section>
 <div class="rq-row"><section class="rq-card rq-grow"><h4>Readings · min / avg / max</h4>${rptParamTable(P)}</section>
 <section class="rq-card rq-side"><h4>Alarms in this area</h4>${rptAlarmList(AL)}</section></div>`;
  }
  if (RPT_TAB === 'equip') {
    const M = rptMachines(null).filter(m => m.kind === 'run');
    if (!M.length) return `<div class="rq-empty">No running signals in this layout.</div>`;
    const m = M.find(x => x.l.id === RPT_EQ) || M[0],
      z = rptAreaOf(m.l),
      st = m.st,
      sameArea = z ? rptMachines(z).filter(x => x.kind === 'fault') : [],
      P = z ? rptParams(z) : [];
    return `<div class="rq-card rq-eqhead"><label>Machine <select id="rpEqSel">${M.map(x => `<option value="${x.l.id}" ${x === m ? 'selected' : ''}>${esc(x.name)}${rptAreaOf(x.l) ? ' — ' + esc(rptAreaName(rptAreaOf(x.l))) : ''}</option>`).join('')}</select></label>
 <span>Area: ${esc(z ? rptAreaName(z) : '—')}</span><span class="rq-sp"></span>${st.now == null ? rptPill('No data now', 'gry') : st.now ? rptPill('Running now', 'grn') : rptPill('Stopped now', 'red')}</div>
 <div class="rq-row"><section class="rq-card rq-side"><h4>Time in each state</h4>${rptBar(st, 'run')}
 ${[['Running', st.on, RPT_SC.on], ['Stopped', st.off, RPT_SC.off], ['No data (not counted)', st.nod, RPT_SC.nod]].map(([l, f, c]) => `<div class="rq-st"><i class="sw" style="background:${c}"></i><span>${l}</span><b class="rq-mono">${rptDur((f * st.span) / 60000)}</b><small>${rptPct(f)}</small></div>`).join('')}
 <div class="rq-kpis k3">${rptKpi('Availability', rptPct(st.on / Math.max(0.0001, 1 - st.nod)), '', 'blu')}${rptKpi('Downtime', rptDur((st.off * st.span) / 60000), rptPct(st.off / Math.max(0.0001, 1 - st.nod)), 'red')}${rptKpi('Stops', String(st.stops), `${st.stopList.filter(x => x.min <= RPT_SHORT).length} short · ${st.stopList.filter(x => x.min >= RPT_LONG).length} long`)}
 ${rptKpi('Runs between stops (MTBF)', st.stops ? rptDur((st.on * st.span) / 60000 / st.stops) : '—', 'average running time')}${rptKpi('Time to restart (MTTR)', st.stops ? rptDur((st.off * st.span) / 60000 / st.stops) : '—', 'average stop length')}${rptKpi('Longest stop', st.stopList.length ? rptDur(Math.max(...st.stopList.map(x => x.min))) : '—', '')}</div>
 <h4 style="margin-top:14px">Stops in this period</h4>${
   st.stopList.length
     ? `<div class="rq-tw"><table><thead><tr><th>Stopped at</th><th>For</th><th>Type</th></tr></thead><tbody>${st.stopList
         .slice()
         .sort((a, b) => b.min - a.min)
         .slice(0, 12)
         .map(x => `<tr><td class="rq-mono">${new Date(x.t0).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</td><td class="rq-mono">${rptDur(x.min)}${x.open ? ' · still stopped' : ''}</td><td>${x.min >= RPT_LONG ? rptPill('Long – breakdown type', 'red') : x.min <= RPT_SHORT ? rptPill('Short – jam / sensor', 'amb') : rptPill('Medium', 'gry')}</td></tr>`)
         .join('')}</tbody></table></div>`
     : '<div class="rq-note">No stops — ran the whole period.</div>'
 }</section>
 <section class="rq-card rq-grow"><h4>Readings in ${esc(z ? rptAreaName(z) : 'the plant')}</h4>${rptParamTable(P.slice(0, 10))}
 ${sameArea.length ? `<h4 style="margin-top:14px">Other signals in this area</h4>` + sameArea.map(f => `<div class="rq-tlr"><span>${esc(f.name)}</span>${rptBar(f.st, 'fault')}<span class="rq-mono">${rptPct(f.st.on)} on</span></div>`).join('') : ''}</section></div>`;
  }
  if (RPT_TAB === 'alarm') {
    const AL = rptAlarms(),
      n = s => AL.filter(a => a.sev === s).length;
    return `<div class="rq-kpis">${rptKpi('Total alarms', String(AL.length), '')}${rptKpi('Critical', String(n(3)), '', 'red')}${rptKpi('Warning', String(n(2)), '', 'amb')}${rptKpi('Cautionary', String(n(1)), '', 'blu')}${rptKpi('Not acknowledged', String(AL.filter(a => !a.acked).length), '', 'red')}${rptKpi('Still active', String(AL.filter(a => a.active).length), '')}</div>
 <div class="rq-row"><section class="rq-card rq-grow"><h4>Alarm list</h4>${rptAlarmTable(AL)}</section>
 <section class="rq-card rq-side"><h4>Alarms by area</h4>${Z.map(z => {
   const A = AL.filter(a => a.area === z),
     mx = Math.max(1, ...Z.map(q => AL.filter(a => a.area === q).length));
   return `<div class="rq-hb"><span>${esc(rptAreaName(z))}</span><div>${[3, 2, 1].map(s => `<i style="width:${((A.filter(a => a.sev === s).length / mx) * 100).toFixed(1)}%;background:${SEVHEX[s]}"></i>`).join('')}</div><b class="rq-mono">${A.length}</b></div>`;
 }).join('')}</section></div>
 <section class="rq-card"><h4>Alarm log <small>every raise, escalation and return to normal in this session</small></h4>${
   EVENTS.length
     ? `<div class="rq-tw"><table><thead><tr><th>Time</th><th>Severity</th><th>Event</th></tr></thead><tbody>${EVENTS.slice(0, 40)
         .map(e => `<tr><td class="rq-mono">${e.t.toLocaleTimeString('en-GB')}</td><td>${e.sev ? rptPill(SEVN[e.sev], e.sev >= 3 ? 'red' : e.sev === 2 ? 'amb' : 'blu') : rptPill('Normal', 'grn')}</td><td>${esc(e.msg)}</td></tr>`)
         .join('')}</tbody></table></div>`
     : '<div class="rq-note">No events yet.</div>'
 }</section>`;
  }
  if (RPT_TAB === 'mine') return rptMinePage();
  if (RPT_TAB === 'sched') return rptSchedPage();
  if (RPT_TAB === 'hist') return rptHistPage();
  return '';
}
function rptParamTable(P) {
  if (!P.length) return '<div class="rq-note">No readings on the machines in this area.</div>';
  return `<div class="rq-tw"><table><thead><tr><th>Reading</th><th>Min</th><th>Avg</th><th>Max</th><th>Limit</th><th>Time out of limit</th></tr></thead><tbody>${P.map(
    p => `<tr><td>${esc(p.name)} <small>${esc(p.unit)}</small></td><td class="rq-mono">${rptN(p.min)}</td><td class="rq-mono">${rptN(p.avg)}</td><td class="rq-mono">${rptN(p.max)}</td><td>${esc(p.lim)}</td><td>${
      p.out == null ? '<small>no limit set</small>' : rptPill(rptPct(p.out), p.out >= 0.03 ? 'red' : p.out > 0 ? 'amb' : 'gry')
    }</td></tr>`
  ).join('')}</tbody></table></div>`;
}
function rptAlarmList(AL) {
  if (!AL.length) return '<div class="rq-note">No alarms in this area.</div>';
  return AL.sort((a, b) => b.sev - a.sev)
    .slice(0, 8)
    .map(a => `<div class="rq-li"><i class="dot" style="background:${SEVHEX[a.sev]}"></i><div><b>${esc(a.msg)}</b><small>${esc(a.where)} · ${a.t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${a.acked ? 'acknowledged' : 'not acknowledged'}</small></div><span class="rq-mono">${rptDur(a.dur)}</span></div>`)
    .join('');
}
function rptAlarmTable(AL) {
  if (!AL.length) return '<div class="rq-note">No alarms right now.</div>';
  return `<div class="rq-tw"><table><thead><tr><th>Start</th><th>Alarm</th><th>Where</th><th>Area</th><th>Severity</th><th>Duration</th><th>Acknowledged</th></tr></thead><tbody>${AL.sort((a, b) => b.sev - a.sev || b.t - a.t)
    .map(a => `<tr><td class="rq-mono">${a.t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</td><td>${esc(a.msg)}</td><td>${esc(a.where)}</td><td>${esc(a.area ? rptAreaName(a.area) : '—')}</td><td>${rptPill(SEVN[a.sev], a.sev >= 3 ? 'red' : a.sev === 2 ? 'amb' : 'blu')}</td><td class="rq-mono">${rptDur(a.dur)}${a.active ? ' · active' : ''}</td><td>${a.acked ? 'Yes' : rptPill('No', 'red')}</td></tr>`)
    .join('')}</tbody></table></div>`;
}

/* ---------- report set-ups ---------- */
function rptMinePage() {
  const R = rptDoc();
  return `<section class="rq-card"><h4>Report set-ups · ${R.configs.length} <small>saved with this layout</small></h4>${
    R.configs.length
      ? `<div class="rq-tw"><table><thead><tr><th>Report</th><th>Type</th><th>Areas</th><th>Frequency</th><th>Format</th><th>Send to</th><th>On</th><th></th></tr></thead><tbody>${R.configs
          .map(
            (c, i) => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(RPT_TYPES.find(t => t[0] === c.type)?.[1] || c.type)}</td><td>${esc(rptAreasTxt(c))}</td><td>${esc(RPT_FREQ[c.freq])}${c.freq === 4 ? ' · ' + esc(c.shifts.join(', ')) : ''}</td><td>${esc(rptFmt(c.fmt))}</td><td>${c.to.length ? esc(c.to.join(', ')) : '<small>download only</small>'}</td>
 <td><button class="rq-tg ${c.on ? 'on' : ''}" data-tog="${i}" aria-label="Turn ${esc(c.name)} on or off"><i></i></button></td>
 <td class="rq-acts"><button class="ib" data-run="${i}">Generate now</button><button class="ib" data-edit="${i}">Edit</button><button class="ib" data-del="${i}" aria-label="Delete ${esc(c.name)}">✕</button></td></tr>`
          )
          .join('')}</tbody></table></div>`
      : '<div class="rq-note">No report set-ups yet. Press “+ New report” to make one, or start with the suggested set.</div><button class="ib pri" id="rpSug">Add suggested reports (shift report, daily sand quality, weekly process management report)</button>'
  }</section>
 <section class="rq-card rq-shifts"><h4>Shift timings <small>every shift-wise report uses these</small></h4>${R.shifts
   .map((s, i) => `<div class="rq-shr"><input class="rq-in" data-sn="${i}" value="${esc(s.name)}" aria-label="Shift name"><label>Start <input class="rq-in t" type="time" data-sf="${i}" value="${esc(s.from)}"></label><label>End <input class="rq-in t" type="time" data-st="${i}" value="${esc(s.to)}"></label>${R.shifts.length > 1 ? `<button class="ib" data-sdel="${i}" aria-label="Remove ${esc(s.name)}">✕</button>` : ''}</div>`)
   .join('')}<button class="ib" id="rpAddShift">+ Add shift</button><div class="rq-note">A shift that crosses midnight counts to the day it started.</div></section>${rptTargetsHtml()}`;
}
const rptFmt = f => (f === 'csv' ? 'Excel' : f === 'both' ? 'PDF + Excel' : 'PDF');
const rptAreasTxt = c => {
  const Z = rptAreas();
  return !c.areas || !c.areas.length || c.areas.length === Z.length ? 'All areas' : c.areas.map(i => (Z[i] ? rptAreaName(Z[i]) : '?')).join(', ');
};
function rptSuggested() {
  const R = rptDoc();
  R.configs.push(
    { id: 'r' + Date.now().toString(36) + 'a', name: 'Shift report', type: 'shift', areas: null, freq: 4, shifts: R.shifts.map(s => s.name), fmt: 'pdf', to: [], on: true, onlyAbn: false },
    { id: 'r' + Date.now().toString(36) + 'b', name: 'Daily sand quality', type: 'sand', areas: null, freq: 5, at: '07:00', shifts: [], fmt: 'pdf', to: [], on: true, onlyAbn: false },
    { id: 'r' + Date.now().toString(36) + 'c', name: 'Weekly process management report', type: 'week', areas: null, freq: 6, at: '08:00', shifts: [], fmt: 'pdf', to: [], on: true, onlyAbn: false }
  );
  save();
}
function rptWirePage() {
  const R = rptDoc();
  $('#rpSug') && ($('#rpSug').onclick = () => (rptSuggested(), toast('3 suggested reports added — add who should receive them with Edit'), rptRender()));
  $$('#rptW [data-tog]').forEach(b => (b.onclick = () => ((R.configs[+b.dataset.tog].on = !R.configs[+b.dataset.tog].on), save(), rptRender())));
  $$('#rptW [data-run]').forEach(b => (b.onclick = () => rptGenerate(R.configs[+b.dataset.run], true)));
  $$('#rptW [data-edit]').forEach(b => (b.onclick = () => rptOpenForm(R.configs[+b.dataset.edit])));
  $$('#rptW [data-del]').forEach(
    b =>
      (b.onclick = () => {
        const c = R.configs[+b.dataset.del];
        if (!confirm(`Delete the report “${c.name}”?`)) return;
        R.configs.splice(+b.dataset.del, 1);
        save();
        rptRender();
      })
  );
  $$('#rptW [data-sn]').forEach(i => (i.onchange = () => ((R.shifts[+i.dataset.sn].name = i.value.trim() || 'Shift'), save())));
  $$('#rptW [data-sf]').forEach(i => (i.onchange = () => ((R.shifts[+i.dataset.sf].from = i.value), save())));
  $$('#rptW [data-st]').forEach(i => (i.onchange = () => ((R.shifts[+i.dataset.st].to = i.value), save())));
  $$('#rptW [data-sdel]').forEach(b => (b.onclick = () => (R.shifts.splice(+b.dataset.sdel, 1), save(), rptRender())));
  $('#rpAddShift') && ($('#rpAddShift').onclick = () => (R.shifts.push({ name: 'Shift ' + String.fromCharCode(65 + R.shifts.length), from: '00:00', to: '08:00' }), save(), rptRender()));
  rptWireTargets();
  $$('#rptW [data-hdl]').forEach(b => (b.onclick = () => rptGenerate(R.configs.find(c => c.id === b.dataset.hdl) || { name: b.dataset.name, type: 'plant', fmt: b.dataset.fmt }, false)));
}
function rptOpenForm(c) {
  const Z = rptAreas();
  RPT_FORM = c
    ? JSON.parse(JSON.stringify(c))
    : { id: null, name: '', type: 'area', areas: Z.map((z, i) => i), freq: 4, shifts: rptDoc().shifts.map(s => s.name), at: '07:00', every: 3, fmt: 'pdf', to: [], on: true, onlyAbn: false };
  RPT_FORM._edit = c ? rptDoc().configs.indexOf(c) : -1;
  rptRender();
}
function rptFormHtml() {
  const F = RPT_FORM,
    Z = rptAreas(),
    R = rptDoc();
  const opt = (arr, cur, key) => arr.map((x, i) => `<button class="rq-opt ${cur === (key ? x[0] : i) ? 'on' : ''}" data-${key ? 'type' : 'freq'}="${key ? x[0] : i}">${key ? `<b>${x[1]}</b><small>${x[2]}</small>` : x}</button>`).join('');
  return `<div class="rq-form"><h3>${F._edit >= 0 ? 'Edit report' : 'New report'}</h3>
 <div class="rq-step"><span>1</span><div><label class="rq-lbl">Report name<input class="rq-in" id="rfName" value="${esc(F.name)}" placeholder="e.g. Sand Muller – shift summary"></label>
 <div class="rq-lbl">Report type</div><div class="rq-opts g2">${opt(RPT_TYPES, F.type, true)}</div></div></div>
 <div class="rq-step"><span>2</span><div><div class="rq-lbl">Areas <small>machines, readings and signals in these areas are included</small></div>
 <div class="rq-checks">${Z.map((z, i) => `<label><input type="checkbox" data-ar="${i}" ${F.areas == null || F.areas.includes(i) ? 'checked' : ''}> ${esc(rptAreaName(z))}</label>`).join('')}</div></div></div>
 <div class="rq-step"><span>3</span><div><div class="rq-lbl">How often</div><div class="rq-opts g3">${opt(RPT_FREQ, F.freq)}</div>
 ${F.freq === 4 ? `<div class="rq-lbl">Which shifts</div><div class="rq-checks">${R.shifts.map(s => `<label><input type="checkbox" data-sh="${esc(s.name)}" ${F.shifts.includes(s.name) ? 'checked' : ''}> ${esc(s.name)} · ${esc(s.from)}–${esc(s.to)}</label>`).join('')}</div><div class="rq-note">Made 10 minutes after each selected shift ends, so late PLC data is included.</div>` : ''}
 ${F.freq === 3 ? `<label class="rq-lbl">Every <input class="rq-in t" type="number" min="1" max="24" id="rfEvery" value="${F.every || 3}"> hours</label>` : ''}
 ${F.freq >= 5 && F.freq <= 7 ? `<label class="rq-lbl">Send at <input class="rq-in t" type="time" id="rfAt" value="${esc(F.at || '07:00')}"></label>` : ''}
 ${F.freq === 8 ? `<div class="rq-dr"><label class="rq-lbl">From <input class="rq-in" type="datetime-local" id="rfFrom" value="${esc(F.from || '')}"></label><label class="rq-lbl">To <input class="rq-in" type="datetime-local" id="rfTo" value="${esc(F.toT || '')}"></label></div>` : ''}</div></div>
 <div class="rq-step"><span>4</span><div><div class="rq-lbl">Format</div><div class="rq-opts g3">${[['pdf', 'PDF'], ['csv', 'Excel'], ['both', 'PDF + Excel']].map(([k, l]) => `<button class="rq-opt ${F.fmt === k ? 'on' : ''}" data-fmt="${k}">${l}</button>`).join('')}</div>
 <label class="rq-lbl">E-mail to <small>one or more e-mail addresses, separated by commas</small><input class="rq-in" id="rfTo2" type="text" inputmode="email" value="${esc(F.to.join(', '))}" placeholder="shiftincharge@plant.com, maintenance@plant.com"></label><div class="rq-mailchips" id="rfChips"></div>
 <label class="rq-ck"><input type="checkbox" id="rfAbn" ${F.onlyAbn ? 'checked' : ''}> Send only when something is abnormal (an alarm, a stop, or a reading out of limit)</label>
 <div class="rq-sum" id="rfSum"></div></div></div>
 <div class="mact"><button class="ib" id="rfCancel">Cancel</button><button class="ib" id="rfPrev">Preview report</button><button class="ib pri" id="rfSave">Save report</button></div></div>`;
}
function rptWireForm() {
  const F = RPT_FORM;
  const sum = () => {
    const el = $('#rfSum');
    if (el)
      el.innerHTML = `<b>Summary</b> “${esc(F.name || 'Untitled report')}” — ${esc(RPT_TYPES.find(t => t[0] === F.type)[1])} for ${esc(rptAreasTxt(F))}, made ${esc(RPT_FREQ[F.freq].toLowerCase())}${F.freq === 4 ? ' (' + esc(F.shifts.join(', ')) + ')' : ''}, as ${F.fmt === 'both' ? 'PDF + Excel' : F.fmt === 'csv' ? 'Excel' : 'PDF'}${F.to.length ? ', e-mailed to ' + esc(F.to.join(', ')) : ', kept for download'}.`;
  };
  const keep = () => {
    F.name = $('#rfName').value.trim();
    F.to = $('#rfTo2')
      .value.split(/[,;\s]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const ch = $('#rfChips');
    if (ch) ch.innerHTML = F.to.map(a => `<span class="${RPT_MAIL.test(a) ? 'ok' : 'bad'}">${esc(a)}${RPT_MAIL.test(a) ? '' : ' — not an e-mail address'}</span>`).join('');
    F.onlyAbn = $('#rfAbn').checked;
    if ($('#rfEvery')) F.every = +$('#rfEvery').value || 3;
    if ($('#rfAt')) F.at = $('#rfAt').value;
    if ($('#rfFrom')) (F.from = $('#rfFrom').value), (F.toT = $('#rfTo').value);
  };
  $$('#rptW [data-type]').forEach(b => (b.onclick = () => (keep(), (F.type = b.dataset.type), rptRender())));
  $$('#rptW [data-freq]').forEach(b => (b.onclick = () => (keep(), (F.freq = +b.dataset.freq), rptRender())));
  $$('#rptW [data-fmt]').forEach(b => (b.onclick = () => (keep(), (F.fmt = b.dataset.fmt), rptRender())));
  $$('#rptW [data-ar]').forEach(
    c =>
      (c.onchange = () => {
        F.areas = $$('#rptW [data-ar]')
          .filter(x => x.checked)
          .map(x => +x.dataset.ar);
        sum();
      })
  );
  $$('#rptW [data-sh]').forEach(c => (c.onchange = () => ((F.shifts = $$('#rptW [data-sh]').filter(x => x.checked).map(x => x.dataset.sh)), sum())));
  ['#rfName', '#rfTo2'].forEach(s => ($(s).oninput = () => (keep(), sum())));
  sum();
  $('#rfCancel').onclick = () => ((RPT_FORM = null), rptRender());
  $('#rfPrev').onclick = () => (keep(), rptGenerate(Object.assign({}, F, { fmt: 'pdf' }), false, true));
  $('#rfSave').onclick = () => {
    keep();
    const bad = F.to.filter(a => !RPT_MAIL.test(a));
    if (bad.length) {
      toast(`Not an e-mail address: ${bad.join(', ')}`);
      $('#rfTo2').focus();
      return;
    }
    if (!F.name) {
      toast('Give the report a name');
      $('#rfName').focus();
      return;
    }
    const R = rptDoc(),
      c = Object.assign({}, F);
    delete c._edit;
    if (!c.id) c.id = 'r' + Date.now().toString(36);
    if (F._edit >= 0) R.configs[F._edit] = c;
    else R.configs.push(c);
    save();
    RPT_FORM = null;
    RPT_TAB = 'mine';
    toast(`Report “${c.name}” saved`);
    rptRender();
  };
}

/* ---------- schedule ---------- */
function rptNextOf(c, from = new Date()) {
  const R = rptDoc(),
    d = new Date(from),
    hm = s => (s || '00:00').split(':').map(Number);
  if (c.freq <= 3) {
    const step = c.freq === 3 ? c.every || 3 : [1, 2, 4][c.freq];
    const n = new Date(d);
    n.setMinutes(0, 0, 0);
    n.setHours(Math.floor(n.getHours() / step) * step + step);
    return n;
  }
  if (c.freq === 4) {
    let best = null;
    (c.shifts.length ? R.shifts.filter(s => c.shifts.includes(s.name)) : R.shifts).forEach(s => {
      const [h, m] = hm(s.to);
      const n = new Date(d);
      n.setHours(h, m + 10, 0, 0);
      if (n <= d) n.setDate(n.getDate() + 1);
      if (!best || n < best) best = n;
    });
    return best;
  }
  if (c.freq >= 5 && c.freq <= 7) {
    const [h, m] = hm(c.at || '07:00');
    const n = new Date(d);
    n.setHours(h, m, 0, 0);
    if (c.freq === 5) {
      if (n <= d) n.setDate(n.getDate() + 1);
    } else if (c.freq === 6) {
      n.setDate(n.getDate() + ((8 - n.getDay()) % 7 || (n <= d ? 7 : 0)));
    } else {
      n.setDate(1);
      if (n <= d) n.setMonth(n.getMonth() + 1);
    }
    return n;
  }
  return null;
}
function rptNextRuns(n) {
  const out = [];
  rptDoc()
    .configs.filter(c => c.on)
    .forEach(c => {
      const t = rptNextOf(c);
      if (t) out.push({ c, t, when: rptWhen(t) });
    });
  return out.sort((a, b) => a.t - b.t).slice(0, n);
}
const rptWhen = t => {
  const d = new Date(),
    same = t.toDateString() === d.toDateString(),
    tm = t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return same ? 'Today ' + tm : t.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }) + ' ' + tm;
};
function rptSchedPage() {
  const runs = rptNextRuns(30);
  return `<section class="rq-card"><h4>Upcoming runs <small>made by the report service at these times, also when this screen is closed</small></h4>${
    runs.length
      ? `<div class="rq-tw"><table><thead><tr><th>Next run</th><th>Report</th><th>Type</th><th>Frequency</th><th>Format</th><th>Send to</th><th></th></tr></thead><tbody>${runs
          .map(r => `<tr><td class="rq-mono">${esc(r.when)}</td><td><b>${esc(r.c.name)}</b></td><td>${esc(RPT_TYPES.find(t => t[0] === r.c.type)?.[1] || '')}</td><td>${esc(RPT_FREQ[r.c.freq])}</td><td>${esc(rptFmt(r.c.fmt))}</td><td>${r.c.to.length ? esc(r.c.to.join(', ')) : '<small>download only</small>'}</td><td><button class="ib" data-run="${rptDoc().configs.indexOf(r.c)}">Run now</button> <button class="ib" data-tog="${rptDoc().configs.indexOf(r.c)}">Pause</button></td></tr>`)
          .join('')}</tbody></table></div>`
      : '<div class="rq-note">Nothing scheduled. Turn on a report in “My reports”, or make a new one.</div>'
  }</section>`;
}
function rptHistPage() {
  const H = rptDoc().hist;
  return `<section class="rq-card"><h4>Generated reports · ${H.length} <small>the last 200 are kept</small></h4>${
    H.length
      ? `<div class="rq-tw"><table><thead><tr><th>Made</th><th>Report</th><th>Covers</th><th>Format</th><th>How</th><th>Delivery</th><th></th></tr></thead><tbody>${H.map(
          h => `<tr><td class="rq-mono">${new Date(h.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td><td><b>${esc(h.name)}</b></td><td>${esc(h.period)}</td><td>${esc(rptFmt(h.fmt))}</td><td>${esc(h.how)}</td><td>${rptPill(h.status, h.status === 'Failed' ? 'red' : h.status === 'Waiting for e-mail service' ? 'amb' : 'grn')}</td><td><button class="ib" data-hdl="${esc(h.cid || '')}" data-name="${esc(h.name)}" data-fmt="${esc(h.fmt)}">Make again</button></td></tr>`
        ).join('')}</tbody></table></div>`
      : '<div class="rq-note">No reports made yet. Use PDF / Excel at the top of a report page, or “Generate now” in My reports.</div>'
  }</section>`;
}

/* ---------- generate: PDF (print) and Excel (CSV) ---------- */
function rptData(c) {
  const Z = rptAreas(),
    sel = !c.areas || !c.areas.length ? Z : c.areas.map(i => Z[i]).filter(Boolean);
  const S = sel.map(rptAreaSummary),
    M = sel.flatMap(z => rptMachines(z).map(m => Object.assign(m, { area: rptAreaName(z) }))),
    P = sel.flatMap(z => rptParams(z)),
    AL = rptAlarms().filter(a => !a.area || sel.includes(a.area));
  return { sel, S, M, P, AL };
}
function rptGenerate(c, record, preview) {
  if (c.type === 'week') return rptWeekPdf(c);
  const D = rptData(c),
    title = c.name || 'Report',
    period = rptPeriodTxt(),
    fmt = c.fmt || 'pdf';
  const abnormal = D.AL.length || D.M.some(m => m.kind === 'run' && m.st.stops) || D.P.some(p => p.out > 0);
  if (c.onlyAbn && !abnormal && !preview) {
    toast(`“${title}”: nothing abnormal — not sent`);
    return;
  }
  if (fmt === 'csv' || fmt === 'both') rptCsv(title, D);
  if (fmt === 'pdf' || fmt === 'both') rptPrint(title, period, c, D);
  if (record !== false || !preview) {
    const R = rptDoc();
    R.hist.unshift({ at: Date.now(), cid: c.id || '', name: title, period, fmt, how: preview ? 'Preview' : 'Made by hand', status: c.to && c.to.length ? 'Waiting for e-mail service' : 'Downloaded' });
    if (R.hist.length > 200) R.hist.length = 200;
    save();
  }
  if ($('#rptW')) rptRender();
}
function rptCsv(title, D) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [[title], ['Generated', new Date().toLocaleString('en-GB')], [], ['Area summary'], ['Area', 'Machines', 'Running now', 'Availability %', 'Stops', 'Alarms', 'Readings out of limit']];
  D.S.forEach(s => rows.push([s.name, s.machines, s.runningNow, s.avail == null ? '' : (s.avail * 100).toFixed(1), s.stops, s.alarms, `${s.oolP} of ${s.limP}`]));
  rows.push([], ['Machines and signals'], ['Area', 'Machine / signal', 'Kind', 'Running or on %', 'Stopped or off %', 'No data %', 'Stops', 'Now']);
  D.M.forEach(m => rows.push([m.area, m.name, m.kind === 'run' ? 'Running signal' : 'Fault / warning signal', (m.st.on * 100).toFixed(1), (m.st.off * 100).toFixed(1), (m.st.nod * 100).toFixed(1), m.st.stops, m.st.now == null ? 'No data' : m.st.now ? 'On' : 'Off']));
  rows.push([], ['Readings'], ['Area', 'Reading', 'Unit', 'Min', 'Avg', 'Max', 'Limit', 'Time out of limit %']);
  D.P.forEach(p => rows.push([p.area, p.name, p.unit, rptN(p.min), rptN(p.avg), rptN(p.max), p.lim, p.out == null ? '' : (p.out * 100).toFixed(1)]));
  rows.push([], ['Alarms'], ['Start', 'Alarm', 'Where', 'Severity', 'Duration min', 'Acknowledged']);
  D.AL.forEach(a => rows.push([a.t.toLocaleString('en-GB'), a.msg, a.where, SEVN[a.sev], a.dur.toFixed(0), a.acked ? 'Yes' : 'No']));
  const blob = new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') + '_' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.csv';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
}
function rptPrint(title, period, c, D) {
  const I = rptInsights(D.sel),
    MO = I.MO,
    SQ = I.SQ,
    AD = I.AD,
    T = rptTargets(),
    run = I.run;
  const MC = { run: '#16a34a', nosand: '#d97706', waitso: '#7c3aed', other: '#dc2626', nod: '#cbd5e1' };
  const FK = { loss: ['#dc2626', 'Loss'], flow: ['#d97706', 'Flow'], qual: ['#7c3aed', 'Quality'], alarm: ['#c2410c', 'Alarm'], good: ['#16a34a', 'Good'] };
  const crit = I.AL.filter(a => a.sev >= 3).length;
  const sandL = SQ.items.filter(i => i.inn != null).sort((a, b) => a.inn - b.inn),
    sandN = SQ.items.filter(i => i.inn == null);
  const kpi = (l, v, n, cls) => `<div class="kp ${cls || ''}"><span>${esc(l)}</span><b>${v}</b><small>${esc(n || '')}</small></div>`;
  const bar = (segs, col) => `<div class="bar">${segs.map(s => `<i style="flex:${s.f.toFixed(4)} 1 0;background:${col(s.s)}"></i>`).join('')}</div>`;
  const lim = i => (i.lo != null && i.hi != null ? `${rptN(i.lo)} – ${rptN(i.hi)}` : i.hi != null ? `≤ ${rptN(i.hi)}` : `≥ ${rptN(i.lo)}`);
  const stc = { grn: '#15803d', amb: '#b45309', red: '#b91c1c', gry: '#475569' };
  const mx = I.pareto.length ? I.pareto[0].lost : 1;
  const top = `<header><div class="band"><div><div class="brand">SANDMAN · DIGITAL LOOP</div><h1>${esc(title)}</h1></div><div class="meta">${esc(DOC.name || '')}<br>${esc(period)}<br>${D.sel.length < rptAreas().length ? esc(D.sel.map(rptAreaName).join(', ')) : 'All areas'}</div></div></header>`;
  const foot = n => `<footer><span>Made ${new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}${c.to && c.to.length ? ' · sent to ' + esc(c.to.join(', ')) : ''}</span><span>Page ${n}</span></footer>`;
  const totalCause = MO.lost || 1;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&display=swap"><style>
@page{size:A4;margin:0}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:9pt/1.45 Inter,'Segoe UI',Arial,sans-serif;color:#0f172a;background:#e2e8f0}
.page{width:210mm;height:297mm;background:#fff;margin:0 auto 8mm;position:relative;padding:0 14mm 16mm;overflow:hidden;break-after:page}
.page:last-child{break-after:auto}
header{margin:0 -14mm 6mm}.band{background:#1e3a8a;color:#fff;padding:9mm 14mm 6mm;display:flex;justify-content:space-between;align-items:flex-end;gap:10mm}
.brand{font-size:7.5pt;letter-spacing:.14em;color:#a5f3fc;font-weight:700}h1{margin:2px 0 0;font-size:20pt;line-height:1.15}
.meta{text-align:right;font-size:8pt;color:#c7d2fe;line-height:1.5}
.hl{font-size:12.5pt;font-weight:600;line-height:1.4;border-left:4px solid #0e7490;background:#ecfeff;padding:4mm 5mm;margin-bottom:5mm}
.kps{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin-bottom:6mm}.kp{border:1px solid #e2e8f0;border-radius:2mm;padding:3mm 4mm}
.kp span{display:block;font-size:7.5pt;color:#475569;text-transform:uppercase;letter-spacing:.05em}.kp b{display:block;font:600 17pt 'JetBrains Mono',Consolas,monospace;margin:1mm 0}.kp small{font-size:7.5pt;color:#475569}
.kp.red b{color:#b91c1c}.kp.blu b{color:#1e3a8a}.kp.amb b{color:#b45309}
h2{font-size:11pt;margin:0 0 3mm;padding-bottom:1.5mm;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:baseline}h2 small{font-size:7.5pt;font-weight:400;color:#64748b}
section{margin-bottom:6mm;break-inside:avoid}.two{display:grid;grid-template-columns:1fr 1fr;gap:6mm}
.ml{display:grid;grid-template-columns:22mm 1fr 20mm;gap:3mm;align-items:center;margin:1.6mm 0;font-size:8.5pt}.bar{display:flex;height:4.2mm;border-radius:1mm;overflow:hidden;background:#f1f5f9}.bar i{display:block}
.n{font-family:'JetBrains Mono',Consolas,monospace;font-weight:600;white-space:nowrap}.r{text-align:right}
.lg{display:flex;flex-wrap:wrap;gap:4mm;font-size:7.5pt;color:#334155;margin:2mm 0 3mm}.lg i{display:inline-block;width:2.6mm;height:2.6mm;border-radius:.6mm;margin-right:1.2mm;vertical-align:-.3mm}
.cs{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm}.cs div{border-radius:2mm;padding:3mm;color:#fff}.cs b{display:block;font:600 14pt 'JetBrains Mono',monospace}.cs span{font-size:8pt}
table{border-collapse:collapse;width:100%}th{font-size:7.5pt;text-transform:uppercase;letter-spacing:.04em;color:#475569;text-align:left;padding:1.6mm 2mm;border-bottom:1.5px solid #cbd5e1}td{font-size:8.2pt;padding:1.3mm 1.8mm;border-bottom:1px solid #eef2f7;vertical-align:middle}
tr.tot td{font-weight:700;background:#f8fafc}
ul.f,ol.a{margin:0;padding:0;list-style:none}ul.f li{display:grid;grid-template-columns:14mm 1fr;gap:2mm;margin-bottom:2.2mm}ul.f em{font-style:normal;font-size:7pt;font-weight:700;color:#fff;border-radius:1mm;text-align:center;padding:.4mm 0;height:fit-content;margin-top:.4mm}
ol.a li{display:grid;grid-template-columns:6mm 1fr;gap:2mm;margin-bottom:2.2mm}ol.a b{width:5mm;height:5mm;border-radius:50%;background:#1e3a8a;color:#fff;font-size:7.5pt;display:flex;align-items:center;justify-content:center}ol.a small{display:block;color:#0e7490;font-weight:600;font-size:7.5pt}
.box{border:1px solid #e2e8f0;border-radius:2mm;padding:4mm}
.ot{display:flex;align-items:center;gap:2mm}.ot div{flex:1;height:2mm;background:#e2e8f0;border-radius:1mm;overflow:hidden}.ot i{display:block;height:2mm}
.cmp{display:grid;grid-template-columns:1fr 1fr;gap:3mm}.cmp div{border:1px solid #e2e8f0;border-radius:2mm;padding:3mm}.cmp div:first-child{background:#fff7ed;border-color:#fdba74}.cmp b{font:600 15pt 'JetBrains Mono',monospace;display:block}.cmp span,.cmp small{font-size:7.5pt;color:#475569}
.pr{display:grid;grid-template-columns:42mm 1fr 14mm 24mm;gap:3mm;align-items:center;margin:1.4mm 0;font-size:8.5pt}.pr .t{height:3mm;background:#f1f5f9;border-radius:1mm;overflow:hidden}.pr .t i{display:block;height:3mm;background:#dc2626}
.ap{columns:2;column-gap:8mm}.ap .ml{grid-template-columns:30mm 1fr 13mm;break-inside:avoid;margin:1mm 0;font-size:7.5pt}.ap .bar{height:2.6mm}
.note{font-size:7.5pt;color:#64748b;margin-top:2mm}
footer{position:absolute;left:14mm;right:14mm;bottom:7mm;display:flex;justify-content:space-between;font-size:7pt;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:2mm}
@media print{body{background:#fff}.page{margin:0}}
</style></head><body>

<div class="page">${top}
<div class="hl">${esc(rptPerfHead(MO, I))}</div>
<div class="kps">${kpi('Moulding lines ran', rptPct(MO.util), MO.lines.length + ' lines', 'blu')}${kpi('Moulding time lost', MO.lines.length ? rptDur(MO.lost) : '—', MO.lost > 0.5 ? 'biggest: ' + MO.causes[0].l.split(' (')[0].toLowerCase() : '', 'red')}${kpi('Moulds lost (estimate)', rptMoulds(MO.moulds), MO.money ? rptRs(MO.money) : T.rate ? 'at ' + rptMoulds(T.rate) + ' moulds/h per line' : 'set the moulding rate', 'red')}
${kpi('Sand on target', rptPct(SQ.onTarget), SQ.worst ? 'weakest: ' + SQ.worst.label.split(' (')[0].toLowerCase() : '', SQ.onTarget != null && SQ.onTarget < 0.95 ? 'amb' : 'blu')}${kpi('Plant availability', rptPct(I.avTot), I.stopsTot + ' stops · ' + rptDur(I.lostTot) + ' machine time lost')}${kpi('Alarms', String(I.AL.length), crit + ' critical', crit ? 'red' : '')}</div>
${MO.lines.length ? `<section><h2>Why the moulding lines stopped <small>minute by minute from line, hopper and shakeout signals</small></h2>
<div class="cs">${MO.causes.map(x => `<div style="background:${MC[x.k]}"><span>${esc(x.l)}</span><b>${rptDur(x.min)}</b><span>${rptPct(x.min / totalCause)} of moulding lost${T.rate ? ' · ' + rptMoulds((x.min * T.rate) / 60) + ' moulds' : ''}</span></div>`).join('')}</div>
<div class="lg">${[['run', 'Running'], ['nosand', 'No sand'], ['waitso', 'Waiting for shakeout'], ['other', 'Other stops'], ['nod', 'No data']].map(([k, l]) => `<span><i style="background:${MC[k]}"></i>${l}</span>`).join('')}</div>
${MO.lines.map(r => `<div class="ml"><b>${esc(r.name)}</b>${bar(r.segs, s => MC[s])}<span class="n r">${rptPct(r.util)}</span></div>`).join('')}
<table style="margin-top:3mm"><thead><tr><th>Line</th><th class="r">Ran</th><th class="r">No sand</th><th class="r">Waiting</th><th class="r">Other</th><th class="r">Lost</th><th class="r">Moulds lost</th></tr></thead><tbody>${MO.lines.map(r => `<tr><td>${esc(r.name)}</td><td class="n r">${rptDur(r.run)}</td><td class="n r">${rptDur(r.nosand)}</td><td class="n r">${rptDur(r.waitso)}</td><td class="n r">${rptDur(r.other)}</td><td class="n r">${rptDur(r.lost)}</td><td class="n r">${rptMoulds(r.moulds)}</td></tr>`).join('')}
<tr class="tot"><td>All lines</td><td class="n r">${rptDur(MO.run)}</td><td class="n r">${rptDur(MO.nosand)}</td><td class="n r">${rptDur(MO.waitso)}</td><td class="n r">${rptDur(MO.other)}</td><td class="n r">${rptDur(MO.lost)}</td><td class="n r">${rptMoulds(MO.moulds)}</td></tr></tbody></table></section>` : ''}
${foot(1)}</div>

<div class="page">${top}
<div class="two"><section class="box"><h2>Key findings</h2><ul class="f">${I.F.slice(0, 6).map(f => `<li><em style="background:${FK[f.k][0]}">${FK[f.k][1]}</em><span>${esc(f.t)}</span></li>`).join('')}</ul></section>
<section class="box"><h2>What to do next</h2><ol class="a">${I.A.length ? I.A.slice(0, 6).map((a, i) => `<li><b>${i + 1}</b><div>${esc(a.t)}<small>${esc(a.who)}</small></div></li>`).join('') : '<li>Nothing to act on.</li>'}</ol></section></div>
${sandL.length ? `<section><h2>Sand quality <small>sorted weakest first · Cpk ≥ 1.33 steady · below 1.0 will go out of limit</small></h2><table><thead><tr><th>Property</th><th>Where</th><th class="r">Avg</th><th class="r">Range</th><th class="r">Limit</th><th style="width:34mm">On target</th><th class="r">Cpk</th><th>Status</th></tr></thead><tbody>${sandL
    .map(i => `<tr><td>${esc(i.label)} <span style="color:#64748b">${esc(i.unit)}</span></td><td style="white-space:nowrap">${esc(i.where)}</td><td class="n r">${rptN(i.avg)}</td><td class="n r">${rptN(i.min)}–${rptN(i.max)}</td><td class="r" style="white-space:nowrap">${lim(i)}</td><td><div class="ot"><div><i style="width:${(i.inn * 100).toFixed(1)}%;background:${stc[i.st[1]]}"></i></div><span class="n">${rptPct(i.inn)}</span></div></td><td class="n r">${i.cpk == null || !isFinite(i.cpk) ? '—' : i.cpk.toFixed(2)}</td><td style="color:${stc[i.st[1]]};font-weight:600;white-space:nowrap">${i.st[0]}</td></tr>`)
    .join('')}</tbody></table>${sandN.length ? `<div class="note">No limit set (not judged): ${esc(sandN.map(i => i.label + ' ' + i.where).join(', '))}.</div>` : ''}</section>` : ''}
${foot(2)}</div>

 <div class="page">${top}
<div class="two">${SQ.hot ? `<section><h2>Hot return sand vs compactability</h2><div class="cmp"><div><span>Return sand above ${rptN(SQ.hot.lim)} ${esc(SQ.hot.unit)} · ${rptPct(SQ.hot.share)} of the time</span><b>${rptN(SQ.hot.hotAvg)}%</b><small>final compactability · out of limit ${rptPct(SQ.hot.hotOut)}</small></div><div><span>At or below ${rptN(SQ.hot.lim)} ${esc(SQ.hot.unit)}</span><b>${rptN(SQ.hot.okAvg)}%</b><small>final compactability · out of limit ${rptPct(SQ.hot.okOut)}</small></div></div></section>` : '<div></div>'}
<section><h2>Sand plant &amp; additions</h2><table><tbody><tr><td>Batches</td><td class="n r">${AD.batches ?? '—'}</td></tr><tr><td>Batch cycle (avg)</td><td class="n r">${AD.cycle ? rptN(AD.cycle) + ' min' : '—'}</td></tr><tr><td>Muller running</td><td class="n r">${rptPct(AD.muller)}</td></tr>${AD.rows.map(r => `<tr><td>${esc(r.label)} per batch</td><td class="n r">${rptN(r.avg)} ${esc(r.unit)}${r.tot != null ? ` · total ${r.tot >= 1000 && /kg/i.test(r.unit) ? rptN(r.tot / 1000) + ' t' : rptN(r.tot) + ' ' + esc(r.unit)}` : ''}</td></tr>`).join('')}</tbody></table></section></div>
<section><h2>Where machine time was lost <small>stopped time per machine · last figure = running share of all loss</small></h2>${I.pareto.length ? I.pareto.slice(0, 10).map(m => `<div class="pr"><span>${esc(m.name)} <span style="color:#64748b">· ${esc(m.area.split(' · ')[0])}</span></span><div class="t"><i style="width:${((m.lost / mx) * 100).toFixed(1)}%"></i></div><span class="n r">${rptDur(m.lost)}</span><span class="n r" style="color:#64748b">${m.st.stops} stops · ${rptPct(m.cum)}</span></div>`).join('') : '<div>No machine time lost.</div>'}</section>
<section><h2>Area summary</h2><table><thead><tr><th>Area</th><th class="r">Availability</th><th class="r">Running now</th><th class="r">Stops</th><th class="r">Alarms</th><th class="r">Readings out of limit</th></tr></thead><tbody>${D.S.map(s => `<tr><td>${esc(s.name)}</td><td class="n r">${rptPct(s.avail)}</td><td class="n r">${s.runningNow} / ${s.machines}</td><td class="n r">${s.stops}</td><td class="n r">${s.alarms}</td><td class="n r">${s.oolP} of ${s.limP}</td></tr>`).join('')}</tbody></table></section>
${foot(3)}</div>

<div class="page">${top}
<div class="two"><section><h2>Waiting &amp; starving</h2>${I.waits.length ? `<table><tbody>${I.waits.slice(0, 6).map(w => `<tr><td>${esc(w.name)} <span style="color:#64748b">· ${esc(w.area.split(' · ')[0])}</span></td><td class="n r">${rptDur(w.onMin)}</td></tr>`).join('')}</tbody></table>` : '<div class="note">Nothing waited for material.</div>'}</section>
<section><h2>Alarms</h2>${D.AL.length ? `<table><tbody>${D.AL.slice(0, 6).map(a => `<tr><td>${esc(a.msg)}<div style="color:#64748b;font-size:7.5pt">${esc(a.where)} · ${a.t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${a.acked ? 'acknowledged' : 'not acknowledged'}</div></td><td style="color:${SEVHEX[a.sev]};font-weight:700">${SEVN[a.sev]}</td></tr>`).join('')}</tbody></table>` : '<div class="note">No alarms.</div>'}${I.repeats.length ? `<div class="note">Repeating: ${esc(I.repeats.slice(0, 2).map(r => r.msg.slice(0, 50) + ' ×' + r.n).join(' · '))}</div>` : ''}</section></div>
<section><h2>Appendix · every machine, time in each state <small>green running · red stopped · grey no data</small></h2><div class="ap">${run.map(m => `<div class="ml"><span>${esc(m.name)} <span style="color:#94a3b8">${esc(m.area.split(' · ')[0])}</span></span>${bar(m.st.segs, s => (s === 'on' ? '#16a34a' : s === 'off' ? '#dc2626' : '#cbd5e1'))}<span class="n r">${rptPct(m.avail)}</span></div>`).join('')}</div></section>
<div class="note">How the figures are made: availability = running time ÷ (period − no data); a gap in PLC data is “no data”, never a stop. Moulding stops are classed minute by minute — line stopped with its hopper empty = no sand; with its shakeout waiting = waiting for shakeout; otherwise other stops. Moulds lost = moulding time lost × moulding rate. Short stop ≤ ${RPT_SHORT} min, long stop ≥ ${RPT_LONG} min.</div>
${foot(4)}</div>
<script>document.fonts&&document.fonts.ready.then(()=>setTimeout(()=>print(),200))<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) {
    toast('Allow pop-ups for this page to open the PDF report');
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
}

/* ---------- wiring ---------- */
(() => {
  const lp = $('#pMnt') || $('#pQR') || $('#pMon') || $('#pAlarm');
  if (lp && !$('#pRpt')) {
    lp.insertAdjacentHTML('afterend', '<button class="p10 p-rpt" id="pRpt" title="Reports — area, equipment and alarm reports, scheduled and e-mailed" aria-label="Reports"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px"><path d="M4 19V9m6 10V5m6 14v-7m4 7H2"/></svg><span class="p10t"> Reports</span></button>');
    $('#pRpt').onclick = () => rptWindow();
  }
  const vq = $('#vMnt') || $('#vQR');
  if (vq && !$('#vRpt')) {
    vq.parentElement.insertAdjacentHTML(
      'beforeend',
      `<button class="ib rbig" id="vRpt" title="Reports — area, equipment and alarm reports, scheduled and e-mailed"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V9m6 10V5m6 14v-7m4 7H2"/></svg><span class="rl">Reports</span></button>`
    );
    $('#vRpt').onclick = () => rptWindow();
  }
  /* click an area heading in the publish view → that area's report */
  document.addEventListener(
    'dblclick',
    e => {
      if (!document.body.classList.contains('present')) return;
      const g = e.target.closest && e.target.closest('[data-b]');
      if (!g) return;
      const b = DOC.blocks.find(x => x.id === g.dataset.b);
      if (!b) return;
      const Z = rptAreas();
      if (b.type === 'areaBox') (e.stopPropagation(), rptWindow('area', Z.indexOf(b)));
      else if (b.type === 'statusLamp' && rptLampKind(b) === 'run') rptWindow('equip', null, b.id);
    },
    true
  );
  /* live refresh while open (every 5 s), not while typing in the form */
  setInterval(() => {
    if ($('#rptW') && !RPT_FORM && $('#modal').classList.contains('on') && !['mine', 'contents'].includes(RPT_TAB)) rptRender();
  }, 5000);
  /* scheduled reports while this screen is open: download-only reports are made here; e-mailed ones by the service */
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    rptDoc()
      .configs.filter(c => c.on && !c.to.length)
      .forEach(c => {
        const t = rptNextOf(c, new Date(last));
        if (t && t <= now) {
          rptDoc().hist.unshift({ at: now, cid: c.id, name: c.name, period: rptPeriodTxt(), fmt: c.fmt, how: 'Scheduled', status: 'Ready to download' });
          save();
        }
      });
    last = now;
  }, 30000);
})();
