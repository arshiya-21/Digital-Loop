/*! SandMan Digital Loop Studio — 26b-reports-value.js
 *  v9.65c — Reports that answer the plant's questions, not just show the data
 *  · Shift performance: how long the moulding lines ran, how much moulding time and how many moulds were lost,
 *    and WHY each line stopped — worked out minute by minute from the signals:
 *      line stopped + its hopper empty            → No sand (sand plant could not keep up)
 *      line stopped + its "waiting for shakeout"  → Waiting for shakeout
 *      line stopped, neither                      → Other stops (breakdown, pattern change, …)
 *  · Sand quality: every sand reading against its limit — time on target, spread (Cpk), status in plain words;
 *    the effect of hot return sand on compactability; bentonite, new sand and water per batch.
 *  · Targets (My reports): moulding rate per line, value of one mould, sand limits. Saved with the layout.
 */

const RPT_LIMDEF = {
  moist: [3.0, 3.8],
  compact: [35, 42],
  final: [38, 44],
  gcs: [null, null],
  outtemp: [null, 45],
  intemp: [null, null],
  sandtemp: [null, null],
  rmoist: [null, null],
};
const RPT_SANDLBL = {
  moist: 'Moisture at the line',
  compact: 'Compactability at the line',
  final: 'Final compactability (Muller)',
  gcs: 'Green compression strength',
  outtemp: 'Return sand temperature (cooler outlet)',
  intemp: 'Cooler inlet temperature',
  sandtemp: 'Sand temperature on P-14',
  rmoist: 'Return sand moisture',
};
function rptTargets() {
  const R = rptDoc();
  if (!R.targets) R.targets = { rate: null, value: null, lim: JSON.parse(JSON.stringify(RPT_LIMDEF)) };
  for (const k in RPT_LIMDEF) if (!R.targets.lim[k]) R.targets.lim[k] = RPT_LIMDEF[k].slice();
  return R.targets;
}
function rptSandKey(id) {
  const t = REG[id];
  if (!t) return null;
  const s = String(t.short || t.name || id).toLowerCase();
  const own = DOC.blocks.find(b => (b.tags || []).some(x => x.id === id)),
    z = own && rptAreaOf(own),
    ret = z && /return|cool/i.test(afName(z));
  if (/final compact/.test(s)) return 'final';
  if (/compact/.test(s)) return 'compact';
  if (/moist/.test(s)) return ret ? 'rmoist' : 'moist';
  if (/\bgcs\b|green compression/.test(s)) return 'gcs';
  if (/outlet temp/.test(s)) return 'outtemp';
  if (/inlet temp/.test(s)) return 'intemp';
  if (/^sand temp/.test(s)) return 'sandtemp';
  return null;
}
/* the limit a report uses for a reading: the sand targets first, then the reading's own Low / High */
function rptLimOf(id) {
  const k = rptSandKey(id),
    T = rptTargets(),
    t = REG[id] || {};
  if (k && T.lim[k] && (T.lim[k][0] != null || T.lim[k][1] != null)) return T.lim[k];
  return [t.lo ?? null, t.hi ?? null];
}
/* value of a history at time t, for times asked in increasing order */
function rptStepper(H) {
  let i = 0;
  return t => {
    if (!H.length || t < H[0].t) return null;
    while (i + 1 < H.length && H[i + 1].t <= t) i++;
    return H[i].v;
  };
}
const rptOnAt = (f, t) => {
  const v = f ? f(t) : null;
  return v == null || v === '' ? null : lampBool(v);
};

/* ---------- moulding lines: time, moulds lost and why ---------- */
function rptMould(sel) {
  const Z = sel || rptAreas(),
    T = rptTargets();
  const M = Z.flatMap(z => rptMachines(z)),
    all = rptMachines(null);
  const lines = [];
  M.filter(m => m.kind === 'run' && /^disa\s*\d/i.test(m.name)).forEach(m => {
    const n = (m.name.match(/(\d+)/) || [])[1];
    const pick = rx => all.find(x => rx.test(x.name) && (x.name.match(/(\d+)\s*$/) || [])[1] === n) || null;
    const hop = pick(/^hopper empty/i),
      wait = pick(/waiting for shakeout/i);
    const H = rptHist(rptLampTag(m.l));
    if (H.length < 2) return;
    const t0 = H[0].t,
      t1 = H[H.length - 1].t,
      step = Math.max(10000, (t1 - t0) / 3000);
    const fd = rptStepper(H),
      fh = hop && rptStepper(rptHist(rptLampTag(hop.l))),
      fw = wait && rptStepper(rptHist(rptLampTag(wait.l)));
    const r = { n, name: m.name, l: m.l, run: 0, nosand: 0, waitso: 0, other: 0, nod: 0, segs: [] };
    let last = null;
    for (let t = t0; t < t1; t += step) {
      const d = rptOnAt(fd, t);
      let s;
      if (d == null) s = 'nod';
      else if (d) s = 'run';
      else if (rptOnAt(fh, t)) s = 'nosand';
      else if (rptOnAt(fw, t)) s = 'waitso';
      else s = 'other';
      r[s] += step / 60000;
      if (last === s) r.segs[r.segs.length - 1].f += step;
      else r.segs.push({ s, f: step });
      last = s;
    }
    const tot = r.segs.reduce((a, x) => a + x.f, 0) || 1;
    r.segs.forEach(x => (x.f /= tot));
    r.lost = r.nosand + r.waitso + r.other;
    r.util = r.run / Math.max(0.001, r.run + r.lost);
    r.moulds = T.rate ? (r.lost * T.rate) / 60 : null;
    r.hasHop = !!hop;
    r.hasWait = !!wait;
    lines.push(r);
  });
  const sum = k => lines.reduce((a, r) => a + r[k], 0);
  const S = { lines, run: sum('run'), nosand: sum('nosand'), waitso: sum('waitso'), other: sum('other'), nod: sum('nod') };
  S.lost = S.nosand + S.waitso + S.other;
  S.util = lines.length ? S.run / Math.max(0.001, S.run + S.lost) : null;
  S.moulds = T.rate ? (S.lost * T.rate) / 60 : null;
  S.money = S.moulds != null && T.value ? S.moulds * T.value : null;
  const causes = [
    ['nosand', 'No sand (hopper empty)'],
    ['waitso', 'Waiting for shakeout'],
    ['other', 'Other stops (breakdown, change-over…)'],
  ].map(([k, l]) => ({ k, l, min: S[k] }));
  S.causes = causes.sort((a, b) => b.min - a.min);
  return S;
}
const RPT_MC = { run: '#16a34a', nosand: '#d97706', waitso: '#7c3aed', other: '#dc2626', nod: '#94a3b8' };
const rptMoulds = n => (n == null ? '—' : Math.round(n).toLocaleString('en-IN'));
const rptRs = n => (n == null ? '' : '₹' + Math.round(n).toLocaleString('en-IN'));

/* ---------- sand quality ---------- */
function rptSand(sel) {
  const Z = sel || rptAreas();
  const P = Z.flatMap(z => rptParams(z).map(p => Object.assign(p, { zname: rptAreaName(z) })));
  const items = [];
  P.forEach(p => {
    const k = rptSandKey(p.id);
    if (!k) return;
    const [lo, hi] = rptLimOf(p.id),
      v = rptHist(p.id)
        .map(x => +x.v)
        .filter(isFinite);
    if (!v.length) return;
    const avg = v.reduce((a, b) => a + b, 0) / v.length,
      sd = v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - avg) ** 2, 0) / (v.length - 1)) : 0;
    const hasLim = lo != null || hi != null,
      inn = hasLim ? v.filter(x => (lo == null || x >= lo) && (hi == null || x <= hi)).length / v.length : null;
    let cpk = null;
    if (sd > 0 && hasLim) cpk = Math.min(hi != null ? (hi - avg) / (3 * sd) : Infinity, lo != null ? (avg - lo) / (3 * sd) : Infinity);
    const st = !hasLim ? ['No limit set', 'gry'] : inn >= 0.97 && (cpk == null || cpk >= 1.0) ? ['Steady, on target', 'grn'] : inn >= 0.9 ? ['Near the limit', 'amb'] : ['Often out of limit', 'red'];
    items.push({ id: p.id, k, label: RPT_SANDLBL[k], where: p.owner, zname: p.zname, unit: p.unit, avg, sd, min: p.min, max: p.max, lo, hi, inn, cpk, st });
  });
  const lim = items.filter(i => i.inn != null),
    onTarget = lim.length ? lim.reduce((a, i) => a + i.inn, 0) / lim.length : null,
    worst = lim.slice().sort((a, b) => a.inn - b.inn)[0] || null;
  /* hot return sand vs final compactability */
  let hot = null;
  const tI = items.find(i => i.k === 'outtemp'),
    cI = items.find(i => i.k === 'final');
  if (tI && cI && tI.hi != null) {
    const ft = rptStepper(rptHist(tI.id)),
      C = rptHist(cI.id).filter(x => isFinite(+x.v));
    const a = [],
      b = [];
    C.forEach(x => {
      const tv = +ft(x.t);
      if (!isFinite(tv)) return;
      (tv > tI.hi ? a : b).push(+x.v);
    });
    if (a.length >= 5 && b.length >= 5) {
      const av = X => X.reduce((s, y) => s + y, 0) / X.length,
        out = X => X.filter(y => (cI.lo != null && y < cI.lo) || (cI.hi != null && y > cI.hi)).length / X.length;
      hot = { lim: tI.hi, unit: tI.unit, share: a.length / (a.length + b.length), hotAvg: av(a), okAvg: av(b), hotOut: out(a), okOut: out(b), cunit: cI.unit };
    }
  }
  return { items, onTarget, worst, hot };
}
/* ---------- sand plant and additions ---------- */
function rptAdditions(sel) {
  const Z = sel || rptAreas();
  const P = Z.flatMap(z => rptParams(z));
  const by = rx => P.find(p => rx.test(String(REG[p.id]?.short || p.name)));
  const bt = by(/^batches today/i);
  let batches = null;
  if (bt) {
    const H = rptHist(bt.id)
      .map(x => +x.v)
      .filter(isFinite);
    let n = 0;
    for (let i = 1; i < H.length; i++) {
      const d = H[i] - H[i - 1];
      if (d > 0 && d < 50) n += d;
    }
    batches = n >= 1 ? Math.round(n) : null;
  }
  const row = (rx, label) => {
    const p = by(rx);
    return p ? { label, avg: p.avg, unit: p.unit, min: p.min, max: p.max, tot: batches ? p.avg * batches : null } : null;
  };
  const cyc = by(/^batch cycle/i);
  const mul = rptMachines(null).find(m => m.kind === 'run' && /mueller|muller|mixer/i.test(m.name));
  return {
    batches,
    cycle: cyc ? cyc.avg : null,
    muller: mul ? mul.st.on / Math.max(0.0001, 1 - mul.st.nod) : null,
    rows: [row(/^bento weight/i, 'Bentonite'), row(/^new sand weight/i, 'New sand'), row(/^total water/i, 'Water')].filter(Boolean),
  };
}

/* ---------- findings that come from these ---------- */
function rptValueFindings(sel, F, A) {
  const MO = rptMould(sel),
    SQ = rptSand(sel),
    AD = rptAdditions(sel);
  if (MO.lines.length && MO.lost > 0.5) {
    const c = MO.causes.filter(x => x.min > 0.5);
    F.unshift({
      k: 'loss',
      t: `Moulding lines lost ${rptDur(MO.lost)}${MO.moulds != null ? ` ≈ ${rptMoulds(MO.moulds)} moulds${MO.money ? ` (${rptRs(MO.money)})` : ''}` : ''}: ${c.map(x => `${x.l.split(' (')[0].toLowerCase()} ${rptDur(x.min)}`).join(', ')}.`,
    });
    const top = MO.causes[0];
    if (top.k === 'nosand' && top.min > 1)
      A.unshift({ who: 'Sand plant', t: `Hoppers ran empty while lines stood for ${rptDur(top.min)} — check the Muller batch cycle${AD.cycle ? ` (average ${rptN(AD.cycle)} min)` : ''} and the hopper filling order on P-19.` });
    if (top.k === 'waitso' && top.min > 1) A.unshift({ who: 'Shakeout', t: `Lines waited ${rptDur(top.min)} for shakeout — check the shakeouts and the return belts behind them.` });
    if (top.k === 'other' && top.min > 1) A.unshift({ who: 'Maintenance', t: `${rptDur(top.min)} of line stops had no sand or shakeout reason — log the cause of each moulding stop so it can be fixed.` });
  }
  if (SQ.worst && SQ.worst.inn < 0.95)
    F.splice(1, 0, { k: 'qual', t: `Sand was on target ${rptPct(SQ.onTarget)} of the time. Weakest: ${SQ.worst.label} (${SQ.worst.where}) on target only ${rptPct(SQ.worst.inn)}, average ${rptN(SQ.worst.avg)} ${SQ.worst.unit}.` });
  if (SQ.hot && SQ.hot.share > 0.02 && Math.abs(SQ.hot.hotAvg - SQ.hot.okAvg) > 0.3) {
    F.splice(2, 0, {
      k: 'qual',
      t: `When return sand was above ${rptN(SQ.hot.lim)} ${SQ.hot.unit} (${rptPct(SQ.hot.share)} of the time), final compactability averaged ${rptN(SQ.hot.hotAvg)}% against ${rptN(SQ.hot.okAvg)}% and was out of limit ${rptPct(SQ.hot.hotOut)} of that time against ${rptPct(SQ.hot.okOut)}.`,
    });
    A.push({ who: 'Sand engineer', t: `Hot return sand is moving compactability — check cooler water addition and the cooling fans before adjusting the Muller water.` });
  }
  return { MO, SQ, AD };
}

/* ---------- pages ---------- */
function rptPerfHead(MO, I) {
  if (MO.lines.length)
    return `Moulding lines ran ${rptPct(MO.util)} of the time. ${rptDur(MO.lost)} of moulding was lost${MO.moulds != null ? ` ≈ ${rptMoulds(MO.moulds)} moulds${MO.money ? ` (${rptRs(MO.money)})` : ''}` : ''}${MO.lost > 0.5 ? ` — biggest cause: ${MO.causes[0].l.split(' (')[0].toLowerCase()} (${rptDur(MO.causes[0].min)})` : ''}.`;
  return I.pareto.length ? `Plant availability ${rptPct(I.avTot)} — ${rptDur(I.lostTot)} of machine time lost.` : `Plant availability ${rptPct(I.avTot)}.`;
}
function rptMouldTable(MO, T) {
  if (!MO.lines.length) return '<div class="rq-note">No moulding line running signals (lamps named “Disa 1”, “Disa 2” …) in this layout.</div>';
  const td = (m, r) => `<td class="rq-mono">${m > 0.05 ? rptDur(m) : '—'}</td>`;
  return `<div class="rq-mlegend">${[['run', 'Running'], ['nosand', 'No sand'], ['waitso', 'Waiting for shakeout'], ['other', 'Other stops'], ['nod', 'No data']].map(([k, l]) => `<span><i style="background:${RPT_MC[k]}"></i>${l}</span>`).join('')}</div>
 ${MO.lines.map(r => `<button class="rq-mline" data-eq="${r.l.id}"><b>${esc(r.name)}</b><div class="rq-bar">${r.segs.map(s => `<i style="flex:${s.f.toFixed(4)} 1 0;background:${RPT_MC[s.s]}"></i>`).join('')}</div><span class="rq-mono">${rptPct(r.util)}</span></button>`).join('')}
 <div class="rq-tw" style="margin-top:10px"><table><thead><tr><th>Line</th><th>Ran</th><th>No sand</th><th>Waiting for shakeout</th><th>Other stops</th><th>Moulding lost</th><th>Moulds lost${T.rate ? '' : ' *'}</th></tr></thead><tbody>${MO.lines
   .map(r => `<tr><td><b>${esc(r.name)}</b></td>${td(r.run)}${td(r.nosand)}${td(r.waitso)}${td(r.other)}<td class="rq-mono"><b>${rptDur(r.lost)}</b></td><td class="rq-mono">${rptMoulds(r.moulds)}</td></tr>`)
   .join('')}<tr class="rq-tot"><td>All lines</td>${td(MO.run)}${td(MO.nosand)}${td(MO.waitso)}${td(MO.other)}<td class="rq-mono"><b>${rptDur(MO.lost)}</b></td><td class="rq-mono"><b>${rptMoulds(MO.moulds)}</b>${MO.money ? ` <small>${rptRs(MO.money)}</small>` : ''}</td></tr></tbody></table></div>
 ${T.rate ? `<div class="rq-note">Moulds lost = moulding time lost × ${rptMoulds(T.rate)} moulds per hour per line${T.value ? ` · value ${rptRs(T.value)} per mould` : ''}. Change these in My reports → Targets.</div>` : '<div class="rq-note">* Set the moulding rate in My reports → Targets to turn lost time into lost moulds (and money).</div>'}`;
}
function rptSandTable(SQ, n) {
  if (!SQ.items.length) return '<div class="rq-note">No sand readings (moisture, compactability, GCS, sand temperature) in this layout.</div>';
  return `<div class="rq-tw"><table><thead><tr><th>Sand property</th><th>Where</th><th>Avg</th><th>Range</th><th>Limit</th><th>On target</th><th>Consistency (Cpk)</th><th></th></tr></thead><tbody>${SQ.items
    .slice()
    .sort((a, b) => (a.inn ?? 2) - (b.inn ?? 2))
    .slice(0, n || 99)
    .map(
      i => `<tr><td><b>${esc(i.label)}</b> <small>${esc(i.unit)}</small></td><td>${esc(i.where)}</td><td class="rq-mono">${rptN(i.avg)}</td><td class="rq-mono">${rptN(i.min)} – ${rptN(i.max)}</td><td>${i.lo != null && i.hi != null ? `${rptN(i.lo)} – ${rptN(i.hi)}` : i.hi != null ? `≤ ${rptN(i.hi)}` : i.lo != null ? `≥ ${rptN(i.lo)}` : '—'}</td>
 <td>${i.inn == null ? '—' : `<div class="rq-ont"><div><i class="${i.st[1]}" style="width:${(i.inn * 100).toFixed(1)}%"></i></div><span class="rq-mono">${rptPct(i.inn)}</span></div>`}</td><td class="rq-mono">${i.cpk == null || !isFinite(i.cpk) ? '—' : i.cpk.toFixed(2)}</td><td>${rptPill(i.st[0], i.st[1])}</td></tr>`
    )
    .join('')}</tbody></table></div>`;
}
function rptAddHtml(AD) {
  const rows = AD.rows.map(r => `<tr><td>${esc(r.label)}</td><td class="rq-mono">${rptN(r.avg)} ${esc(r.unit)}</td><td class="rq-mono">${rptN(r.min)} – ${rptN(r.max)}</td><td class="rq-mono">${r.tot != null ? (r.tot >= 1000 && /kg/i.test(r.unit) ? rptN(r.tot / 1000) + ' t' : rptN(r.tot) + ' ' + esc(r.unit)) : '—'}</td></tr>`).join('');
  return `<div class="rq-kpis k3">${rptKpi('Batches', AD.batches == null ? '—' : String(AD.batches), 'made in the period')}${rptKpi('Batch cycle', AD.cycle == null ? '—' : rptN(AD.cycle) + ' min', 'average')}${rptKpi('Muller running', rptPct(AD.muller), 'of the period', 'blu')}</div>
 ${rows ? `<div class="rq-tw" style="margin-top:10px"><table><thead><tr><th>Addition</th><th>Per batch (avg)</th><th>Range</th><th>Total in period</th></tr></thead><tbody>${rows}</tbody></table></div><div class="rq-note">Per-batch values are the average of each reading; totals = average × batches.</div>` : ''}`;
}
function rptPerfPage() {
  const I = rptInsights(),
    T = rptTargets(),
    MO = I.MO,
    SQ = I.SQ,
    AD = I.AD,
    crit = I.AL.filter(a => a.sev >= 3).length;
  return `<section class="rq-card rq-hero"><div class="rq-hl">${esc(rptPerfHead(MO, I))}</div>
 <div class="rq-kpis">${rptKpi('Moulding lines ran', rptPct(MO.util), MO.lines.length ? `${MO.lines.length} lines` : 'no line signals', 'blu')}
 ${rptKpi('Moulding time lost', MO.lines.length ? rptDur(MO.lost) : '—', MO.lost > 0.5 ? `most: ${MO.causes[0].l.split(' (')[0].toLowerCase()}` : '', 'red')}
 ${rptKpi('Moulds lost (estimate)', T.rate ? rptMoulds(MO.moulds) : 'Set rate', T.rate ? (MO.money ? rptRs(MO.money) : `at ${rptMoulds(T.rate)} moulds/h`) : 'My reports → Targets', 'red')}
 ${rptKpi('Sand on target', rptPct(SQ.onTarget), SQ.worst ? `weakest: ${SQ.worst.label.split(' (')[0]}` : '', SQ.onTarget != null && SQ.onTarget < 0.95 ? 'amb' : 'blu')}
 ${rptKpi('Sand plant (Muller) ran', rptPct(AD.muller), AD.batches ? `${AD.batches} batches` : '')}
 ${rptKpi('Alarms', String(I.AL.length), `${crit} critical`, crit ? 'red' : '')}</div></section>
 <section class="rq-card"><h4>Why the moulding lines stopped <small>worked out minute by minute from the line, hopper and shakeout signals</small></h4>${rptMouldTable(MO, T)}</section>
 <section class="rq-card rq-hero"><div class="rq-row"><div class="rq-grow"><h4>Key findings</h4><ul class="rq-find">${rptFindingsHtml(I)}</ul></div><div class="rq-side"><h4>What to do next</h4><ol class="rq-act">${rptActionsHtml(I)}</ol></div></div></section>
 <div class="rq-row"><section class="rq-card rq-grow"><h4>Sand quality at a glance <small><button class="rq-lnk" data-tab="sand">Open the sand quality report →</button></small></h4>${rptSandTable(SQ, 6)}</section>
 <section class="rq-card rq-side"><h4>Sand plant &amp; additions</h4>${rptAddHtml(AD)}</section></div>`;
}
function rptSandPage() {
  const SQ = rptSand(),
    AD = rptAdditions(),
    h = SQ.hot;
  return `<section class="rq-card rq-hero"><div class="rq-hl">${esc(
    SQ.onTarget == null ? 'Set sand limits in My reports → Targets to see how often the sand was on target.' : `Sand was on target ${rptPct(SQ.onTarget)} of the time${SQ.worst && SQ.worst.inn < 0.97 ? `. Weakest: ${SQ.worst.label} at ${SQ.worst.where} — on target ${rptPct(SQ.worst.inn)}` : ' — every property inside its limits'}.`
  )}</div>
 <div class="rq-kpis">${rptKpi('Sand on target', rptPct(SQ.onTarget), 'average of all sand readings with limits', 'blu')}${rptKpi('Properties watched', String(SQ.items.length), `${SQ.items.filter(i => i.st[1] === 'red').length} often out of limit`, SQ.items.some(i => i.st[1] === 'red') ? 'red' : '')}${rptKpi('Hot return sand', h ? rptPct(h.share) : '—', h ? `of the time above ${rptN(h.lim)} ${h.unit}` : 'needs outlet temp + final compactability', h && h.share > 0.05 ? 'amb' : '')}${rptKpi('Batches', AD.batches == null ? '—' : String(AD.batches), AD.cycle ? `cycle ${rptN(AD.cycle)} min` : '')}</div></section>
 <section class="rq-card"><h4>Every sand property against its limit <small>Cpk ≥ 1.33 = steady and well inside the limits · below 1.0 = will go out of limit</small></h4>${rptSandTable(SQ)}</section>
 <div class="rq-row"><section class="rq-card rq-grow"><h4>Does hot return sand hurt compactability?</h4>${
   h
     ? `<div class="rq-cmp"><div><span>Return sand above ${rptN(h.lim)} ${esc(h.unit)}</span><b class="rq-mono">${rptN(h.hotAvg)}%</b><small>final compactability avg · out of limit ${rptPct(h.hotOut)}</small><em>${rptPct(h.share)} of the time</em></div>
 <div><span>Return sand at or below ${rptN(h.lim)} ${esc(h.unit)}</span><b class="rq-mono">${rptN(h.okAvg)}%</b><small>final compactability avg · out of limit ${rptPct(h.okOut)}</small><em>${rptPct(1 - h.share)} of the time</em></div></div>
 <div class="rq-note">${Math.abs(h.hotAvg - h.okAvg) > 0.3 ? `Hot sand moved compactability by ${rptN(Math.abs(h.hotAvg - h.okAvg))} points. Keep the cooler outlet below ${rptN(h.lim)} ${esc(h.unit)} before changing the water set point.` : 'No clear effect in this period.'}</div>`
     : '<div class="rq-note">Needs the cooler outlet temperature (with a limit) and the Muller final compactability in the layout.</div>'
 }</section><section class="rq-card rq-side"><h4>Sand plant &amp; additions</h4>${rptAddHtml(AD)}</section></div>`;
}
function rptTargetsHtml() {
  const T = rptTargets();
  return `<section class="rq-card rq-shifts"><h4>Targets <small>used to turn signals into moulds, money and “on target”</small></h4>
 <div class="rq-shr"><label>Foundry name <input class="rq-in t" id="rtFdy" value="${esc(T.foundry || '')}" placeholder="e.g. Munjal Kiriu" style="width:200px"></label><label>Line <input class="rq-in t" id="rtLine" value="${esc(T.line || '')}" placeholder="e.g. Disa 231Y" style="width:160px"></label><label>Target running % <input class="rq-in t" type="number" id="rtUtil" value="${T.util ?? 95}" style="width:80px"></label></div>
 <div class="rq-shr"><label>Moulding rate per line <input class="rq-in t" type="number" min="0" id="rtRate" value="${T.rate ?? ''}" placeholder="e.g. 300" style="width:110px"> moulds / hour</label></div>
 <div class="rq-shr"><label>Value of one mould <input class="rq-in t" type="number" min="0" id="rtVal" value="${T.value ?? ''}" placeholder="optional" style="width:110px"> ₹</label></div>
 <div class="rq-tw"><table><thead><tr><th>Sand property</th><th>Low limit</th><th>High limit</th></tr></thead><tbody>${Object.keys(RPT_SANDLBL)
   .map(k => `<tr><td>${esc(RPT_SANDLBL[k])}</td><td><input class="rq-in t" type="number" step="any" data-lim="${k}" data-i="0" value="${T.lim[k][0] ?? ''}" style="width:90px" aria-label="${esc(RPT_SANDLBL[k])} low"></td><td><input class="rq-in t" type="number" step="any" data-lim="${k}" data-i="1" value="${T.lim[k][1] ?? ''}" style="width:90px" aria-label="${esc(RPT_SANDLBL[k])} high"></td></tr>`)
   .join('')}</tbody></table></div><div class="rq-note">Starting limits are typical green-sand values — replace them with your plant's own. Empty = no limit.</div></section>`;
}
function rptWireTargets() {
  const T = rptTargets();
  const num = v => (v === '' || v == null || !isFinite(+v) ? null : +v);
  $('#rtFdy') && ($('#rtFdy').onchange = e => ((T.foundry = e.target.value.trim()), save()));
  $('#rtLine') && ($('#rtLine').onchange = e => ((T.line = e.target.value.trim()), save()));
  $('#rtUtil') && ($('#rtUtil').onchange = e => ((T.util = num(e.target.value)), save()));
  $('#rtRate') && ($('#rtRate').onchange = e => ((T.rate = num(e.target.value)), save()));
  $('#rtVal') && ($('#rtVal').onchange = e => ((T.value = num(e.target.value)), save()));
  $$('#rptW [data-lim]').forEach(i => (i.onchange = () => ((T.lim[i.dataset.lim][+i.dataset.i] = num(i.value)), save())));
}
