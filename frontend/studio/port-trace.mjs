#!/usr/bin/env node
/**
 * Bring ORBIX's component traceability into Digital Loop.
 *
 *   node frontend/studio/port-trace.mjs "<ORBIX_App_Source folder>"
 *
 * ORBIX ships `assets/orbix-trace.js` (the markers on the loop, the shift
 * form, the hooks Component spec limits reads) and `trace.html` (Administration ›
 * ORBIX Engine › Component traceability). They were written for ORBIX's shell:
 * the studio in an iframe, a separate trace server named in orbix-config.js,
 * and settings kept in the browser. Here the studio is this page, the server is
 * Digital Loop's (/api/v1/trace/<loop>, backend/src/routes/trace.js) and
 * everything is kept in the database.
 *
 * Each change is an exact replacement that must match, so a new ORBIX drop that
 * moved something stops this script instead of giving a half-working copy:
 *
 *   orbix-trace.js
 *     - the booking, settings and marker look come from the open loop on the
 *       server (sandman/trace.mjs → window.__dlTrace); a real loop never shows
 *       the 13 Nov example — the demo loop does;
 *     - markers show only once the loop's Production Booking is connected;
 *     - moving and styling markers: Design and Simulate, and only for whoever
 *       has "Component traceability"; Publish only opens them;
 *     - the pouring stage without its own cycle no longer gives NaN;
 *     - no sample tables pushed into the studio's catalogue, no foundry
 *       database from the launch offered as a source.
 *   trace.html
 *     - two tabs: 1 · Configuration and 2 · Data mapping (no Live trace);
 *     - sources: the databases in Data › Data sources (MySQL, MariaDB, SQL
 *       Server, PostgreSQL) — never a sample one, never sample tables;
 *     - every call goes to the open loop with the session, and a refusal
 *       shows its reason.
 *   then Digital Loop's own additions: port-trace-dl.mjs (Hide markers,
 *   Disconnect, Test connection without sample rows).
 *
 * Output: frontend/app/sandman/orbix/orbix-trace.js and trace.html.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dlTraceJs, dlTraceHtml, dlTraceCache, dlTraceShift, dlTraceConsumption } from './port-trace-dl.mjs'

const source = process.argv[2]
if (!source) {
  console.error('Usage: node port-trace.mjs "<ORBIX_App_Source folder>"')
  process.exit(1)
}
const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'app', 'sandman', 'orbix')

let text = ''
/** Replace `from` with `to`, exactly `count` times — or stop. */
function swap(from, to, count = 1) {
  const found = text.split(from).length - 1
  if (found !== count) throw new Error(`Expected ${count} × ${JSON.stringify(from.slice(0, 80))}, found ${found}`)
  text = text.split(from).join(to)
}
/** Replace everything from `start` up to (not including) `end`; both must be there once. */
function cut(start, end, to) {
  const a = text.indexOf(start)
  if (a < 0 || text.indexOf(start, a + 1) >= 0) throw new Error(`Start not found once: ${start.slice(0, 60)}`)
  const b = text.indexOf(end, a + start.length)
  if (b < 0) throw new Error(`End not found: ${end.slice(0, 60)}`)
  text = text.slice(0, a) + to + text.slice(b)
}

/* ============================================================ orbix-trace.js */

/**
 * ORBIX is "MyOrbix" from its 21 Dec drop on, wherever a person reads it. The
 * changes below match the text as it was, so the name is put back on reading
 * and renamed again on writing, by ORBIX's own rule: the whole word, not joined
 * to a letter, digit, "_", "." or "-", so code names (ORBIX_*, orbix-*.js) stay.
 */
const unrename = t => t.replace(/(?<![\w.\-])MyOrbix(?![\w.\-])/g, 'ORBIX')
const rename = t => t.replace(/(?<![\w.\-])ORBIX(?![\w.\-])/g, 'MyOrbix')
text = unrename(readFileSync(join(source, 'assets', 'orbix-trace.js'), 'utf8').replace(/\r\n/g, '\n'))

swap(" *  Settings and booking data are shared with trace.html (localStorage 'oxTrace8'); defaults below. */",
  ' *  Booking, settings and marker look come from the open loop on Digital Loop\'s server (sandman/trace.mjs). */')

// The studio declares DOC before any loop is open (`let DOC`), so "undefined" is not "no studio".
swap("  if (typeof DOC === 'undefined') return;", "  if (typeof tagSev !== 'function') return;")
swap('DOC.blocks || []', '(DOC && DOC.blocks) || []', 4)

// A real loop starts empty, never with the example day. The demo loop gets ORBIX's sample day
// (the KW booking, FIFO with sample gaps, the sample Component Master sand weights) without the browser storage.
const SAND = (/ s\.sand = (\{[^}]*\});/.exec(text) || [])[1]
if (!SAND) throw new Error('The sample Component Master (s.sand = {…}) was not found')
cut("    let s = null;\n    try { s = JSON.parse(localStorage.getItem('oxTrace8')); } catch (e) {}",'  let st = S(), stT = 0', `    const D = window.__dlTrace;
    if (D && !D.demo()) return { loops: [{ id: 'L1', lines: [], cycle: 1500 }], cfg: {}, pb: [] };
    const s = JSON.parse(JSON.stringify(DEF));
    s.pb = KW.pb.map(r => r.slice()); s.day0 = KW.day0;
    s.loops = s.loops && s.loops.length ? s.loops : [{}];
    Object.assign(s.loops[0], { fifo: true, coolGap: { value: 60, unit: 'moulds' }, retGap: { value: 200, unit: 'moulds' } });
    s.sand = ${SAND};
    s.pb.forEach(r => { if (r[5]) CNAME[r[1]] = r[5]; });
    return s;
  }
`)

// The server's settings carry only a pouring gap per line: the cycle is the loop's.
swap('const c = cfgOf(l), cy = +c.cycle || Infinity, pr = Math.min(+c.pour, cy), g = shakeGap(l);',
  'const c = cfgOf(l), cy = +c.cycle || LCY(), pr = Math.min(+c.pour >= 0 ? +c.pour : 18, cy), g = shakeGap(l);')

// The open loop's booking, settings and marker look, from Digital Loop's server.
cut('  // live Production Booking from server/trace-api.js', '  function now() {', `  const API = () => { try { return window.__dlTrace ? window.__dlTrace.api() : ''; } catch (e) { return ''; } };
  const ZONE = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } }; // this screen's timezone: the plant clock
  const get = u => fetch(u, { credentials: 'same-origin', headers: { 'x-requested-with': 'digital-loop' } }).then(r => (r.ok ? r.json() : null));
  // LOOPKEY: which loop the data is for · ON: markers shown (the booking is connected) · CAN: may move and style them
  let LIVE = false, D0 = 0, LOOPKEY = null, ON = false, CAN = false;
  async function loadLive() {
    const D = window.__dlTrace, key = D ? D.key() : 'demo';
    if (key !== LOOPKEY) {
      LOOPKEY = key; LIVE = false; st = S(); ON = !D || D.demo(); CAN = ON;
      closePop(); POS = {}; DCFG = dcfg0(); LCFG = {};
      const lay = document.getElementById('Ltrc'); if (lay) lay.innerHTML = '';
      if (D) D.look().then(x => { if (LOOPKEY !== key || !x) return; POS = x.pos || {}; LCFG = x.layers || {}; if (x.dots) DCFG = Object.assign(dcfg0(), x.dots); CAN = !!x.canChange; }).catch(() => {});
    }
    const a = API(); if (!a) return;
    try {
      const [bk, se, so] = await Promise.all([get(a + '/booking'), get(a + '/settings'), get(a + '/source')]);
      if (LOOPKEY !== key) return;
      ON = !!(so && so.connected);
      const rows = (bk && bk.rows) || [];
      const d = new Date(rows.length ? Math.min(...rows.map(r => r.start)) : Date.now()); d.setHours(0, 0, 0, 0); D0 = +d;
      const sl = ((se && se.loops) || [])[0] || {};
      st = { day0: new Date(D0), loops: [{ id: sl.id || 'L1', lines: sl.lines || [], cycle: sl.cycle || 1500, fifo: !!sl.fifo, coolGap: sl.coolGap || {}, retGap: sl.retGap || {},
          coolCap: sl.coolCap, coolCapU: sl.coolCapU, retCap: sl.retCap, retCapU: sl.retCapU, retCaps: sl.retCaps, retMode: sl.retMode, sandSrc: sl.sandSrc, sandKg: sl.sandKg }],
        sand: (se && se.sand) || {},
        cfg: Object.fromEntries(Object.entries(sl.pourGap || {}).map(([k, v]) => { const g = (sl.shakeGap || {})[k] || {}; return [k, { pour: v, cool: +g.value || 0, coolU: g.unit === 'min' ? 'min' : 'moulds' }]; })),
        pb: rows.map(r => [r.line, r.componentId, (r.start - D0) / 60000, (r.end - D0) / 60000, r.moulds]) };
      rows.forEach(r => { if (r.componentName) CNAME[r.componentId] = r.componentName; });
      LIVE = true;
    } catch (e) {}
  }
`)

// Where the markers sit and how they look: the loop's, on the server.
swap(`  let POS = {};
  try { POS = JSON.parse(localStorage.getItem('oxTraceDots')) || {}; } catch (e) {}`, '  let POS = {};')
swap(`  let DCFG = { r: 6, color: '', blink: true, name: true, per: {} };
  try { Object.assign(DCFG, JSON.parse(localStorage.getItem('oxTraceDotCfg')) || {}); } catch (e) {}
  const saveD = () => { try { localStorage.setItem('oxTraceDotCfg', JSON.stringify(DCFG)); } catch (e) {} };`,
`  const dcfg0 = () => ({ r: 6, color: '', blink: true, name: true, per: {} });
  let DCFG = dcfg0(), lookT = 0;
  const saveLook = () => { clearTimeout(lookT); lookT = setTimeout(() => { try { if (window.__dlTrace && CAN) window.__dlTrace.saveLook({ pos: POS, dots: DCFG, layers: LCFG }); } catch (e) {} }, 600); };
  const saveD = saveLook;`)
swap("  const savePos = () => { try { localStorage.setItem('oxTraceDots', JSON.stringify(POS)); } catch (e) {} };",
  '  const savePos = saveLook;')

// The cooler drum / return sand layer view: per machine, kept with the marker look.
swap(`  let LCFG = {}; try { LCFG = JSON.parse(localStorage.getItem('oxTraceLayers')) || {}; } catch (e) {}
  const saveL = () => { try { localStorage.setItem('oxTraceLayers', JSON.stringify(LCFG)); } catch (e) {} };`,
  '  let LCFG = {};\n  const saveL = saveLook;')
swap("     in localStorage 'oxTraceLayers': show", "     kept with the loop's marker look: show")

// Layer labels: across the band when they fit; turned only when the band is too narrow for them
// and they read larger turned. Sized to the band both ways, never truncated into a thin sliver.
cut('        const along = H ? sw : sh, across = H ? sh : sw, rot = H && sw < sh * 1.1;', '        if (fs >= 5) s +=', `        const fit = (wd, ht, n) => Math.min(ht * .6, wd * .88 / (n * .62), 13);
        let fs = fit(sw, sh, t.length);
        const fsV = fit(sh, sw, t.length), rot = fs < 8 && fsV > fs;
        if (rot) fs = fsV;
        if (fs < 7) { const room = (rot ? sh : sw) * .88, n = Math.max(3, Math.floor(room / (.62 * 7)) - 1); if (n < t.length) { t = t.slice(0, n) + '…'; fs = rot ? fit(sh, sw, t.length) : fit(sw, sh, t.length); } }
`)
swap(".trc-l text{font-family:'IBM Plex Mono',ui-monospace,monospace;font-weight:700;fill:#fff;paint-order:stroke;stroke:rgba(0,0,0,.45);stroke-width:2px}",
  ".trc-l text{font-family:'IBM Plex Mono',ui-monospace,monospace;font-weight:600;letter-spacing:.02em;fill:#fff;paint-order:stroke;stroke:rgba(0,0,0,.3);stroke-width:1px;stroke-linejoin:round}")

// Publish view (body.present), or nobody allowed to change them: click only.
swap("const PUB = () => { try { return !!PRESENT; } catch (e) { return false; } };",
  "const PUB = () => document.body.classList.contains('present') || !CAN;")

// Follow the open loop — before the visibility check, so a loop with no markers still notices a switch.
// No markers until its Production Booking is connected: ORBIX's VIS(), answered in port-trace-dl.mjs.
swap("    { const v = VIS(), off = !v.conn || v.hide;",
  "    if ((window.__dlTrace ? window.__dlTrace.key() : 'demo') !== LOOPKEY) loadLive();\n    { const v = VIS(), off = !v.conn || v.hide;")
swap("    if (!LIVE && Date.now() - stT > 5000) { stT = Date.now(); let raw = null; try { raw = localStorage.getItem('oxTrace8'); } catch (e) {} if (raw !== stRaw) { stRaw = raw; st = S(); } }\n", '')
// Shared through the server, not the browser storage.
swap("  window.addEventListener('storage', e => { if (e.key === 'oxTraceVis') paint(); if (e.key === 'oxTrace8') { stT = 0; stRaw = null; paint(); } });\n", '')

// The full page opens Digital Loop's copy.
swap(`<iframe src="trace.html" title="Component traceability">`,
  `<iframe src="' + (window.__dlTrace ? window.__dlTrace.pageUrl() : 'trace.html') + '" title="Component traceability">`)

// Sources: Data › Data sources only. The foundry database from the launch is not one.
swap("    try { if (typeof customerSource === 'function') { const c = customerSource(); out.push({ id: 'customer', name: c.name, type: c.type, host: c.host, port: c.port, db: c.db, user: c.user, cred: c.cred || '' }); } } catch (e) {}\n", '')
// No sample table in the studio's catalogue.
cut("  try {\n    if (typeof SQL_SCHEMA !== 'undefined'", '  window.oxCatalog', '')
swap("window.oxOpenDataSources = function () { try { if (typeof parent.ORBIX_OPEN === 'function') parent.ORBIX_OPEN('dSrc', 'Data sources'); } catch (e) {} };",
  "window.oxOpenDataSources = function () { try { if (typeof window.oxOpenSourcesFromTrace === 'function') window.oxOpenSourcesFromTrace(); } catch (e) {} };")
// Shifts not saved yet: start from the shifts the studio uses now (they need not be 8 hours each).
swap("        const h = typeof SHIFT_H0 !== 'undefined' ? SHIFT_H0 : 8;\n",
  "        if (typeof SHIFTS !== 'undefined' && Array.isArray(SHIFTS) && SHIFTS.length) return SHIFTS.map((s, i) => ({ name: 'Shift ' + s[0], from: hhmm(Math.round(s[1] * 60)), to: hhmm(Math.round(SHIFTS[(i + 1) % SHIFTS.length][1] * 60)) }));\n" +
  "        const h = typeof SHIFT_H0 !== 'undefined' ? SHIFT_H0 : 8;\n")

// The first read happens once everything above exists (the cut above took ORBIX's early one).
swap('  setTimeout(paint, 800);', '  window.oxTraceReload = () => { LOOPKEY = null; loadLive(); };\n  window.oxTraceCompName = id => CNAME[id] || \'\';\n  loadLive(); setInterval(loadLive, 60000);\n  setTimeout(paint, 800);')

// Digital Loop's own: Hide markers (port-trace-dl.mjs).
dlTraceJs(swap)
dlTraceCache(swap)

for (const gone of ['oxTrace8', 'oxTraceVis', 'oxTraceDots', 'oxTraceDotCfg', 'oxTraceLayers', 'ORBIX_CONFIG', 'SQL_SCHEMA', 'PRESENT', 'customerSource']) {
  if (text.includes(gone)) throw new Error(`orbix-trace.js still mentions ${gone}`)
}
const banner = '/* Ported from ORBIX assets/orbix-trace.js by frontend/studio/port-trace.mjs — do not edit by hand; edit the port script and run it again. */\n'
writeFileSync(join(out, 'orbix-trace.js'), banner + rename(text))
const traceKB = Math.round(text.length / 1024)

/* ================================================================ trace.html */
text = unrename(readFileSync(join(source, 'trace.html'), 'utf8').replace(/\r\n/g, '\n'))

// No trace-server address file, no fonts from the internet (a plant may have none).
swap('<script src="assets/orbix-config.js"></script>\n', '')
cut('<link rel="preconnect" href="https://fonts.googleapis.com">', '\n', '') // the stylesheet link is on the same line

// Two tabs, Configuration and Data Mapping, as ORBIX has them since 10 Dec; its hidden "See live trace" goes.
swap(' <button class="btn" id="goLive" style="display:none" style="margin-top:8px">See live trace ›</button>', '')
swap("$('goLive').onclick=()=>document.querySelector('.tabs button[data-v=live]').click();\n", '')
swap('<button class="btn p" id="reset" style="margin-top:8px;background:#0B1320;border-color:#0B1320">Reset to example settings</button>', '')
swap("$('reset').onclick=()=>{S=JSON.parse(JSON.stringify(DEF));S.pb=KW.pb.map(r=>r.slice());S.day0=KW.day0;S.pbv=KW.v;RC={};TC.clear();loop=S.loops[0];save();cfgUI();pbUI()};\n", '')
// The hidden live view is not drawn.
swap('if(now-lastR>400||lastT!==T&&!play){lastR=now;lastT=T;render()}', "if(!$('v-live').hidden&&(now-lastR>400||lastT!==T&&!play)){lastR=now;lastT=T;render()}")

// The open loop on Digital Loop's server; the example day only on the demo loop.
swap(`let S;try{S=JSON.parse(localStorage.getItem('oxTrace8'))}catch(e){}
if(!S||!S.pb)S=JSON.parse(JSON.stringify(DEF));
`,
`const DL=(()=>{try{return parent.__dlTrace||null}catch(e){return null}})(),DEMO=!DL||DL.demo();
let S=DEMO?JSON.parse(JSON.stringify(DEF)):{loops:[{id:'L1',name:'Sand loop',lines:[],level:'line',cycle:1500}],cfg:{},pb:[]};
`)
// ORBIX's sample day (KW booking, FIFO with sample gaps) on the demo loop only, never kept in the browser.
swap("if(S.pbv!==KW.v){S.pb=KW.pb.map(r=>r.slice());S.day0=KW.day0;S.pbv=KW.v;S.loops=S.loops||[{}];try{localStorage.setItem('oxTrace8',JSON.stringify(S))}catch(e){}}\n",
  'if(DEMO){S.pb=KW.pb.map(r=>r.slice());S.day0=KW.day0}\n')
swap("if(S.fifoV!==1){S.fifoV=1;S.loops=S.loops||[{}];S.loops[0].fifo=true;S.loops[0].coolGap={value:60,unit:'moulds'};S.loops[0].retGap={value:200,unit:'moulds'};try{localStorage.setItem('oxTrace8',JSON.stringify(S))}catch(e){}}\n",
  "if(DEMO){S.loops[0].fifo=true;S.loops[0].coolGap={value:60,unit:'moulds'};S.loops[0].retGap={value:200,unit:'moulds'}}\n")
// ORBIX's sample Component Master (sand weight per component) on the demo loop only; a real loop's comes from the server.
{
  const m = /if\(!S\.sand\|\|S\.sandV!==1\)\{(S\.sand=\{[^}]*\});S\.sandV=1;try\{localStorage\.setItem\('oxTrace8',JSON\.stringify\(S\)\)\}catch\(e\)\{\}\}/.exec(text)
  if (!m) throw new Error('The sample Component Master (S.sand={…}) was not found in trace.html')
  text = text.replace(m[0], `if(DEMO){${m[1]}}`)
}
swap(`let API=(((window.ORBIX_CONFIG||(parent&&parent.ORBIX_CONFIG))||{}).traceApi||'').replace(/\\/+$/,'');let LIVE=false,putT=null;`,
`let API=DEMO?'':DL.api();let LIVE=false,putT=null;
/* every call with the session; a refusal comes back as {error} with the server's reason */
const fetch=(u,o)=>window.fetch(u,Object.assign({credentials:'same-origin'},o||{},{headers:Object.assign({'x-requested-with':'digital-loop'},(o&&o.headers)||{})})).then(async r=>{if(r.ok)return r;let m='Request failed ('+r.status+')';try{const j=await r.json();m=(j.error&&(j.error.message||j.error))||j.message||m}catch(e){}return{ok:false,json:async()=>({error:String(m)})}});
const told=()=>{try{DL&&DL.changed()}catch(e){}};`)
swap("const save=()=>{try{localStorage.setItem('oxTrace8',JSON.stringify(S))}catch(e){}\n", 'const save=()=>{\n')
// ORBIX keeps its 10 Dec settings (vessel capacities and their units, return sand silos, sand per mould) in the
// browser only; here they are saved with the loop and read back with it.
swap("retGap:l.retGap||{value:0,unit:'moulds'}}]})}).catch(()=>{})},800)}};",
  "retGap:l.retGap||{value:0,unit:'moulds'},\n" +
  "    coolCap:l.coolCap,coolCapU:l.coolCapU,retCap:l.retCap,retCapU:l.retCapU,retCaps:l.retCaps||{},retMode:l.retMode||'pool',sandSrc:l.sandSrc||'master',sandKg:l.sandKg}]})}).then(told).catch(()=>{})},800)}};")
swap('if(sl.retGap)loop.retGap=sl.retGap;',
  "if(sl.retGap)loop.retGap=sl.retGap;for(const k of ['coolCap','coolCapU','retCap','retCapU','retCaps','retMode','sandSrc','sandKg'])if(sl[k]!=null)loop[k]=sl[k];if(st.sand)S.sand=st.sand;")
// A loop with no booking yet still loads its settings (and can save them).
swap('const rows=bk.rows||[];if(!rows.length)return;\n  const d0=new Date(Math.min(...rows.map(r=>r.start)));',
  'const rows=bk.rows||[];\n  const d0=new Date(rows.length?Math.min(...rows.map(r=>r.start)):Date.now());')
swap('LIVE=true;RC={};TC.clear();T0=Math.min(...S.pb.map(r=>r[2]));', 'LIVE=true;RC={};TC.clear();T0=S.pb.length?Math.min(...S.pb.map(r=>r[2])):plantNow();')
swap("  const tot=loop.lines.reduce((a,l)=>a+runs(l).reduce((x,r)=>x+(r.b-r.a)*r.rate,0),0),span=",
  "  if(!S.pb.length){$('cyc').textContent=LCY().toLocaleString()+' moulds, all lines';$('cycOk').textContent=DEMO?'':'No booking read yet · connect it in 2 · Data mapping';$('cycOk').className='pill w';return}\n" +
  "  const tot=loop.lines.reduce((a,l)=>a+runs(l).reduce((x,r)=>x+(r.b-r.a)*r.rate,0),0),span=")

// ORBIX syncs the lines before RC and TC exist; its example loop never needed to reset them, a real loop does.
swap('syncLines();\nlet RC={};', 'let RC={};')
swap('let T=0,play=true,last=performance.now();', 'syncLines();\nlet T=0,play=true,last=performance.now();')

// The catalogue is asked for before the column boxes are drawn (ORBIX never had a server here).
swap("foundryLineValue:$('dbFl').value.trim()", "foundryLineValue:(($('dbFl')||{}).value||'').trim()")

// Until the tables arrive the line column reads empty for a moment; that must not wipe the saved line mapping.
swap("LMAP={'*':LMAP['*']&&L.includes(LMAP['*'])?LMAP['*']:L[0]};", "LMAP=Object.assign({},LMAP,{'*':LMAP['*']&&L.includes(LMAP['*'])?LMAP['*']:L[0]});")

// The drawing is the parent page itself.
swap("const f=parent.document.getElementById('app'),w=f&&f.contentWindow;E=w&&w.oxLoopEquip&&w.oxLoopEquip()", 'const w=parent;E=w&&w.oxLoopEquip&&w.oxLoopEquip()')
swap('const L=EQ.mould.length?EQ.mould:EQDEF.mould;', 'const L=EQ.mould.length||!DEMO?EQ.mould:EQDEF.mould;')
swap("EQ.mould.length?EQ.mould:['DISA-1','DISA-2','DISA-3']", "EQ.mould.length||!DEMO?EQ.mould:['DISA-1','DISA-2','DISA-3']")
swap("const studioW=()=>{try{return parent.document.getElementById('app').contentWindow}catch(e){return null}};", 'const studioW=()=>{try{return parent}catch(e){return null}};')

// Sources: the databases in Data › Data sources, whichever engine; no sample one.
swap("SRCS=(got||[{id:'src_db',name:'SandMan Production DB',type:'mssql',host:'sql-prod.plant.local',port:1433,db:'SandMan_Prod',user:'sandman_ro'}]).filter(x=>!x.type||/mssql|sqlserver/i.test(x.type));",
  "SRCS=(got||[]).filter(x=>x.id&&x.id!=='customer'&&/mysql|mariadb|mssql|sqlserver|azure|postgres/i.test(x.type||''));")
swap("'<option value=\"\">No SQL Server database yet</option>'", "'<option value=\"\">No database yet</option>'")
swap("Add the SandMan database in <b>Data › Data sources</b> first", "Add the Production Booking database in <b>Data › Data sources</b> first")
// Tables and columns: read from the database by the server; no sample catalogue.
swap("const w=studioW();try{CAT=(w&&w.oxCatalog&&w.oxCatalog($('dbSrc').value))||[]}catch(e){CAT=[]}", 'CAT=[];')
cut("  if(!CAT.length)CAT=[{name:(x&&x.db)||'SandMan_Prod'", '\n', "  if(!CAT.length)CAT=[{name:(x&&x.db)||'',tables:[]}];")
swap(" · sample (open from ORBIX to see your data sources)", ' · open from Digital Loop to see your data sources')
swap('Passwords stay in the gateway\'s credential store.', 'Passwords stay on the server.')
// No foundry-line filter unless one is typed.
swap("else $('dbFl').value='103';", "else $('dbFl').value='';")

// Messages for this server.
swap("if(!API){dbState('ORBIX server not set up yet · showing example data');$('dbMsg').textContent='The ORBIX server address is a deployment setting (orbix-config.js): your developer sets it once.';return}",
  "if(!API){dbState('Demo loop · example data');$('dbMsg').textContent='Open a saved loop to connect its Production Booking.';return}")
swap("dbState(h.error?'Database error':", "dbState(!src.sourceId?'Not connected yet':h.error?'Database error':")
swap("if(h.error)$('dbMsg').textContent=h.error}", "if(h.error&&src.sourceId)$('dbMsg').textContent=h.error}")
swap("catch(e){dbState('ORBIX server not reachable')}}", "catch(e){dbState('Server not reachable')}}")
swap("function useApi(){if(!API){$('dbMsg').textContent='The ORBIX server address is not set up yet (orbix-config.js, deployment setting).';return null}return API}",
  "function useApi(){if(!API){$('dbMsg').textContent='This is the demo loop: open a saved loop to connect its Production Booking.';return null}return API}")
swap("catch(e){$('dbMsg').textContent='Could not reach the traceability server at that address'}};", "catch(e){$('dbMsg').textContent='Could not reach the server'}};", 2)
swap("$('dbMsg').textContent='Saved · reading the booking now';setTimeout(()=>{dbLoad();loadLive()},2500)}",
  "$('dbMsg').textContent='Saved · reading the booking now';told();setTimeout(()=>{dbLoad();loadLive()},2500)}")

// Digital Loop's own: Hide markers, Disconnect, Test without sample rows (port-trace-dl.mjs).
dlTraceHtml(swap, cut)
dlTraceShift(swap)
dlTraceConsumption(swap)

for (const gone of ['oxTrace8', 'oxTraceVis', 'ORBIX_CONFIG', 'orbix-config', 'SandMan_Prod', "getElementById('app')", 'fonts.googleapis']) {
  if (text.includes(gone)) throw new Error(`trace.html still mentions ${gone}`)
}
swap('<!doctype html>', '<!doctype html><!-- Ported from ORBIX trace.html by frontend/studio/port-trace.mjs — do not edit by hand. -->')
writeFileSync(join(out, 'trace.html'), rename(text))
console.log(`orbix-trace.js ${traceKB} KB · trace.html ${Math.round(text.length / 1024)} KB → ${out}`)
