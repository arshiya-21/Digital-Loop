/*! SandMan Process Flowsheet — 27i-report-links.js
 *  v9.83 Item 8 — process reports (26e, hourly / daily / weekly per process) completed with:
 *   · the component being made on each line of the area (item 5),
 *   · the calculated field alerts and tickets of the period for the area's equipment (items 6, 7), with links back to
 *     Alert monitoring on screen (alert / ticket number in the PDF),
 *   · the customer logo (Image / Logo widget on the loop) on the report cover. */
function rlMembers(z) {
  return z ? afMembers(z).map(b => b.id) : DOC.blocks.map(b => b.id);
}
function rlHtml(A, f) {
  const W = rpWins(f),
    t0 = W.cur.t0,
    t1 = W.cur.t1,
    ids = new Set(rlMembers(A.z));
  let h = '';
  /* component being made */
  const comp = DOC.blocks.filter(b => ids.has(b.id) && b.props.compLim && b.props.compLim.tag).map(b => [b.name, clPartOf(b.props.compLim)]).filter(x => x[1]);
  if (comp.length) h += `<div class="rl-comp"><b>Component being made:</b> ${comp.map(([n, p]) => `${esc(n)} <b>${esc(p)}</b>`).join(' · ')} <span class="note">limits used for "in limit": the component's own where set, otherwise the line's</span></div>`;
  /* calculated field alerts and tickets of the period */
  const E = typeof engDoc === 'function' ? engDoc() : { log: [] },
    T = typeof tkDoc === 'function' ? tkDoc() : { list: [] };
  const al = E.log.filter(i => ids.has(i.equip) && i.start <= t1 && (i.cleared || Date.now()) >= t0);
  const tk = T.list.filter(t => ids.has(t.equip) && (t.created <= t1 && (t.status !== 'closed' || t.closedAt >= t0)));
  if (!al.length && !tk.length) return h + `<div class="note rl-none">No calculated field alerts or tickets for this process in the period.</div>`;
  const opened = tk.filter(t => t.created >= t0).length,
    closed = tk.filter(t => t.closedAt && t.closedAt >= t0 && t.closedAt <= t1).length;
  h += `<div><h3>Alerts and tickets</h3><div class="tiles">${rpTile('Calculated field alerts', String(al.length), al.length ? 'mid' : 'ok', `${al.filter(i => !i.closed).length} still open`)}${rpTile('Tickets opened', String(opened), opened ? 'mid' : 'ok', `${closed} closed in the period`)}${rpTile('Tickets open now', String(tk.filter(t => t.status !== 'closed').length), tk.some(t => t.status !== 'closed' && Date.now() > t.due) ? 'bad' : 'ok', `${tk.filter(t => t.status !== 'closed' && Date.now() > t.due).length} overdue`)}</div>`;
  if (al.length)
    h += `<div class="tw"><table><thead><tr><th>Started</th><th>Alert</th><th>Equipment</th><th>Severity</th><th>Status</th><th>Closing note</th></tr></thead><tbody>${al
      .slice(0, 12)
      .map(i => `<tr class="rl-a" data-rlal="1"><td>${emTime(i.start)}</td><td><b>${esc(i.name)}</b></td><td>${esc((B(i.equip) || {}).name || '')}</td><td>${ENG_SEVN[i.sev]}</td><td>${i.closed ? 'Closed' : i.cleared ? 'Cleared · note missing' : 'Open'}${i.esc ? ' · escalated' : ''}</td><td>${esc(i.note || '')}</td></tr>`)
      .join('')}</tbody></table></div>`;
  if (tk.length)
    h += `<div class="tw"><table><thead><tr><th>Ticket</th><th>Problem</th><th>Equipment</th><th>Days</th><th>Owner</th><th>Due</th><th>Status</th></tr></thead><tbody>${tk
      .map(t => `<tr class="rl-t" data-rltk="${t.no}"><td><b>${t.no}</b></td><td>${esc(t.name)}</td><td>${esc((B(t.equip) || {}).name || '')}</td><td>${t.days}</td><td>${esc(t.owner)}</td><td>${new Date(t.due).toLocaleDateString('en-GB')}${t.status !== 'closed' && Date.now() > t.due ? ' · overdue' : ''}</td><td>${tkStN[t.status]}${t.closeNote ? ': ' + esc(t.closeNote) : ''}</td></tr>`)
      .join('')}</tbody></table></div>`;
  return h + `</div>`;
}
{
  const _a = rpAreaHtml;
  rpAreaHtml = function (A, f, X) {
    let h = _a.apply(this, arguments);
    /* no reading data in the period: say so, never "stayed within limits" */
    if (A && A.R && !A.R.length) h = h.replace('all connected readings stayed within limits.', 'no reading data for this process in the period — figures cannot be worked out.');
    try {
      h += rlHtml(A, f);
    } catch (e) {
      console.warn('report links', e);
    }
    return h;
  };
}
/* the customer logo on the cover of the PDF */
function rlLogo() {
  const b = DOC.blocks.find(x => x.type === 'imageBox' && x.props && x.props.img);
  return b ? b.props.img : '';
}
{
  const _p = rptProcPdfHtml;
  rptProcPdfHtml = function () {
    const r = _p.apply(this, arguments),
      L = rlLogo();
    if (L && r && r.html) r.html = r.html.replace('<div class="cv-brand">', `<div class="cv-brand"><img src="${esc(L)}" alt="" style="display:block;margin:0 0 3mm auto;max-height:20mm;max-width:70mm">`);
    return r;
  };
}
/* on screen: alert and ticket rows open Alert monitoring */
document.addEventListener('click', e => {
  const r = e.target.closest && e.target.closest('[data-rltk],[data-rlal]');
  if (!r || r.closest('#pgs')) return;
  if (r.dataset.rltk) {
    TKV.sel = r.dataset.rltk;
    openAlertMonitor('tickets');
  } else openAlertMonitor('hist');
});
document.head.insertAdjacentHTML('beforeend', `<style>.rl-comp{font-size:12.5px;margin:4px 0 8px}.rl-a,.rl-t{cursor:pointer}.rl-a:hover td,.rl-t:hover td{background:rgba(31,111,235,.06)}.rl-none{margin:6px 0}</style>`);
/* an area with calculated field alerts or tickets in the period always has its report, even without reading history */
{
  const _m = rpModel;
  rpModel = function (f) {
    const X = _m.apply(this, arguments);
    try {
      const W = rpWins(f),
        E = engDoc(),
        T = tkDoc();
      rptAreas().forEach(z => {
        if (X.areas.some(a => a.z === z)) return;
        const ids = new Set(rlMembers(z));
        const any = E.log.some(i => ids.has(i.equip) && i.start <= W.cur.t1 && (i.cleared || Date.now()) >= W.cur.t0) || T.list.some(t => ids.has(t.equip) && (t.status !== 'closed' || t.closedAt >= W.cur.t0));
        if (any) X.areas.push(rpArea(z, f, X.ALL));
      });
      const order = rptAreas();
      X.areas.sort((a, b) => order.indexOf(a.z) - order.indexOf(b.z));
    } catch (e) {
      console.warn(e);
    }
    return X;
  };
}
