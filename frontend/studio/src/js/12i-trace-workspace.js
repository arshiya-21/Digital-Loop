/*! SandMan Digital Loop Studio — 12i-trace-workspace.js
 *  v9.44 — Traceability workspace (design "1 · Traceability workspace"), data only.
 *    · The Traceability button opens the workspace straight away (the shift replay); "Search…" in the bar opens the
 *      search screen (12h) for a day / component / defect.
 *    · Shift totals strip over the loop: castings made, defects, incidents, alarms, moulding stopped.
 *    · Summary tab lists EVERY incident of the shift with facts only — where, when, how the affected readings moved
 *      (before → peak, against the limit), moulds made in that time and their defects next to the shift average.
 *      No "at risk" judgement: the user analyses and decides.
 *    · v9.48: no AI in traceability — the facts are shown as they are; people compare them and decide.
 *    · Find a casting by ID from the bar. */

/* ---------- facts ---------- */
function twReadingsFor(f) {
  const e = f.e,
    roles = e && e.inc && e.inc.fx ? Object.keys(e.inc.fx) : [];
  if (!roles.length) return [];
  const rows = [];
  Object.keys(REG).forEach(id => {
    const t = REG[id];
    if (t.text || !roles.includes(roleOf(id))) return;
    const owner = DOC.blocks.find(b => b.tags.some(x => x.id === id));
    if (!owner) return;
    let L = spec(t);
    const r = roleOf(id);
    if (L.min == null && L.max == null && typeof CP_ROLE_DEF !== 'undefined' && CP_ROLE_DEF[r]) L = Object.assign({}, L, { min: CP_ROLE_DEF[r][0], max: CP_ROLE_DEF[r][1], def: 1 });
    const before = TDATA.series(id, e.t - 40 * 60e3, e.t - 10 * 60e3, 10),
      during = TDATA.series(id, e.t, e.t2, 16);
    if (!before.length || !during.length) return;
    const b0 = before.reduce((a, p) => a + p.v, 0) / before.length,
      dir = e.inc.fx[r] < 0 ? -1 : 1,
      peak = dir < 0 ? Math.min(...during.map(p => p.v)) : Math.max(...during.map(p => p.v)),
      out = (L.min != null && peak < L.min) || (L.max != null && peak > L.max);
    rows.push({ id, name: t.desc || id, where: owner.name, unit: t.unit || '', d: t.d, before: b0, peak, dir, L, out, move: Math.abs(peak - b0) / (Math.abs(b0) || 1) });
  });
  return rows.sort((a, b) => b.out - a.out || b.move - a.move).slice(0, 5);
}
/* v9.46 — defects are not linked: a period is described by what was produced (production booking / schedule) */
function twProduced(a, b) {
  const runs = TDATA.runs(a, Math.min(b, RP ? RP.t1 : b)),
    by = {};
  let n = 0;
  runs.forEach(r => {
    n += r.moulds;
    const k = r.line.name;
    (by[k] = by[k] || []).push(`${compLabel(r.component)} (${r.moulds})`);
  });
  return { n, runs, by, comps: [...new Set(runs.map(r => r.component))] };
}
function twMoulds(a, b) {
  let n = 0,
    d = 0;
  const cz = {};
  (RP.mm || moldingMachines()).forEach(m =>
    moldsIn(m, a, Math.min(b, RP.t1)).forEach(x => {
      n++;
      if (x.defect) {
        d++;
        cz[x.cause] = (cz[x.cause] || 0) + 1;
      }
    }),
  );
  return { n, d, cz: Object.entries(cz).sort((x, y) => y[1] - x[1]) };
}
function twFacts(f) {
  if (f._facts) return f._facts;
  const F = { title: f.title, range: f.range, kind: f.kind };
  if (f.kind === 'inc') {
    const roles = f.e.inc && f.e.inc.fx ? Object.keys(f.e.inc.fx) : [];
    F.where = typeof trWhere === 'function' ? trWhere(roles) : [];
    F.readings = twReadingsFor(f);
    F.prod = twProduced(f.win[0], f.win[1]);
  } else if (f.kind === 'stop') {
    F.where = [B(f.blk)?.name].filter(Boolean);
    F.readings = [];
    F.detail = f.detail;
  }
  return (f._facts = F);
}
const twPct = (d, n) => (n ? ((100 * d) / n).toFixed(1) : '0.0');
function twShiftDefects() {
  const n = RP.tot.n,
    d = Math.round(RP.tot.n * RP.tot.rate);
  return { n, d, rate: RP.tot.rate * 100, base: RP.tot.base * 100 };
}

/* ---------- summary tab: every incident, facts only ---------- */
function twCard(f, i) {
  const F = twFacts(f),
    S = twShiftDefects();
  const where = (F.where || []).map(w => `<span class="tw-w">${esc(w)}</span>`).join('');
  const rd = (F.readings || [])
    .map(
      r =>
        `<div class="tw-r ${r.out ? 'out' : ''}"><span>${esc(r.name)} <small class="note">· ${esc(r.where)}</small></span><b class="mono">${fmtN(r.before, r.d)} → ${fmtN(r.peak, r.d)} ${esc(r.unit)}</b><small class="note">${r.L.min == null && r.L.max == null ? 'no alert set' : `limit ${cpSpecTxt({ num: true, min: r.L.min, max: r.L.max, d: r.d })}${r.L.def ? ' (starting)' : ''}`}</small></div>`,
    )
    .join('');
  const P = F.prod;
  const md = P
    ? P.n
      ? `<div class="tw-m"><span>Moulds made in this time</span><b>${P.n.toLocaleString()}</b>${Object.entries(P.by)
          .map(([l, c]) => `<span>${esc(l)}</span><b>${esc(c.join(', '))}</b>`)
          .join('')}</div>`
      : '<div class="note">No moulds made in this time yet.</div>'
    : `<div class="note" style="color:var(--text)">${f.detail || ''}</div>`;
  return `<div class="tw-card ${f.kind}"><div class="tw-h"><b>${esc(f.title)}</b><span class="mono note">${f.range}</span></div>${where ? `<div class="tw-ws">${where}</div>` : ''}${rd ? `<div class="tw-rs">${rd}</div>` : ''}${md}
<div class="fnd-a"><button class="sb" data-jt="${f.t}">Jump to start</button>${f.blk ? `<button class="sb" data-loc="${f.blk}" data-jt2="${f.t}">Show</button>` : ''}${(F.readings || []).find(r => r.id) ? `<button class="sb" data-twtr="${esc(F.readings.find(r => r.id).id)}">Trend</button>` : ''}</div></div>`;
}
const _rpPaneTW = rpPane;
rpPane = function (b) {
  if (RPT !== 'sum') return _rpPaneTW(b);
  const html = _rpPaneTW(b),
    cut = html.indexOf('<div class="sec"><h5>What happened this shift</h5>');
  let head = cut > 0 ? html.slice(0, cut) : html;
  // the totals now sit in the strip over the loop: drop the duplicate tiles
  const t0 = head.indexOf('<div class="sec"><div class="row2">'),
    t1 = head.indexOf('<div class="sec rp-now-box">');
  if (t0 >= 0 && t1 > t0) head = head.slice(0, t0) + head.slice(t1);
  const L = RP.find;
  return `${head}<div class="sec"><div class="tw-ih"><h5>Incidents this shift (${L.length})</h5></div><p class="note tw-hint">Facts only — readings and what was produced in each period. Compare them and decide.</p>${L.length ? L.map((f, i) => twCard(f, i)).join('') : '<div class="note">A quiet shift — no incidents or downtime.</div>'}</div>`;
};
const _bindRpPanelTW = bindRpPanel;
bindRpPanel = function () {
  _bindRpPanelTW.apply(this, arguments);
  $$('#rpPane [data-twtr]').forEach(b => (b.onclick = () => openTrend(b.dataset.twtr)));
};

/* ---------- totals strip over the loop ---------- */
function twStrip() {
  let el = $('#twStrip');
  if (!RP) {
    if (el) el.hidden = true;
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'twStrip';
    el.className = 'tw-strip';
    el.setAttribute('aria-label', 'Shift totals');
    $('#cwrap').appendChild(el);
  }
  el.hidden = false;
  const down = RP.stops.reduce((s, o) => s + o.iv.reduce((a, [x, y]) => a + (y - x), 0), 0),
    nal = RP.ev.filter(e => e.kind === 'alm').length,
    ninc = RP.find.length,
    P = twProduced(RP.t0, RP.t1),
    booked = P.runs.some(r => r.booking);
  const k = `${RP.sh.code}|${P.n}|${P.comps.length}|${ninc}|${nal}|${down}|${TW_COMP}`;
  if (el.dataset.k === k) return;
  el.dataset.k = k;
  el.innerHTML = `<div class="tw-k"><span>Moulds made</span><b>${P.n.toLocaleString()}</b><small>${esc(RP.sh.label)}</small></div>
<div class="tw-k"><span>Components run</span><b>${P.comps.length}</b><small>${booked ? 'from production booking' : 'simulated schedule'}</small></div>
<div class="tw-k"><span>Incidents</span><b>${ninc}</b><small>process deviations and stops</small></div>
<div class="tw-k"><span>Alarms raised</span><b>${nal}</b><small>this shift</small></div>
<div class="tw-k"><span>Moulding stopped</span><b>${fmtDur(down)}</b><small>${RP.stops.filter(o => o.iv.length).map(o => esc(o.m.name)).join(', ') || 'no stops'}</small></div>`;
}
setInterval(() => {
  try {
    twStrip();
  } catch (e) {}
}, 700);

/* ---------- bar: component chooser (default: all components of the shift) + Search… ---------- */
let TW_COMP = '',
  TW_COMPK = '';
function twCompFill() {
  const sel = $('#twComp');
  if (!sel || !RP) return;
  const runs = TDATA.runs(RP.t0, RP.t1),
    k = RP.sh.code + '|' + runs.length;
  if (k === TW_COMPK) return;
  TW_COMPK = k;
  const M = {};
  runs.forEach(r => {
    const o = (M[r.component] = M[r.component] || { n: 0, m: 0, lines: new Set() });
    o.n++;
    o.m += r.moulds;
    o.lines.add(r.line.name);
  });
  const L = Object.entries(M).sort((a, b) => (/^\d+$/.test(a[0]) && /^\d+$/.test(b[0]) ? +a[0] - +b[0] : a[0].localeCompare(b[0])));
  if (TW_COMP && !M[TW_COMP]) TW_COMP = '';
  sel.innerHTML =
    `<option value="">All components (${L.length})</option>` +
    L.map(([c, o]) => `<option value="${esc(c)}" ${c === TW_COMP ? 'selected' : ''}>${esc(compLabel(c))} · ${o.n} window${o.n > 1 ? 's' : ''} · ${o.m} moulds · ${esc([...o.lines].join(', '))}</option>`).join('');
}
function twCompPick(c) {
  TW_COMP = c;
  if (c && RP) {
    const r = TDATA.runs(RP.t0, RP.t1).find(x => x.component === c);
    if (r) rpSet(r.start);
  }
  if (typeof rpDraw === 'function') rpDraw();
  const el = $('#twStrip');
  if (el) el.dataset.k = '';
}
(() => {
  const top = $('#rbar .rp-top');
  if (!top || $('#twComp')) return;
  const box = document.createElement('div');
  box.className = 'tw-find';
  box.innerHTML = `<label class="tw-cl">Component<select id="twComp" aria-label="Component"><option value="">All components</option></select></label><button class="ib" id="twSearch" title="Search a day, shift or component">Search…</button>`;
  top.insertBefore(box, $('#rpExit'));
  $('#twComp').onchange = () => twCompPick($('#twComp').value);
  $('#twSearch').onclick = () => trOpen();
})();
setInterval(() => {
  try {
    if (RP) twCompFill();
    else if (TW_COMP || TW_COMPK) {
      TW_COMP = '';
      TW_COMPK = '';
    }
  } catch (e) {}
}, 600);
/* defects are not linked yet: no defect-rate spikes in the events, no Castings tab */
const _bri = buildReplayIndex;
buildReplayIndex = function () {
  _bri.apply(this, arguments);
  if (RP && RP.ev) RP.ev = RP.ev.filter(e => e.kind !== 'spike');
  TW_COMPK = '';
};
const _rpPanelTW = rpPanel;
rpPanel = function () {
  if (RPT === 'cast') RPT = 'sum';
  return _rpPanelTW.apply(this, arguments).replace(/<button data-rpt="cast"[^>]*>[^<]*<\/button>/, '');
};
/* the ribbon button opens the workspace directly (design 1); Search… opens the search screen */
$('#bReplay').onclick = () => (RP ? exitReplay() : enterReplay());
/* v10.4 — the shift-totals strip no longer covers the top of the drawing (loop title, header tiles): while it is shown,
   Fit / publish fit place the drawing in the space below it (same proportions, a little smaller). */
function twFitTop() {
  const s = document.getElementById('twStrip'),
    w = document.getElementById('cwrap');
  if (!s || s.hidden || !w || !s.offsetHeight) return 0;
  return Math.max(0, s.getBoundingClientRect().bottom - w.getBoundingClientRect().top + 8);
}
function twFitAdjust() {
  const ft = twFitTop();
  if (!ft) return;
  const r = document.getElementById('cwrap').getBoundingClientRect();
  if (r.height <= ft + 40) return;
  const s = (r.height - ft) / r.height,
    cx = r.width / 2;
  cancelAnimationFrame(VIEWANIM);
  Object.assign(VIEW, { k: VIEW.k * s, tx: cx + s * (VIEW.tx - cx), ty: ft + s * VIEW.ty });
  applyView();
}
{
  const fitPrev = fit;
  fit = function (mode, instant) {
    const ft = twFitTop();
    const r = fitPrev(mode, ft ? true : instant); // with the strip shown: fit at once, then make room
    if (ft && !PRESENT) twFitAdjust();
    return r;
  };
  if (typeof presentFit === 'function') {
    const pfPrev = presentFit;
    presentFit = function () {
      const r = pfPrev();
      twFitAdjust();
      return r;
    };
  }
  let shown = false;
  setInterval(() => {
    const now = !!twFitTop();
    if (now !== shown) {
      shown = now;
      try {
        fit(null, true);
      } catch (e) {}
    }
  }, 700);
}
