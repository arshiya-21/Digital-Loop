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
    "      const [bk, se, so, lk] = await Promise.all([get(a + '/booking'), get(a + '/settings'), get(a + '/source'), get(a + '/look')]);")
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
