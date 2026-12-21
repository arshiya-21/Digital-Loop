/* Component traceability › Data Mapping › Consumption table.
 * A second table beside Production Booking, connected the same way: a database from
 * Data › Data sources, a table and its columns. The server gives each consumption row
 * the booking time of its component (backend/src/services/trace-consumption.js).
 * Loaded by trace.html after its own script, which keeps its names to itself: the open
 * loop comes from the Digital Loop page around it (window.__dlTrace), as there. */
(function () {
  const $ = id => document.getElementById(id);
  if (!$('ccCard')) return;
  const DL = (() => { try { return parent.__dlTrace || null; } catch (e) { return null; } })();
  const API = DL && !DL.demo() ? DL.api() : '';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const post = (u, body) => fetch(API + u, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(r => r.json());
  // [key, label, auto-pick, optional]
  const CDEF = [
    ['date', 'Date', /^(date|prod(uction)?[ _]?date)$/i, 0],
    ['shift', 'Shift', /^shift([ _]?(no|id|name))?$/i, 1],
    ['componentId', 'Component number', /^component[ _]?(id|no)$/i, 0],
    ['boxes', 'No of Boxes', /^(no[ _]?of[ _]?boxes|boxes|no[ _]?boxes|box(es)?[ _]?count)$/i, 0],
    ['time', 'Time (order of rows)', /^(time|entry[ _]?time|mem[ _]?time)$/i, 1],
    ['componentName', 'Component name', /^component[ _]?name$/i, 1],
    ['mixer', 'Mixer', /^(mixer|mixer[ _]?name|muller([ _]?name)?)$/i, 1],
    ['batches', 'No of Batches', /^(no[ _]?of[ _]?batches|batches)$/i, 1],
    ['deleted', 'Deleted flag', /^(deleted|is[ _]?deleted)$/i, 1],
  ];
  const VALUE_RE = /sand|bentonite|coal|water|dextrin|premix|fines|soda|metal|others/i;
  let SR = [], CT = [], P = {}, req = 0;

  function sources() {
    let got = null; try { got = parent.oxDataSources ? parent.oxDataSources() : null; } catch (e) {}
    SR = (got || []).filter(x => x.id && x.id !== 'customer' && /mysql|mariadb|mssql|sqlserver|azure|postgres/i.test(x.type || ''));
    const s = $('ccSrc');
    if (!SR.length) { s.innerHTML = '<option value="">No database yet</option>'; $('ccDb').innerHTML = ''; $('ccTable').innerHTML = ''; $('ccCols').innerHTML = ''; $('ccVals').innerHTML = ''; return; }
    s.innerHTML = SR.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    if (SR.some(x => x.id === P.src)) s.value = P.src;
    catalog();
  }
  function catalog() {
    const id = ++req, x = SR.find(y => y.id === $('ccSrc').value);
    CT = [{ name: (x && x.db) || '', tables: [] }]; dbs();
    if (!API || !x) return;
    post('/source/catalog', { sourceId: x.id, database: x.db }).then(r => {
      if (id !== req || !r || !Array.isArray(r.dbs) || !r.dbs.length) { if (r && r.error) $('ccMsg').textContent = r.error; return; }
      CT = r.dbs; dbs();
    }).catch(() => {});
  }
  function dbs() {
    const d = $('ccDb'), want = P.db || (CT[0] && CT[0].name);
    d.innerHTML = CT.map(c => `<option>${esc(c.name)}</option>`).join(''); if (CT.some(c => c.name === want)) d.value = want;
    tables();
  }
  function tables() {
    const c = CT.find(y => y.name === $('ccDb').value) || CT[0] || { tables: [] }, t = $('ccTable');
    const want = P.table || (c.tables.find(x => /consum/i.test(x.name) && !/booking/i.test(x.name)) || {}).name;
    t.innerHTML = c.tables.map(x => `<option>${esc(x.name)}</option>`).join(''); if (c.tables.some(x => x.name === want)) t.value = want;
    cols();
  }
  function cols() {
    const c = CT.find(y => y.name === $('ccDb').value) || { tables: [] }, tb = c.tables.find(x => x.name === $('ccTable').value) || { cols: [] };
    const names = tb.cols.map(x => x.n), used = new Set();
    $('ccCols').innerHTML = CDEF.map(([k, lab, re, opt]) => {
      const saved = P.cols && P.cols[k] != null && (P.cols[k] === '' || names.includes(P.cols[k])) ? P.cols[k] : null;
      const sel = saved != null ? saved : (names.find(n => re.test(n)) || '');
      if (sel) used.add(sel);
      return `<label>${esc(lab)}${opt ? '' : ' *'}<select class="in" data-ccol="${k}">${opt ? '<option value="">— not used</option>' : ''}${names.map(n => `<option${n === sel ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
    }).join('');
    const nums = tb.cols.filter(x => !used.has(x.n) && /int|dec|num|float|double|real|money/i.test(x.t || ''));
    $('ccVals').innerHTML = nums.length ? nums.map(x => {
      const on = P.src && P.values ? P.values.includes(x.n) : VALUE_RE.test(x.n);
      return `<label><input type="checkbox" data-cval="${esc(x.n)}"${on ? ' checked' : ''}> ${esc(x.n)}</label>`;
    }).join('') : '<span class="note" style="margin:0">No other number columns in this table.</span>';
  }
  function form() {
    const x = SR.find(y => y.id === $('ccSrc').value) || {};
    return {
      sourceId: x.id, sourceName: x.name, database: $('ccDb').value, table: $('ccTable').value,
      columns: Object.fromEntries([...document.querySelectorAll('[data-ccol]')].map(i => [i.dataset.ccol, i.value])),
      values: [...document.querySelectorAll('[data-cval]')].filter(i => i.checked).map(i => i.dataset.cval),
    };
  }
  function state(t, ok) { $('ccState').textContent = t; $('ccState').className = 'pill' + (ok ? '' : ' w'); }

  async function load() {
    sources();
    if (!API) { state('Demo loop'); $('ccMsg').textContent = 'Open a saved loop to connect its consumption table.'; return; }
    try {
      const s = await post('/consumption/source');
      P = { src: s.sourceId, db: s.database, table: s.table, cols: s.columns, values: s.values };
      sources();
      if (!s.connected) { state(s.sourceId ? 'Disconnected' : 'Not connected yet'); $('ccPrev').innerHTML = ''; return; }
      await preview();
    } catch (e) { state('Server not reachable'); }
  }
  async function preview() {
    const r = await post('/consumption');
    if (r.error) { state('Database error'); $('ccMsg').textContent = r.error; $('ccPrev').innerHTML = ''; return; }
    const rows = (r.rows || []).slice().sort((a, b) => (b.d + b.time + b.start).localeCompare(a.d + a.time + a.start));
    const timed = rows.filter(x => x.start).length;
    state(`Connected · ${rows.length} rows · ${timed} with booking times · read ${r.readAt ? new Date(r.readAt).toLocaleTimeString('en-GB') : '—'}`, true);
    $('ccMsg').textContent = (r.bookingError ? 'Production Booking: ' + r.bookingError + ' · ' : '') + (r.shifts ? 'matched on date, shift and component' : 'matched on date and component (choose a Shift column on both tables to match shifts too)');
    const vals = [...new Set(rows.flatMap(x => Object.keys(x.values || {})))];
    const head = ['Date', 'Shift', 'Mixer', 'Component', 'Boxes', 'Start', 'End', ...vals];
    const body = rows.slice(0, 300).map(x => `<tr${x.start ? '' : ' style="color:#B42318"'}><td>${esc(x.d)}${x.time ? ' ' + esc(x.time) : ''}</td><td>${esc(x.sh)}</td><td>${esc(x.mixer)}</td>` +
      `<td><b>${esc(x.componentId)}</b>${x.componentName ? ' · ' + esc(x.componentName) : ''}</td><td>${esc(x.boxes)}</td><td>${esc(x.start || '—')}</td><td>${esc(x.end || '—')}</td>` +
      vals.map(v => `<td>${esc((x.values || {})[v])}</td>`).join('') + '</tr>').join('');
    $('ccPrev').innerHTML = rows.length ? `<div style="overflow:auto;max-height:420px;margin-top:12px"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>` +
      (rows.length > 300 ? `<p class="note">Latest 300 of ${rows.length} rows.</p>` : '') +
      (timed < rows.length ? '<p class="note">Rows in red found no booking row for their date, shift and component.</p>' : '') : '<p class="note">No consumption rows in the last days.</p>';
  }

  $('ccSrc').onchange = () => { P = {}; catalog(); };
  $('ccDb').onchange = () => { P.table = null; P.cols = null; P.values = null; tables(); };
  $('ccTable').onchange = () => { P.cols = null; P.values = null; cols(); };
  $('ccTest').onclick = async () => {
    $('ccMsg').textContent = 'Testing…';
    try {
      const r = await post('/consumption/source/test', form());
      $('ccMsg').textContent = r.error ? 'Not working: ' + r.error : `Works · ${r.more ? '200+' : r.rows} rows in the last 48 h · ${r.components} components`;
    } catch (e) { $('ccMsg').textContent = 'Server not reachable'; }
  };
  $('ccSave').onclick = async () => {
    $('ccMsg').textContent = 'Saving…';
    try {
      const r = await fetch(API + '/consumption/source', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form()) }).then(x => x.json());
      if (r && r.error) { $('ccMsg').textContent = 'Not saved: ' + (r.error.message || r.error); return; }
      $('ccMsg').textContent = 'Saved'; await load();
    } catch (e) { $('ccMsg').textContent = 'Server not reachable'; }
  };
  $('ccOff').onclick = async () => {
    if (!confirm('Disconnect the consumption table? Its columns are kept, so Save and connect brings it back.')) return;
    try { await post('/consumption/source/disconnect', {}); await load(); } catch (e) { $('ccMsg').textContent = 'Server not reachable'; }
  };
  $('ccReload').onclick = () => { $('ccMsg').textContent = ''; preview().catch(() => state('Server not reachable')); };
  load();
})();
/* SandMan's font and size (../frutiger.css), as in the rest of Digital Loop. */
(function () { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '../frutiger.css'; (document.head || document.documentElement).appendChild(l) })()
