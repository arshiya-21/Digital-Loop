/**
 * Digital Loop's own additions to the ported component traceability, applied by
 * port-trace.mjs after its ORBIX changes (each one an exact replacement that must
 * match, like the rest of the port):
 *
 *   ORBIX's Disconnect and Hide traceability (10 Dec) keep their state in the
 *   browser ('oxTraceVis'). Here it is the loop's, on the server, so every screen
 *   follows it:
 *     connected = the loop's booking is read (GET …/source → connected;
 *                 POST …/source/disconnect keeps the source, Save and connect reads again)
 *     hidden    = the loop's marker look says so (PUT …/hidden)
 *
 *   orbix-trace.js
 *     - VIS() answers from the loop: connected (ON) and hidden (HIDE), read again
 *       every minute with the booking, so an open Digital Twin follows a change.
 *   trace.html
 *     - VIS() / setVIS() talk to the server instead of the browser storage;
 *     - Test connection only says whether it works — no table of sample rows.
 *
 * `swap(from, to)` and `cut(start, end, to)` are port-trace.mjs's.
 */

export function dlTraceJs(swap) {
  swap('  // LOOPKEY: which loop the data is for · ON: markers shown (the booking is connected) · CAN: may move and style them\n  let LIVE = false, D0 = 0, LOOPKEY = null, ON = false, CAN = false;',
    '  // LOOPKEY: which loop the data is for · ON: the booking is connected · CAN: may move and style them\n' +
    '  // HIDE: the loop\'s markers are hidden (Hide traceability on canvas, in Component traceability)\n' +
    '  let LIVE = false, D0 = 0, LOOPKEY = null, ON = false, CAN = false, HIDE = false;')
  swap('LOOPKEY = key; LIVE = false; st = S(); ON = !D || D.demo(); CAN = ON;',
    'LOOPKEY = key; LIVE = false; st = S(); ON = !D || D.demo(); CAN = ON; HIDE = false;')
  swap('if (LOOPKEY !== key || !x) return; POS = x.pos || {};', 'if (LOOPKEY !== key || !x) return; HIDE = !!x.hidden; POS = x.pos || {};')
  // Every open Digital Twin follows Disconnect / Hide within its one-minute read, not only when the loop is opened.
  swap("      const [bk, se, so] = await Promise.all([get(a + '/booking'), get(a + '/settings'), get(a + '/source')]);",
    "      const [bk, se, so, lk] = await Promise.all([get(a + '/booking?tz=' + encodeURIComponent(ZONE())), get(a + '/settings'), get(a + '/source'), get(a + '/look')]);")
  swap('      ON = !!(so && so.connected);', '      ON = !!(so && so.connected); if (lk) HIDE = !!lk.hidden;')
  swap("  /* 10 Dec: visibility on the canvas (set in trace.html, localStorage 'oxTraceVis').",
    "  /* 10 Dec: visibility on the canvas (set in trace.html; kept with the loop on the server).")
  swap("  const VIS = () => { let v = null; try { v = JSON.parse(localStorage.getItem('oxTraceVis')); } catch (e) {} return Object.assign({ conn: true, hide: false }, v || {}); };",
    '  const VIS = () => ({ conn: ON, hide: HIDE });')
}

export function dlTraceHtml(swap, cut) {
  // Connected and hidden: the loop's, from the server (the demo loop: shown, nothing saved).
  swap("const VIS=()=>{let v=null;try{v=JSON.parse(localStorage.getItem('oxTraceVis'))}catch(e){}return Object.assign({conn:true,hide:false},v||{})};",
    'let VS={conn:!!DEMO,hide:false};const VIS=()=>VS;')
  swap("const setVIS=p=>{const v=Object.assign(VIS(),p);try{localStorage.setItem('oxTraceVis',JSON.stringify(v))}catch(e){}visUI();return v};",
    "const setVIS=p=>{const was=VS.hide;VS=Object.assign({},VS,p);visUI();\n" +
    "  if(API&&('hide' in p)&&VS.hide!==was)fetch(API+'/hidden',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({hidden:VS.hide})}).then(r=>r.json()).then(r=>{if(r&&r.error){VS.hide=was;visUI();$('dbMsg').textContent='Not changed: '+r.error}else told()}).catch(()=>{});\n" +
    '  return VS};')
  swap("visUI();window.addEventListener('storage',e=>{if(e.key==='oxTraceVis')visUI()});", 'visUI();')
  swap("/* 10 Dec: canvas visibility of Component traceability, shared with assets/orbix-trace.js through localStorage 'oxTraceVis'.",
    "/* 10 Dec: canvas visibility of Component traceability, shared with assets/orbix-trace.js through the loop on the server.")
  swap("  if(API){try{await fetch(API+'/source/disconnect',{method:'POST'})}catch(e){}}};",
    "  if(API){try{const r=await fetch(API+'/source/disconnect',{method:'POST'}).then(r=>r.json());if(r.error){setVIS({conn:true});$('dbMsg').textContent='Not disconnected: '+r.error;return}told()}catch(e){}}};")
  // The page reads both when it opens; a loop never connected says so rather than "Disconnected".
  swap("LMAP=src.lineNames||{};srcList();\n    if(!VIS().conn){dbState('Disconnected · Component traceability hidden on the canvas');return}",
    "LMAP=src.lineNames||{};srcList();\n" +
    "    VS.conn=!!src.connected;try{const lk=await fetch(API+'/look').then(r=>r.json());VS.hide=!!(lk&&lk.hidden)}catch(e){}visUI();\n" +
    "    if(!VIS().conn){dbState(src.sourceId?'Disconnected · Component traceability hidden on the canvas':'Not connected yet');return}")

  // Test connection: whether it works, how many rows and which line values — no sample table.
  cut("    $('dbPrev').innerHTML='<div class=\"scroll\"", '\n  catch(e)', '}')
  swap('${r.rows} rows in the last 48 h', "${r.more?'200+':r.rows} rows in the last 48 h")
}

/*
 * The last booking each loop showed is kept in this browser (localStorage
 * 'dlTraceCache:<loop>'). Opening or refreshing the loop shows it at once, while
 * the server's read (up to a minute old, or slow after a restart) comes in behind
 * it. A read that fails or comes back empty with an error keeps what is shown.
 */
export function dlTraceCache(swap) {
  swap("      const lay = document.getElementById('Ltrc'); if (lay) lay.innerHTML = '';\n",
    "      const lay = document.getElementById('Ltrc'); if (lay) lay.innerHTML = '';\n" +
    "      const kept = cacheGet(key); if (kept) use(kept);\n")
  swap("      if (LOOPKEY !== key) return;\n      ON = !!(so && so.connected); if (lk) HIDE = !!lk.hidden;\n      const rows = (bk && bk.rows) || [];",
    "      if (LOOPKEY !== key) return;\n" +
    "      if (so) ON = !!so.connected; if (lk) HIDE = !!lk.hidden;\n" +
    "      // a failed read keeps what is shown: the cached booking, or the last good one\n" +
    "      if (!bk || !se || (bk.error && !(bk.rows || []).length)) return;\n" +
    "      const got = { bk: { rows: bk.rows || [] }, se, on: ON, hide: HIDE };\n" +
    "      use(got); cachePut(key, got);\n" +
    "    } catch (e) {}\n" +
    "  }\n" +
    "  const cacheKey = key => 'dlTraceCache:' + key;\n" +
    "  function cacheGet(key) { if (key === 'demo') return null; try { return JSON.parse(localStorage.getItem(cacheKey(key))); } catch (e) { return null; } }\n" +
    "  function cachePut(key, x) { if (key === 'demo') return; try { localStorage.setItem(cacheKey(key), JSON.stringify(x)); } catch (e) {} }\n" +
    "  // booking rows and settings → what the markers count from\n" +
    "  function use(x) {\n" +
    "    try { const bk = x.bk, se = x.se; if (x.on != null) ON = !!x.on; if (x.hide != null) HIDE = !!x.hide;\n" +
    "      const rows = (bk && bk.rows) || [];")
}

/*
 * Shift column (optional): continuous booking rows are joined into one run
 * only within the same date and shift, as consumptionTimestamp.py does.
 */
export function dlTraceShift(swap) {
  // the page's timezone goes with the booking request: the server keeps it for the loop when none is saved
  swap("fetch(API+'/booking')", "fetch(API+'/booking?tz='+encodeURIComponent((()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||''}catch(e){return ''}})()))")
  swap("['foundryLine','Foundry line (loop) column',/^foundry_?line(_?id)?$/i,1],['deleted','Deleted flag',/^(deleted|is_?deleted)$/i,1]];",
    "['foundryLine','Foundry line (loop) column',/^foundry_?line(_?id)?$/i,1],['deleted','Deleted flag',/^(deleted|is_?deleted)$/i,1],['shift','Shift (optional)',/^shift(_?(no|id|name))?$/i,1]];")
}

/*
 * Data Mapping › Consumption table: a second connection beside Production
 * Booking, its rows matched to booking times on the server
 * (backend/src/services/trace-consumption.js). The page's code is
 * sandman/orbix/trace-consumption.js, written by hand, not ported.
 */
export function dlTraceConsumption(swap) {
  swap('    <div id="dbPrev"></div>\n  </div>\n',
    '    <div id="dbPrev"></div>\n  </div>\n' + "  <div class=\"card\" id=\"ccCard\" style=\"margin-bottom:14px\">\n    <div style=\"display:flex;align-items:baseline;gap:10px;flex-wrap:wrap\"><h2 style=\"margin:0\">Consumption table</h2><span class=\"pill w\" id=\"ccState\">Not connected yet</span></div>\n    <p class=\"note\" style=\"margin:6px 0 12px\">The sand consumption table, connected the same way as Production Booking. Each row gets the start and end time of its component from the booking: same date, shift and component, matched by No of Boxes against Total Mould Made.</p>\n    <div class=\"dbg\">\n      <label>Data source<select class=\"in\" id=\"ccSrc\"></select></label>\n      <label>Database<select class=\"in\" id=\"ccDb\"></select></label>\n      <label>Table<select class=\"in\" id=\"ccTable\"></select></label>\n    </div>\n    <div class=\"dbm\"><b>Columns</b><span class=\"note\" style=\"margin:0\">picked automatically from the table \u00b7 * needed</span></div>\n    <div class=\"dbg\" id=\"ccCols\"></div>\n    <div class=\"dbm\"><b>Values to show</b><span class=\"note\" style=\"margin:0\">sand, bentonite, water \u2026 from the same row</span></div>\n    <div class=\"lm\" id=\"ccVals\"></div>\n    <div style=\"display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:12px\"><button class=\"btn\" id=\"ccTest\" type=\"button\">Test connection</button><button class=\"btn p\" id=\"ccSave\" type=\"button\" style=\"background:#0B1320;border-color:#0B1320\">Save and connect</button><button class=\"btn\" id=\"ccOff\" type=\"button\" style=\"color:#B42318;border-color:#F3C1BC\">Disconnect</button><button class=\"btn\" id=\"ccReload\" type=\"button\">Refresh</button><span class=\"note\" id=\"ccMsg\" style=\"margin:0\"></span></div>\n    <div id=\"ccPrev\"></div>\n  </div>\n")
  swap('</script>\n</body></html>', '</script>\n<script src="trace-consumption.js"></script>\n</body></html>')
}
