/*! SandMan Process Flowsheet — 27f-comp-limits.js
 *  v9.83 Item 5 — component-wise spec limits.
 *  An equipment (a DISA line, a pouring unit …) can keep Min / Max (and alarm) limits per component:
 *  b.props.compLim = { tag: <tag that gives the running component>, parts: { <part>: { <tagId>: {lo, hi, ll, hh} } } }.
 *  While a part runs, its limits are used for that equipment's readings: card colours, alerts, the parameter counters,
 *  score cards and the control chart. A part with no limits entered uses the line limits (fallback).
 *  The line limits stay what is saved and edited: part limits are applied only while the screen is worked out. */
function clPartOf(cfg) {
  if (!cfg || !cfg.tag || !REG[cfg.tag]) return null;
  const t = REG[cfg.tag],
    v = tagIsText(t) ? tagTxt(cfg.tag) : val(cfg.tag);
  if (v == null) return null;
  const s = String(tagIsText(t) ? v : fmtN(v, t.d || 0)).trim();
  return s && s !== '—' ? s : null;
}
function clIndex() {
  const ix = {};
  DOC.blocks.forEach(b => {
    const c = b.props && b.props.compLim;
    if (!c || !c.parts) return;
    const part = clPartOf(c),
      P = part && c.parts[part];
    if (!P) return;
    for (const id in P) {
      const L = P[id];
      if (REG[id] && L && ['lo', 'hi', 'll', 'hh'].some(k => L[k] != null && L[k] !== '')) ix[id] = { L, part, b };
    }
  });
  return ix;
}
let CL_DEPTH = 0;
function clWith(fn) {
  return function () {
    if (CL_DEPTH) return fn.apply(this, arguments);
    const ix = clIndex(),
      ids = Object.keys(ix);
    if (!ids.length) return fn.apply(this, arguments);
    CL_DEPTH++;
    const keep = ids.map(id => {
      const t = REG[id],
        o = { lo: t.lo, hi: t.hi, ll: t.ll, hh: t.hh, min: t.min, max: t.max };
      const L = ix[id].L,
        n = k => (L[k] == null || L[k] === '' ? undefined : +L[k]);
      /* a part that sets only Min / Max keeps the line's gap to its alarm limits (LL below Min, HH above Max) */
      if (n('lo') !== undefined) {
        t.ll = n('ll') !== undefined ? n('ll') : o.ll != null && o.lo != null ? n('lo') - (o.lo - o.ll) : o.ll;
        (t.lo = n('lo')), (t.min = n('lo'));
      } else if (n('ll') !== undefined) t.ll = n('ll');
      if (n('hi') !== undefined) {
        t.hh = n('hh') !== undefined ? n('hh') : o.hh != null && o.hi != null ? n('hi') + (o.hh - o.hi) : o.hh;
        (t.hi = n('hi')), (t.max = n('hi'));
      } else if (n('hh') !== undefined) t.hh = n('hh');
      return [t, o];
    });
    try {
      return fn.apply(this, arguments);
    } finally {
      keep.forEach(([t, o]) => Object.assign(t, o));
      CL_DEPTH--;
    }
  };
}
tagSev = clWith(tagSev);
evalAlerts = clWith(evalAlerts);
liveCanvas = clWith(liveCanvas);
renderCanvas = clWith(renderCanvas);
drawTrend = clWith(drawTrend);
openTrend = clWith(openTrend);
pmCount = clWith(pmCount);
kpiTileSVG = clWith(kpiTileSVG);
/* the control chart says which limits it uses */
{
  const _ot = openTrend;
  openTrend = function (id) {
    const r = _ot.apply(this, arguments);
    try {
      const a = clIndex()[id],
        sp = document.querySelector('#mbox .cc-spec');
      if (a && sp && !sp.querySelector('.cl-chip')) sp.insertAdjacentHTML('afterbegin', `<span class="chip cl-chip" title="Limits of the component now running on ${esc(a.b.name)}">Component ${esc(a.part)}</span>`);
    } catch (e) {}
    return r;
  };
}

/* ---------- Properties › Equipment › Component limits ---------- */
let CL_SEL = {}; // part shown in the editor, per equipment
function clSection(b) {
  const c = b.props.compLim || {},
    nums = b.tags.map(t => t.id).filter(id => REG[id] && !tagIsText(REG[id])),
    texts = Object.keys(REG).filter(id => tagIsText(REG[id]) || /part|component|pattern/i.test(id + ' ' + (REG[id].short || '') + ' ' + (REG[id].desc || '')));
  const run = clPartOf(c),
    parts = [...new Set([...Object.keys(c.parts || {}), ...(run ? [run] : [])])].sort();
  const sel = CL_SEL[b.id] && parts.includes(CL_SEL[b.id]) ? CL_SEL[b.id] : run || parts[0] || '';
  const P = (c.parts || {})[sel] || {};
  const f = (id, k) => (P[id] && P[id][k] != null ? esc(P[id][k]) : '');
  const lim = t => (t.lo != null || t.hi != null ? `${t.lo != null ? fmtN(t.lo, t.d) : '…'} – ${t.hi != null ? fmtN(t.hi, t.d) : '…'}` : '—');
  const nset = Object.values(c.parts || {}).filter(p => Object.keys(p).length).length;
  return `<details class="ix-sec cl" id="clSec" ${CL_SEL._open === b.id ? 'open' : ''}><summary><h4>Component limits <span class="ix-sum">${nset ? `${nset} part${nset > 1 ? 's' : ''}` : 'line limits only'}${run ? ` · running ${esc(run)}` : ''}</span></h4></summary>
  <div class="fld"><label>Running component comes from</label><select id="clTag"><option value="">Choose the tag…</option>${texts.map(id => `<option value="${esc(id)}" ${c.tag === id ? 'selected' : ''}>${esc(REG[id].short || REG[id].desc || id)} — ${esc(id)}</option>`).join('')}</select></div>
  ${c.tag ? `<div class="cl-now">Running now: <b>${run ? esc(run) : 'no value'}</b>${run && (c.parts || {})[run] && Object.keys(c.parts[run]).length ? ' — its limits are in use' : run ? ' — no limits for it yet, line limits in use' : ''}</div>
  <div class="cl-pick"><label>Part</label><select id="clPart">${parts.map(p => `<option ${p === sel ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select><button type="button" class="sb" id="clAdd">＋ Part</button>${sel && (c.parts || {})[sel] ? `<button type="button" class="sb" id="clDel" title="Delete this part's limits">Delete</button>` : ''}</div>
  ${sel ? `<div class="cl-cap">Limits for <b>${esc(sel)}</b></div><table class="cl-t"><colgroup><col><col style="width:88px"><col style="width:52px"><col style="width:52px"></colgroup><thead><tr><th>Reading</th><th>Line</th><th>Min</th><th>Max</th></tr></thead><tbody>${nums
    .map(id => {
      const t = REG[id];
      return `<tr><td>${esc(t.short || t.desc || id)}<small>${esc(t.unit || '')}</small></td><td class="mono">${lim(t)}</td><td><input type="number" step="any" data-cl="${esc(id)}|lo" value="${f(id, 'lo')}" placeholder="line"></td><td><input type="number" step="any" data-cl="${esc(id)}|hi" value="${f(id, 'hi')}" placeholder="line"></td></tr>`;
    })
    .join('')}</tbody></table><p class="lc2-note">Blank = use the line limit. When <b>${esc(sel)}</b> runs, these limits colour the cards, raise the alerts and draw the control chart.</p>` : '<p class="lc2-note">Add the parts this equipment makes, then their limits.</p>'}` : '<p class="lc2-note">Pick the tag that tells which component is running (for example the Part tag of the DISA line).</p>'}
  </details>`;
}
{
  const _rp = renderProps;
  renderProps = function () {
    _rp();
    try {
      const b = SEL && SEL.t === 'b' ? B(SEL.id) : null;
      if (!b || PTAB !== 'eq' || RP || !EQ[b.type] || EQ[b.type].widget || !b.tags.some(t => REG[t.id] && !tagIsText(REG[t.id]))) return;
      const P = $('#props');
      if (P.querySelector('#clSec')) return;
      const at = [...P.querySelectorAll('.ix-sec')].find(s => /Readings/.test(s.querySelector('h4')?.textContent || ''));
      at ? at.insertAdjacentHTML('afterend', clSection(b)) : P.insertAdjacentHTML('beforeend', clSection(b));
      const S = P.querySelector('#clSec'),
        cfg = () => (b.props.compLim = b.props.compLim || { tag: null, parts: {} }),
        redo = () => {
          CL_SEL._open = b.id;
          changed();
          renderProps();
        };
      S.addEventListener('toggle', () => (CL_SEL._open = S.open ? b.id : null));
      S.querySelector('#clTag').onchange = e => {
        pushUndo();
        cfg().tag = e.target.value || null;
        redo();
      };
      const ps = S.querySelector('#clPart');
      if (ps) ps.onchange = () => ((CL_SEL[b.id] = ps.value), redo());
      const add = S.querySelector('#clAdd');
      if (add)
        add.onclick = () => {
          const n = (prompt('Part / component number') || '').trim();
          if (!n) return;
          pushUndo();
          cfg().parts[n] = cfg().parts[n] || {};
          CL_SEL[b.id] = n;
          redo();
        };
      const del = S.querySelector('#clDel');
      if (del)
        del.onclick = () => {
          pushUndo();
          delete cfg().parts[ps.value];
          redo();
        };
      S.querySelectorAll('[data-cl]').forEach(
        i =>
          (i.onchange = () => {
            const [id, k] = [i.dataset.cl.slice(0, i.dataset.cl.lastIndexOf('|')), i.dataset.cl.slice(i.dataset.cl.lastIndexOf('|') + 1)];
            pushUndo();
            const part = ps.value,
              P = (cfg().parts[part] = cfg().parts[part] || {}),
              L = (P[id] = P[id] || {});
            if (i.value === '') delete L[k];
            else L[k] = +i.value;
            if (!Object.keys(L).length) delete P[id];
            CL_SEL[b.id] = part;
            redo();
          }),
      );
    } catch (e) {
      console.warn(e);
    }
  };
}
document.head.insertAdjacentHTML(
  'beforeend',
  `<style id="clCss">
.cl summary{cursor:pointer;list-style:none}.cl summary::-webkit-details-marker{display:none}
.cl summary h4::before{content:'▸ ';color:var(--muted,#5b6b7b)}.cl[open] summary h4::before{content:'▾ '}
.cl .fld select{width:100%;box-sizing:border-box}
.cl-now{font-size:12.5px;padding:6px 8px;border-radius:6px;background:var(--bg2,#f1f5f9);margin:6px 0}
.cl-pick{display:flex;gap:6px;align-items:center;margin:6px 0}.cl-pick label{font-size:12px;color:var(--muted,#5b6b7b)}.cl-pick select{flex:1}
.cl-t{width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed}.cl-t td:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cl-t td.mono{font-size:11px;white-space:nowrap}.cl-cap{font-size:12px;margin:8px 0 2px}
.cl-t th{font-weight:600;color:var(--muted,#5b6b7b);text-align:left;padding:4px 3px;border-bottom:1px solid var(--line,#e3e8ec)}
.cl-t td{padding:3px;border-bottom:1px solid var(--line,#eef2f5)}.cl-t td small{color:var(--muted,#5b6b7b);margin-left:4px}
.cl-t input{width:100%;box-sizing:border-box}
.cl-chip{background:#eef4ff;color:#1f3b63;border:1px solid #c7d7f5}
</style>`,
);
