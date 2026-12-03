/*! SandMan Digital Loop Studio — 26c-report-engine.js
 *  v9.66 — Reports built from what is connected
 *  Nothing in a report is fixed to one plant. The report is made from the loop as it is configured:
 *    · every connected tag gets a ROLE — running signal, fault signal, quality, temperature, process, load, level,
 *      count, addition (auto-suggested from the tag and its equipment; changeable in Report contents);
 *    · KEY EQUIPMENT (the bottleneck, e.g. moulding lines) can be marked; each may have a "no material" signal,
 *      a "blocked downstream" signal, an output counter and a plan per shift — stops are then split by cause;
 *    · a section and a scorecard tile appear only when tags of its kind exist.
 *  Settings live in the layout (REG[tag].rptRole / rptOff, DOC.reports.keys, DOC.reports.targets).
 */
const RPT_ROLES = [
  ['run', 'Running signal'],
  ['fault', 'Fault / warning signal'],
  ['quality', 'Quality (sand / lab)'],
  ['temp', 'Temperature'],
  ['process', 'Process value'],
  ['load', 'Current / power / load'],
  ['level', 'Level'],
  ['count', 'Counter (moulds, batches)'],
  ['addition', 'Addition per batch'],
  ['off', 'Not in reports'],
];
const RPT_ROLE_NAME = Object.fromEntries(RPT_ROLES);

/* ---------- roles ---------- */
function rptLampOf(id) {
  return DOC.blocks.find(b => b.type === 'statusLamp' && (b.tags || [])[0] && b.tags[0].id === id) || null;
}
function rptOwnerOf(id) {
  return DOC.blocks.find(b => (b.tags || []).some(t => t.id === id)) || null;
}
function rptAutoRole(id) {
  const t = REG[id];
  if (!t) return 'off';
  const lamp = rptLampOf(id);
  if (lamp) return rptLampKind(lamp) === 'run' ? 'run' : 'fault';
  if (tagIsText(t)) return 'off';
  const s = String(t.short || t.name || id).toLowerCase(),
    u = String(t.unit || '').toLowerCase();
  if (/moist|compact|gcs|green compression|permeab|active clay|\bloi\b|shatter|friab/.test(s)) return 'quality';
  if (/temp|°c|deg/.test(s) || u === '°c') return 'temp';
  if (/today|count|cycle no|moulds|batches|doses/.test(s)) return 'count';
  if (!/return|old sand|silo/.test(s) && /bento|new sand|water|additive|coal dust/.test(s) && /kg|^l$/.test(u)) return 'addition';
  if (/current|power|load|amp/.test(s) || u === 'a' || u === 'kw') return 'load';
  if (/level/.test(s)) return 'level';
  return 'process';
}
const rptRole = id => (REG[id] && REG[id].rptRole) || rptAutoRole(id);
const rptOn = id => !!REG[id] && !REG[id].rptOff && rptRole(id) !== 'off';
let RPT_NM = { at: 0, map: null };
const rptTagName = id => {
  const t = REG[id] || {};
  const lamp = rptLampOf(id);
  if (!lamp) return t.short || t.name || id;
  if (!RPT_NM.map || Date.now() - RPT_NM.at > 2000) RPT_NM = { at: Date.now(), map: new Map(rptMachines(null).map(m => [m.l.id, m.name])) };
  return RPT_NM.map.get(lamp.id) || rptLampLabel(lamp);
};
/* every connected tag in the selected areas */
function rptTags(sel) {
  const Z = sel || rptAreas(),
    out = [];
  const seen = new Set();
  DOC.blocks.forEach(b => {
    const E = EQ[b.type];
    if (!E || (E.widget && b.type !== 'statusLamp')) return;
    const z = rptAreaOf(b);
    if (sel && (!z || !Z.includes(z))) return;
    (b.tags || []).forEach(tg => {
      const t = REG[tg.id];
      if (!t || seen.has(tg.id) || (tg.show === false && b.type !== 'statusLamp')) return;
      seen.add(tg.id);
      out.push({ id: tg.id, b, z, area: z ? rptAreaName(z) : 'Outside areas', name: rptTagName(tg.id), unit: t.unit || '', role: rptRole(tg.id), on: rptOn(tg.id), H: rptHist(tg.id) });
    });
  });
  return out;
}

/* ---------- key equipment ---------- */
function rptKeys() {
  const R = rptDoc();
  if (!R.keys) {
    /* first time: suggest lamps whose label names a moulding line, with their hopper-empty and waiting signals */
    const all = rptMachines(null);
    R.keys = all
      .filter(m => m.kind === 'run' && /^(disa|moulding line|line)\s*\d/i.test(m.name))
      .map(m => {
        const n = (m.name.match(/(\d+)/) || [])[1];
        const pick = rx => all.find(x => rx.test(x.name) && (x.name.match(/(\d+)\s*$/) || [])[1] === n);
        const st = pick(/hopper empty|no sand|sand request/i),
          bl = pick(/waiting for shakeout|blocked downstream|shakeout full/i);
        return { lamp: rptLampTag(m.l), starve: st ? rptLampTag(st.l) : null, block: bl ? rptLampTag(bl.l) : null, out: null, plan: null };
      });
  }
  return R.keys.filter(k => REG[k.lamp]);
}
const RPT_CAUSE = { run: ['Running', '#16a34a'], starve: ['No material (starved)', '#d97706'], block: ['Blocked downstream', '#7c3aed'], other: ['Other stops', '#dc2626'], nod: ['No data', '#94a3b8'] };
function rptKeyStats(k) {
  const H = rptHist(k.lamp);
  const r = { k, name: rptTagName(k.lamp), lamp: rptLampOf(k.lamp), run: 0, starve: 0, block: 0, other: 0, nod: 0, segs: [], stops: 0 };
  if (H.length < 2) return r;
  const t0 = H[0].t,
    t1 = H[H.length - 1].t,
    step = Math.max(10000, (t1 - t0) / 3000);
  const f = rptStepper(H),
    fs = k.starve && rptStepper(rptHist(k.starve)),
    fb = k.block && rptStepper(rptHist(k.block));
  let last = null;
  for (let t = t0; t < t1; t += step) {
    const d = rptOnAt(f, t);
    const s = d == null ? 'nod' : d ? 'run' : rptOnAt(fs, t) ? 'starve' : rptOnAt(fb, t) ? 'block' : 'other';
    r[s] += step / 60000;
    if (last === 'run' && s !== 'run' && s !== 'nod') r.stops++;
    if (last === s) r.segs[r.segs.length - 1].f += step;
    else r.segs.push({ s, f: step });
    last = s;
  }
  const tot = r.segs.reduce((a, x) => a + x.f, 0) || 1;
  r.segs.forEach(x => (x.f /= tot));
  r.lost = r.starve + r.block + r.other;
  r.util = r.run / Math.max(0.001, r.run + r.lost);
  r.hours = (t1 - t0) / 3600000;
  /* output: from its counter if connected, else estimate from the plan rate */
  if (k.out && REG[k.out]) {
    const v = rptHist(k.out)
      .map(p => +p.v)
      .filter(isFinite);
    let n = 0;
    for (let i = 1; i < v.length; i++) {
      const d = v[i] - v[i - 1];
      if (d > 0 && d < 500) n += d;
    }
    r.actual = Math.round(n);
    r.actualSrc = 'counter';
  }
  if (k.plan) {
    r.plan = Math.round((k.plan * r.hours) / 8); // plan is per 8-hour shift
    if (r.actual == null) {
      r.actual = Math.round(r.plan * r.util);
      r.actualSrc = 'estimate';
    }
  }
  return r;
}

/* ---------- the report model ---------- */
function rptModel(sel) {
  const tags = rptTags(sel).filter(t => t.on),
    by = role => tags.filter(t => t.role === role);
  const keys = rptKeys()
    .filter(k => !sel || sel.includes(rptAreaOf(rptLampOf(k.lamp) || rptOwnerOf(k.lamp))))
    .map(rptKeyStats);
  const span = Math.max(0, ...tags.map(t => (t.H.length > 1 ? t.H[t.H.length - 1].t - t.H[0].t : 0)));
  /* running signals (everything not key is still reported) */
  const runs = by('run').map(t => {
    const l = rptLampOf(t.id),
      st = l ? rptLampStats(l) : null;
    return st ? { t, st, avail: st.on / Math.max(0.0001, 1 - st.nod), lost: (st.off * st.span) / 60000 } : null;
  }).filter(Boolean);
  const faults = by('fault').map(t => {
    const l = rptLampOf(t.id),
      st = l ? rptLampStats(l) : null;
    return st ? { t, st, onMin: (st.on * st.span) / 60000, times: st.segs.filter(s => s.s === 'on').length } : null;
  }).filter(x => x && x.onMin > 0.05);
  /* readings with limits: time inside, and for quality — the number of samples (value changes) */
  const judged = role =>
    by(role).map(t => {
      const [lo, hi] = rptLimOf(t.id),
        v = t.H.map(p => +p.v).filter(isFinite);
      if (!v.length) return null;
      const avg = v.reduce((a, b) => a + b, 0) / v.length,
        mn = Math.min(...v),
        mx = Math.max(...v);
      const hasLim = lo != null || hi != null,
        inn = hasLim ? v.filter(x => (lo == null || x >= lo) && (hi == null || x <= hi)).length / v.length : null;
      /* samples: lab values change only when a new test is entered */
      const samples = [];
      t.H.forEach((p, i) => {
        if (i === 0 || +p.v !== +t.H[i - 1].v) samples.push(+p.v);
      });
      return { t, lo, hi, avg, mn, mx, inn, hasLim, samples, outMin: hasLim ? ((1 - inn) * span) / 60000 : 0 };
    }).filter(Boolean);
  const quality = judged('quality'),
    temps = judged('temp'),
    process = [...judged('process'), ...judged('load'), ...judged('level')];
  /* counters and additions */
  const counters = by('count').map(t => {
    const v = t.H.map(p => +p.v).filter(isFinite);
    let n = 0;
    for (let i = 1; i < v.length; i++) {
      const d = v[i] - v[i - 1];
      if (d > 0 && d < 500) n += d;
    }
    return { t, n: Math.round(n) };
  });
  const batches = (counters.find(c => /batch/i.test(c.t.name)) || {}).n || null;
  const additions = by('addition').map(t => {
    const v = t.H.map(p => +p.v).filter(isFinite),
      avg = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    return { t, avg, tot: batches && avg != null ? avg * batches : null };
  });
  const AL = rptAlarms().filter(a => !sel || !a.area || sel.includes(a.area));
  /* totals for the scorecard */
  const K = {};
  if (keys.length) {
    K.util = keys.reduce((a, r) => a + r.util, 0) / keys.length;
    K.lost = keys.reduce((a, r) => a + r.lost, 0);
    K.stops = keys.reduce((a, r) => a + r.stops, 0);
    K.causes = ['starve', 'block', 'other'].map(c => ({ c, min: keys.reduce((a, r) => a + r[c], 0) })).sort((a, b) => b.min - a.min);
    const wp = keys.filter(r => r.plan != null);
    if (wp.length) {
      K.plan = wp.reduce((a, r) => a + r.plan, 0);
      K.actual = wp.reduce((a, r) => a + (r.actual || 0), 0);
      K.est = wp.some(r => r.actualSrc === 'estimate');
    }
  }
  const ql = quality.filter(q => q.hasLim);
  if (ql.length) K.quality = ql.reduce((a, q) => a + q.inn, 0) / ql.length;
  const pl = [...temps, ...process].filter(q => q.hasLim);
  K.outOfLimit = pl.filter(q => q.inn < 0.98);
  if (runs.length) K.avail = runs.reduce((a, r) => a + r.avail, 0) / runs.length;
  return { tags, keys, runs, faults, quality, temps, process, counters, additions, batches, AL, span, K };
}

/* ---------- plain-language headline, findings and actions ---------- */
function rptStory(Mo) {
  const K = Mo.K,
    F = [],
    A = [];
  let head;
  if (K.plan) {
    const ach = K.actual / K.plan,
      short = K.plan - K.actual,
      c = K.causes[0];
    head = `${K.est ? 'Estimated output' : 'Output'} ${rptMoulds(K.actual)} of ${rptMoulds(K.plan)} planned (${rptPct(ach)}).${short > 0 && K.lost > 0.5 ? ` ${rptMoulds(short)} short — ${rptPct(c.min / K.lost)} of the stopped time was ${RPT_CAUSE[c.c][0].toLowerCase()}.` : ''}`;
  } else if (Mo.keys.length) {
    head = `Key equipment ran ${rptPct(K.util)} of the time; ${rptDur(K.lost)} stopped${K.lost > 0.5 ? `, mostly ${RPT_CAUSE[K.causes[0].c][0].toLowerCase()}` : ''}.`;
  } else if (K.avail != null) head = `Equipment ran ${rptPct(K.avail)} of the time on average.`;
  else head = 'No running signals are connected yet — mark tags in Report contents.';
  /* key equipment */
  Mo.keys
    .filter(r => r.lost > 1)
    .sort((a, b) => b.lost - a.lost)
    .slice(0, 2)
    .forEach(r => {
      const c = ['starve', 'block', 'other'].sort((a, b) => r[b] - r[a])[0];
      F.push({ k: 'loss', t: `${r.name} stopped ${rptDur(r.lost)} (${r.stops} stops) — mostly ${RPT_CAUSE[c][0].toLowerCase()} ${rptDur(r[c])}.` });
      if (c === 'starve') A.push({ who: 'Supply / sand plant', t: `${r.name} waited for material ${rptDur(r[c])} — check the equipment feeding it.` });
      if (c === 'other') A.push({ who: 'Maintenance', t: `${r.name}: ${rptDur(r[c])} of stops have no linked cause — record the reason for each stop.` });
    });
  /* other equipment with the most stopped time */
  const worst = Mo.runs.filter(r => r.lost > 2 && !Mo.keys.some(k => k.k.lamp === r.t.id)).sort((a, b) => b.lost - a.lost)[0];
  if (worst) F.push({ k: 'loss', t: `${worst.t.name} (${worst.t.area}) was stopped ${rptDur(worst.lost)} in ${worst.st.stops} stops.` });
  /* quality */
  const qBad = Mo.quality.filter(q => q.hasLim && q.inn < 0.95).sort((a, b) => a.inn - b.inn);
  if (qBad.length) {
    const q = qBad[0];
    F.push({ k: 'qual', t: `${q.t.name} at ${q.t.b.name} in spec ${rptPct(q.inn)} (${q.samples.length} test${q.samples.length > 1 ? 's' : ''}), average ${rptN(q.avg)} ${q.t.unit}, spec ${q.lo ?? '—'}–${q.hi ?? '—'}.` });
    A.push({ who: 'Quality / sand lab', t: `Bring ${q.t.name} at ${q.t.b.name} back inside ${q.lo ?? '—'}–${q.hi ?? '—'} ${q.t.unit}.` });
  }
  const tBad = Mo.temps.filter(q => q.hasLim && q.inn < 0.98).sort((a, b) => a.inn - b.inn);
  if (tBad.length) F.push({ k: 'qual', t: `${tBad[0].t.name} (${tBad[0].t.b.name}) above its limit for ${rptDur(tBad[0].outMin)}, max ${rptN(tBad[0].mx)} ${tBad[0].t.unit}.` });
  /* faults */
  const fl = Mo.faults.sort((a, b) => b.onMin - a.onMin)[0];
  if (fl) F.push({ k: 'alarm', t: `${fl.t.name} (${fl.t.b.name}) was on for ${rptDur(fl.onMin)}.` });
  if (!F.length) F.push({ k: 'good', t: 'Nothing abnormal in this period.' });
  return { head, F: F.slice(0, 5), A: A.slice(0, 3) };
}

/* ---------- the shift report page ---------- */
const rptTile = (l, v, sub, cls, src) => `<div class="rk ${cls || ''}"><div class="rk-l"><span>${esc(l)}</span>${cls ? `<i class="rk-d ${cls}"></i>` : ''}</div><div class="rk-v">${v}</div><div class="rk-s">${esc(sub || '')}</div>${src ? `<div class="rk-src">${esc(src)}</div>` : ''}</div>`;
const rptCls = (v, good, warn, lowIsGood) => (v == null ? '' : lowIsGood ? (v <= good ? 'good' : v <= warn ? 'warn' : 'bad') : v >= good ? 'good' : v >= warn ? 'warn' : 'bad');
function rptShiftPage() {
  const Mo = rptModel(),
    K = Mo.K,
    S = rptStory(Mo),
    T = rptTargets();
  const tiles = [];
  if (K.plan) tiles.push(rptTile(K.est ? 'Output (estimate)' : 'Output', `${rptMoulds(K.actual)}`, `plan ${rptMoulds(K.plan)} · ${rptPct(K.actual / K.plan)}`, rptCls(K.actual / K.plan, 0.95, 0.9), K.est ? 'plan × running time' : 'output counter'));
  if (Mo.keys.length) {
    tiles.push(rptTile('Key equipment running', rptPct(K.util), `target ${rptPct((T.util ?? 95) / 100)}`, rptCls(K.util, (T.util ?? 95) / 100, 0.9), 'running signals'));
    tiles.push(rptTile('Stopped time', rptDur(K.lost), `${K.stops} stops · most: ${RPT_CAUSE[K.causes[0].c][0].toLowerCase()}`, K.lost > 30 ? 'bad' : K.lost > 10 ? 'warn' : 'good', 'running signals'));
  } else if (K.avail != null) tiles.push(rptTile('Equipment running', rptPct(K.avail), `${Mo.runs.length} running signals`, rptCls(K.avail, 0.95, 0.9), 'running signals'));
  if (K.quality != null) tiles.push(rptTile('Quality in spec', rptPct(K.quality), `${Mo.quality.filter(q => q.hasLim).length} properties`, rptCls(K.quality, 0.95, 0.85), 'quality tags'));
  if ([...Mo.temps, ...Mo.process].some(q => q.hasLim)) tiles.push(rptTile('Readings out of limit', String(K.outOfLimit.length), `of ${[...Mo.temps, ...Mo.process].filter(q => q.hasLim).length} with limits`, K.outOfLimit.length ? 'warn' : 'good', 'process tags'));
  if (Mo.batches) tiles.push(rptTile('Batches', String(Mo.batches), 'in the period', '', 'counter'));
  tiles.push(rptTile('Alarms', String(Mo.AL.length), `${Mo.AL.filter(a => a.sev >= 3).length} critical`, Mo.AL.some(a => a.sev >= 3) ? 'bad' : Mo.AL.length ? 'warn' : 'good', 'alarm log'));
  const sec = [];
  if (Mo.keys.length)
    sec.push(`<section class="rq-card"><h4>Key equipment <small>planned vs actual, and why it stopped</small></h4><div class="rq-tw"><table><thead><tr><th>Equipment</th><th class="r">Planned</th><th class="r">Actual</th><th>Achieved</th><th class="r">Running</th><th>Stopped time by cause</th><th class="r">Stopped</th></tr></thead><tbody>${Mo.keys
      .map(r => {
        const ach = r.plan ? r.actual / r.plan : null;
        return `<tr><td><b>${esc(r.name)}</b><small class="rq-blk">${esc(rptAreaOf(r.lamp)?.props ? rptAreaName(rptAreaOf(r.lamp)) : '')}</small></td><td class="r rq-mono">${r.plan != null ? rptMoulds(r.plan) : '—'}</td><td class="r rq-mono">${r.actual != null ? rptMoulds(r.actual) + (r.actualSrc === 'estimate' ? '*' : '') : '—'}</td>
 <td>${ach == null ? '<small>set a plan</small>' : `<div class="rq-ont"><div><i class="${{ good: 'grn', warn: 'amb', bad: 'red' }[rptCls(ach, 0.95, 0.9)]}" style="width:${Math.min(100, ach * 100).toFixed(1)}%"></i></div><span class="rq-mono">${rptPct(ach)}</span></div>`}</td>
 <td class="r rq-mono">${rptPct(r.util)}</td><td><div class="rq-bar rq-cbar">${['starve', 'block', 'other'].filter(c => r[c] > 0.05).map(c => `<i style="flex:${r[c].toFixed(2)} 1 0;background:${RPT_CAUSE[c][1]}" title="${RPT_CAUSE[c][0]} ${rptDur(r[c])}"></i>`).join('') || '<i style="flex:1;background:#e2e8f0"></i>'}</div></td><td class="r rq-mono">${rptDur(r.lost)}</td></tr>`;
      })
      .join('')}</tbody></table></div><div class="rq-mlegend">${['starve', 'block', 'other'].map(c => `<span><i style="background:${RPT_CAUSE[c][1]}"></i>${RPT_CAUSE[c][0]}</span>`).join('')}${Mo.keys.some(r => r.actualSrc === 'estimate') ? '<span>* estimated: plan × running time — connect an output counter for actual figures</span>' : ''}</div></section>`);
  if (Mo.quality.length)
    sec.push(`<section class="rq-card"><h4>Quality <small>each dot is one test / sample · green inside spec</small></h4><div class="rq-tw"><table><thead><tr><th>Property</th><th>Where</th><th>Spec</th><th class="r">Avg</th><th>Tests</th><th class="r">In spec</th></tr></thead><tbody>${Mo.quality
      .slice()
      .sort((a, b) => (a.inn ?? 2) - (b.inn ?? 2))
      .map(q => `<tr><td><b>${esc(q.t.name)}</b> <small>${esc(q.t.unit)}</small></td><td>${esc(q.t.b.name)}</td><td class="rq-mono">${q.hasLim ? `${q.lo ?? ''}${q.lo != null && q.hi != null ? ' – ' : q.hi != null ? '≤ ' : '≥'}${q.hi ?? ''}` : '<small>no spec</small>'}</td><td class="r rq-mono">${rptN(q.avg)}</td>
 <td>${q.samples.length <= 24 ? `<div class="rq-dots">${q.samples.map(v => `<b class="${!q.hasLim ? 'n' : (q.lo == null || v >= q.lo) && (q.hi == null || v <= q.hi) ? 'g' : 'r'}" title="${rptN(v)}"></b>`).join('')}</div>` : `<small>${q.samples.length} readings</small>`}</td><td class="r">${q.hasLim ? rptPill(rptPct(q.inn), rptCls(q.inn, 0.95, 0.85)) : '—'}</td></tr>`)
      .join('')}</tbody></table></div></section>`);
  const lim = [...Mo.temps, ...Mo.process].filter(q => q.hasLim).sort((a, b) => a.inn - b.inn);
  if (lim.length)
    sec.push(`<section class="rq-card"><h4>Process readings against limits</h4><div class="rq-tw"><table><thead><tr><th>Reading</th><th>Where</th><th>Limit</th><th class="r">Avg</th><th class="r">Max</th><th class="r">Time outside</th></tr></thead><tbody>${lim
      .slice(0, 10)
      .map(q => `<tr><td><b>${esc(q.t.name)}</b> <small>${esc(q.t.unit)}</small></td><td>${esc(q.t.b.name)}</td><td class="rq-mono">${q.lo ?? ''}${q.lo != null && q.hi != null ? ' – ' : q.hi != null ? '≤ ' : '≥'}${q.hi ?? ''}</td><td class="r rq-mono">${rptN(q.avg)}</td><td class="r rq-mono">${rptN(q.mx)}</td><td class="r">${q.inn < 0.999 ? rptPill(rptDur(q.outMin), q.inn < 0.9 ? 'red' : 'amb') : rptPill('none', 'grn')}</td></tr>`)
      .join('')}</tbody></table></div></section>`);
  const side = [];
  if (Mo.counters.length || Mo.additions.length)
    side.push(`<section class="rq-card"><h4>Counts &amp; additions</h4>${Mo.counters.map(c => `<div class="rq-li"><div><b>${esc(c.t.name)}</b><small>${esc(c.t.b.name)}</small></div><span class="rq-mono">${c.n}</span></div>`).join('')}${Mo.additions.map(a => `<div class="rq-li"><div><b>${esc(a.t.name)}</b><small>average per batch${a.tot != null ? ' · total ' + rptN(a.tot) + ' ' + esc(a.t.unit) : ''}</small></div><span class="rq-mono">${rptN(a.avg)} ${esc(a.t.unit)}</span></div>`).join('')}</section>`);
  if (Mo.faults.length) side.push(`<section class="rq-card"><h4>Fault &amp; warning signals that came on</h4>${Mo.faults.sort((a, b) => b.onMin - a.onMin).slice(0, 8).map(f => `<div class="rq-li"><i class="dot" style="background:#dc2626"></i><div><b>${esc(f.t.name)}</b><small>${esc(f.t.b.name)} · ${esc(f.t.area)}</small></div><span class="rq-mono">${rptDur(f.onMin)}</span></div>`).join('')}</section>`);
  return `<section class="rq-card rq-hero"><div class="rq-hl">${esc(S.head)}</div><div class="rk-row">${tiles.join('')}</div></section>
 ${sec.join('')}
 <div class="rq-row"><section class="rq-card rq-grow"><h4>Findings</h4><ul class="rq-find">${S.F.map(f => `<li><span class="rq-fk" style="background:${RPT_FK[f.k][0]}">${RPT_FK[f.k][1]}</span><span>${esc(f.t)}</span></li>`).join('')}</ul>
 <h4 style="margin-top:14px">Actions for the next shift</h4><ol class="rq-act">${S.A.length ? S.A.map((a, i) => `<li><b>${i + 1}</b><div><span>${esc(a.t)}</span><small>${esc(a.who)}</small></div></li>`).join('') : '<li class="rq-note">Nothing to act on.</li>'}</ol></section>
 <div class="rq-side" style="display:flex;flex-direction:column;gap:14px">${side.join('') || '<section class="rq-card"><div class="rq-note">Connect counters, additions or fault signals to see them here.</div></section>'}</div></div>
 <div class="rq-note">This report is built from ${Mo.tags.length} connected tags (${['run', 'fault', 'quality', 'temp', 'process', 'load', 'level', 'count', 'addition'].map(r => [r, Mo.tags.filter(t => t.role === r).length]).filter(x => x[1]).map(x => `${x[1]} ${RPT_ROLE_NAME[x[0]].toLowerCase()}`).join(', ')}). Change what is included in <button class="rq-lnk" data-tab="contents">Report contents</button>.</div>`;
}

/* ---------- Report contents: every connected tag, its role, and the key equipment ---------- */
function rptContentsPage() {
  rptKeys();
  const tags = rptTags(),
    keys = rptDoc().keys,
    runs = tags.filter(t => t.role === 'run'),
    sigs = tags.filter(t => t.role === 'run' || t.role === 'fault'),
    cnts = tags.filter(t => t.role === 'count');
  const opt = (list, cur, none) => `<option value="">${none}</option>` + list.map(t => `<option value="${esc(t.id)}" ${t.id === cur ? 'selected' : ''}>${esc(t.name)} — ${esc(t.b.name)}</option>`).join('');
  const groups = {};
  tags.forEach(t => (groups[t.area] = groups[t.area] || []).push(t));
  return `<section class="rq-card"><h4>Key equipment <small>the equipment that sets the plant’s output (e.g. moulding lines) — stops are split by cause and compared with the plan</small></h4>
 <div class="rq-tw"><table><thead><tr><th>Running signal</th><th>“No material” signal</th><th>“Blocked downstream” signal</th><th>Output counter</th><th>Plan per 8-h shift</th><th></th></tr></thead><tbody>${keys
    .map((k, i) => `<tr><td><select class="rq-in" data-k="${i}" data-f="lamp">${opt(runs, k.lamp, '— choose —')}</select></td><td><select class="rq-in" data-k="${i}" data-f="starve">${opt(sigs, k.starve, 'none')}</select></td><td><select class="rq-in" data-k="${i}" data-f="block">${opt(sigs, k.block, 'none')}</select></td><td><select class="rq-in" data-k="${i}" data-f="out">${opt(cnts, k.out, 'none — estimate')}</select></td><td><input class="rq-in t" type="number" min="0" data-k="${i}" data-f="plan" value="${k.plan ?? ''}" placeholder="e.g. 1440" style="width:110px"></td><td><button class="ib" data-kdel="${i}" aria-label="Remove">✕</button></td></tr>`)
    .join('')}</tbody></table></div><button class="ib" id="rkAdd">+ Add key equipment</button></section>
 <section class="rq-card"><h4>Connected tags · ${tags.length} <small>roles are suggested from the tag and its equipment — change any of them; untick to leave a tag out</small></h4>
 ${Object.keys(groups)
   .map(
     a => `<div class="rq-sub" style="margin-top:12px">${esc(a)} · ${groups[a].length}</div><div class="rq-tw"><table><thead><tr><th style="width:40px">In</th><th>Tag</th><th>Equipment</th><th>Role</th><th>Limit</th></tr></thead><tbody>${groups[a]
       .map(t => {
         const [lo, hi] = rptLimOf(t.id);
         return `<tr><td><input type="checkbox" data-inc="${esc(t.id)}" ${REG[t.id].rptOff ? '' : 'checked'} aria-label="Include ${esc(t.name)}"></td><td><b>${esc(t.name)}</b> <small>${esc(t.unit)}</small></td><td>${esc(t.b.name)}</td><td><select class="rq-in" data-role="${esc(t.id)}">${RPT_ROLES.map(([k, l]) => `<option value="${k}" ${k === t.role ? 'selected' : ''}>${l}${!REG[t.id].rptRole && k === t.role ? ' (suggested)' : ''}</option>`).join('')}</select></td><td class="rq-mono">${lo != null || hi != null ? `${lo ?? ''}${lo != null && hi != null ? ' – ' : hi != null ? '≤ ' : '≥'}${hi ?? ''}` : '<small>—</small>'}</td></tr>`;
       })
       .join('')}</tbody></table></div>`
   )
   .join('')}</section>`;
}
function rptWireContents() {
  const R = rptDoc(),
    keys = rptKeys();
  $$('#rptW [data-k]').forEach(
    el =>
      (el.onchange = () => {
        const k = R.keys[+el.dataset.k];
        k[el.dataset.f] = el.dataset.f === 'plan' ? (el.value === '' ? null : +el.value) : el.value || null;
        save();
      })
  );
  $$('#rptW [data-kdel]').forEach(b => (b.onclick = () => (R.keys.splice(+b.dataset.kdel, 1), save(), rptRender())));
  $('#rkAdd') && ($('#rkAdd').onclick = () => (R.keys.push({ lamp: null, starve: null, block: null, out: null, plan: null }), save(), rptRender()));
  $$('#rptW [data-role]').forEach(s => (s.onchange = () => ((REG[s.dataset.role].rptRole = s.value), save(), rptRender())));
  $$('#rptW [data-inc]').forEach(c => (c.onchange = () => ((REG[c.dataset.inc].rptOff = !c.checked), save())));
  void keys;
}

/* ---------- PDF: the same report, laid out for A4 ---------- */
function rptPrint(title, period, c, D) {
  const Mo = rptModel(D.sel && D.sel.length < rptAreas().length ? D.sel : null),
    K = Mo.K,
    S = rptStory(Mo),
    T = rptTargets();
  const FK = { loss: '#dc2626', flow: '#d97706', qual: '#7c3aed', alarm: '#c2410c', good: '#16a34a' };
  const cls = (v, g, w, low) => (v == null ? '' : low ? (v <= g ? 'g' : v <= w ? 'w' : 'b') : v >= g ? 'g' : v >= w ? 'w' : 'b');
  const tile = (l, v, s, k) => `<div class="kp ${k || ''}"><span>${esc(l)}</span><b>${v}</b><small>${esc(s || '')}</small></div>`;
  const tiles = [];
  if (K.plan) tiles.push(tile(K.est ? 'Output (estimate)' : 'Output', rptMoulds(K.actual), `plan ${rptMoulds(K.plan)} · ${rptPct(K.actual / K.plan)}`, cls(K.actual / K.plan, 0.95, 0.9)));
  if (Mo.keys.length) {
    tiles.push(tile('Key equipment running', rptPct(K.util), 'target ' + (T.util ?? 95) + '%', cls(K.util, (T.util ?? 95) / 100, 0.9)));
    tiles.push(tile('Stopped time', rptDur(K.lost), `${K.stops} stops`, K.lost > 30 ? 'b' : K.lost > 10 ? 'w' : 'g'));
  } else if (K.avail != null) tiles.push(tile('Equipment running', rptPct(K.avail), Mo.runs.length + ' signals', cls(K.avail, 0.95, 0.9)));
  if (K.quality != null) tiles.push(tile('Quality in spec', rptPct(K.quality), Mo.quality.filter(q => q.hasLim).length + ' properties', cls(K.quality, 0.95, 0.85)));
  tiles.push(tile('Alarms', String(Mo.AL.length), Mo.AL.filter(a => a.sev >= 3).length + ' critical', Mo.AL.some(a => a.sev >= 3) ? 'b' : ''));
  const lim = q => (q.hasLim ? `${q.lo ?? ''}${q.lo != null && q.hi != null ? ' – ' : q.hi != null ? '≤ ' : '≥'}${q.hi ?? ''}` : '—');
  const keysT = Mo.keys.length
    ? `<h2>Key equipment</h2><table><thead><tr><th>Equipment</th><th class="r">Planned</th><th class="r">Actual</th><th class="r">Achieved</th><th class="r">Running</th><th style="width:34%">Stopped time by cause</th><th class="r">Stopped</th></tr></thead><tbody>${Mo.keys
        .map(r => `<tr><td><b>${esc(r.name)}</b></td><td class="r n">${r.plan != null ? rptMoulds(r.plan) : '—'}</td><td class="r n">${r.actual != null ? rptMoulds(r.actual) + (r.actualSrc === 'estimate' ? '*' : '') : '—'}</td><td class="r n">${r.plan ? rptPct(r.actual / r.plan) : '—'}</td><td class="r n">${rptPct(r.util)}</td><td><div class="bar">${['starve', 'block', 'other'].filter(x => r[x] > 0.05).map(x => `<i style="flex:${r[x].toFixed(2)} 1 0;background:${RPT_CAUSE[x][1]}"></i>`).join('') || '<i style="flex:1;background:#e2e8f0"></i>'}</div></td><td class="r n">${rptDur(r.lost)}</td></tr>`)
        .join('')}</tbody></table><div class="lg">${['starve', 'block', 'other'].map(x => `<span><i style="background:${RPT_CAUSE[x][1]}"></i>${RPT_CAUSE[x][0]} ${rptDur(K.causes.find(y => y.c === x).min)}</span>`).join('')}${Mo.keys.some(r => r.actualSrc === 'estimate') ? '<span>* estimate: plan × running time</span>' : ''}</div>`
    : '';
  const qualT = Mo.quality.length
    ? `<h2>Quality</h2><table><thead><tr><th>Property</th><th>Where</th><th>Spec</th><th class="r">Avg</th><th>Tests (green = in spec)</th><th class="r">In spec</th></tr></thead><tbody>${Mo.quality
        .slice()
        .sort((a, b) => (a.inn ?? 2) - (b.inn ?? 2))
        .map(q => `<tr><td>${esc(q.t.name)} <span class="m">${esc(q.t.unit)}</span></td><td>${esc(q.t.b.name)}</td><td class="n">${lim(q)}</td><td class="r n">${rptN(q.avg)}</td><td>${q.samples.length <= 24 ? `<span class="dots">${q.samples.map(v => `<b style="background:${!q.hasLim ? '#94a3b8' : (q.lo == null || v >= q.lo) && (q.hi == null || v <= q.hi) ? '#16a34a' : '#dc2626'}"></b>`).join('')}</span>` : `<span class="m">${q.samples.length} readings</span>`}</td><td class="r n">${q.hasLim ? rptPct(q.inn) : '—'}</td></tr>`)
        .join('')}</tbody></table>`
    : '';
  const pl = [...Mo.temps, ...Mo.process].filter(q => q.hasLim).sort((a, b) => a.inn - b.inn);
  const procT = pl.length
    ? `<h2>Process readings against limits</h2><table><thead><tr><th>Reading</th><th>Where</th><th>Limit</th><th class="r">Avg</th><th class="r">Max</th><th class="r">Time outside</th></tr></thead><tbody>${pl
        .slice(0, 12)
        .map(q => `<tr><td>${esc(q.t.name)} <span class="m">${esc(q.t.unit)}</span></td><td>${esc(q.t.b.name)}</td><td class="n">${lim(q)}</td><td class="r n">${rptN(q.avg)}</td><td class="r n">${rptN(q.mx)}</td><td class="r n" style="color:${q.inn < 0.999 ? '#b91c1c' : '#15803d'}">${q.inn < 0.999 ? rptDur(q.outMin) : 'none'}</td></tr>`)
        .join('')}</tbody></table>`
    : '';
  const runT = Mo.runs.length
    ? `<h2>All running equipment <span class="m">sorted by stopped time</span></h2><div class="ap">${Mo.runs
        .slice()
        .sort((a, b) => b.lost - a.lost)
        .map(r => `<div class="ml"><span>${esc(r.t.name)} <span class="m">${esc(r.t.area.split(' · ')[0])}</span></span><div class="bar">${r.st.segs.map(sg => `<i style="flex:${sg.f.toFixed(4)} 1 0;background:${sg.s === 'on' ? '#16a34a' : sg.s === 'off' ? '#dc2626' : '#cbd5e1'}"></i>`).join('')}</div><span class="r n">${rptPct(r.avail)}</span></div>`)
        .join('')}</div>`
    : '';
  const sideT = `${Mo.counters.length || Mo.additions.length ? `<h2>Counts &amp; additions</h2><table><tbody>${Mo.counters.map(x => `<tr><td>${esc(x.t.name)}</td><td class="r n">${x.n}</td></tr>`).join('')}${Mo.additions.map(a => `<tr><td>${esc(a.t.name)} per batch</td><td class="r n">${rptN(a.avg)} ${esc(a.t.unit)}${a.tot != null ? ' · total ' + rptN(a.tot) : ''}</td></tr>`).join('')}</tbody></table>` : ''}
 ${Mo.faults.length ? `<h2>Fault &amp; warning signals</h2><table><tbody>${Mo.faults.slice(0, 8).map(f => `<tr><td>${esc(f.t.name)} <span class="m">${esc(f.t.b.name)}</span></td><td class="r n">${rptDur(f.onMin)}</td></tr>`).join('')}</tbody></table>` : ''}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=JetBrains+Mono:wght@500;600&display=swap"><style>
@page{size:A4;margin:12mm 13mm 14mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:9pt/1.45 Inter,'Segoe UI',Arial,sans-serif;color:#0f172a}
.band{background:#1e3a8a;color:#fff;padding:6mm 7mm;border-radius:2mm;display:flex;justify-content:space-between;align-items:flex-end;gap:8mm}
.brand{font-size:7pt;letter-spacing:.16em;color:#a5f3fc;font-weight:700}h1{margin:1mm 0 0;font-size:18pt}.meta{text-align:right;font-size:8pt;color:#c7d2fe}
.hl{font-size:12pt;font-weight:600;line-height:1.4;border-left:4px solid #0e7490;background:#ecfeff;padding:3.5mm 4.5mm;margin:5mm 0 4mm}
.ks{display:grid;grid-template-columns:repeat(${Math.min(tiles.length, 6)},1fr);gap:2.5mm;margin-bottom:2mm}.kp{border:1px solid #e2e8f0;border-radius:2mm;padding:2.5mm 3mm}
.kp span{display:block;font-size:7pt;color:#475569;text-transform:uppercase;letter-spacing:.05em}.kp b{display:block;font:600 15pt 'JetBrains Mono',monospace;margin:.6mm 0}.kp small{font-size:7.5pt;color:#475569}
.kp.g{background:#e7f6ec;border-color:#e7f6ec}.kp.w{background:#fdf3e1;border-color:#fdf3e1}.kp.b{background:#fde9e9;border-color:#fde9e9}
h2{font-size:11pt;margin:6mm 0 2.5mm;break-after:avoid}h2 .m{font-weight:400}
table{border-collapse:collapse;width:100%;break-inside:auto}tr{break-inside:avoid}th{font-size:7pt;text-transform:uppercase;letter-spacing:.04em;color:#475569;text-align:left;padding:1.4mm 1.8mm;border-bottom:1.5px solid #cbd5e1}td{font-size:8.3pt;padding:1.4mm 1.8mm;border-bottom:1px solid #eef2f7}
.r{text-align:right}.n{font-family:'JetBrains Mono',monospace;font-weight:600;white-space:nowrap}.m{color:#64748b;font-size:7.5pt}
.bar{display:flex;height:3.6mm;border-radius:1mm;overflow:hidden;background:#f1f5f9}.bar i{display:block}
.lg{display:flex;flex-wrap:wrap;gap:4mm;font-size:7.5pt;color:#334155;margin-top:2mm}.lg i{display:inline-block;width:2.6mm;height:2.6mm;border-radius:.6mm;margin-right:1.2mm;vertical-align:-.3mm}
.dots b{display:inline-block;width:2.6mm;height:2.6mm;border-radius:50%;margin-right:.8mm}
.two{display:grid;grid-template-columns:1.2fr 1fr;gap:6mm;break-inside:avoid}
ul.f{list-style:none;margin:0;padding:0}ul.f li{display:grid;grid-template-columns:3mm 1fr;gap:2mm;margin-bottom:2mm}ul.f i{width:2.4mm;height:2.4mm;border-radius:50%;margin-top:1.3mm}
ol.a{margin:0;padding-left:5mm}ol.a li{margin-bottom:2mm}ol.a small{display:block;color:#0e7490;font-weight:600}
.ap{columns:2;column-gap:7mm}.ml{display:grid;grid-template-columns:34mm 1fr 12mm;gap:2mm;align-items:center;margin:.9mm 0;font-size:7.5pt;break-inside:avoid}.ml .bar{height:2.4mm}
.ft{margin-top:6mm;font-size:7pt;color:#64748b;border-top:1px solid #e2e8f0;padding-top:2mm}
</style></head><body>
<div class="band"><div><div class="brand">SANDMAN · DIGITAL LOOP</div><h1>${esc(title)}</h1></div><div class="meta">${esc(DOC.name || '')}<br>${esc(period)}<br>Made ${new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}${c.to && c.to.length ? '<br>To: ' + esc(c.to.join(', ')) : ''}</div></div>
<div class="hl">${esc(S.head)}</div><div class="ks">${tiles.join('')}</div>
${keysT}
<div class="two"><div><h2>Findings</h2><ul class="f">${S.F.map(f => `<li><i style="background:${FK[f.k]}"></i><span>${esc(f.t)}</span></li>`).join('')}</ul></div><div><h2>Actions for the next shift</h2><ol class="a">${S.A.length ? S.A.map(a => `<li>${esc(a.t)}<small>${esc(a.who)}</small></li>`).join('') : '<li>Nothing to act on.</li>'}</ol></div></div>
${qualT}${procT}
<div class="two"><div>${sideT}</div><div></div></div>
${runT}
<div class="ft">Built from ${Mo.tags.length} connected tags. Running time = signal on ÷ (period − no data); gaps in PLC data are “no data”, never stops. Stops of key equipment are split minute by minute: its “no material” signal on = starved; its “blocked downstream” signal on = blocked; otherwise other stops.</div>
<script>document.fonts&&document.fonts.ready.then(()=>setTimeout(()=>print(),200))<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups for this page to open the PDF report');
  w.document.open();
  w.document.write(html);
  w.document.close();
}
