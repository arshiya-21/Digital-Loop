#!/usr/bin/env node
/**
 * Bring ORBIX's Maintenance module into Digital Loop.
 *
 *   node frontend/studio/port-mnt.mjs "<ORBIX build or developer pack>/src"
 *
 * The folder is the one holding `mnt/index.html` (the 16 Dec 2026 developer
 * pack's `src`, or the root of a whole ORBIX build).
 *
 * ORBIX's module is one page written for ORBIX's shell: the studio in an
 * iframe `#app` beside it, a browser-only data store (localStorage, IndexedDB)
 * seeded with a sample plant, Master Data in a second page (mnt/legacy.html),
 * and emails posted to an address in orbix-config.js. Here:
 *
 *   - the data store is sandman/orbix/mnt-store.js: a saved loop's documents
 *     live on the server (/api/v1/maint/<loop>, the maint_* tables), the demo
 *     loop shows ORBIX's sample plant in memory;
 *   - what ORBIX kept in localStorage (the shared inventory 'orbix-mnt-v2' and
 *     the stock-check record 'orbix-matcheck') goes through ORBIX_KV, kept per
 *     loop on the server too;
 *   - the studio is the page around the frame (ORBIX_STUDIO()), so the
 *     equipment list fills from the loop's machines;
 *   - emails go out through the Digital Loop server (ORBIX_MAIL);
 *   - nothing writes sample data into a real loop: the machine clean-up, the
 *     sample specifications, the sample SOP PDFs, "Load sample foundry data"
 *     and "Restore sample data" are for the demo loop only;
 *   - Master Data, users and roles are ORBIX's second page (legacy.html,
 *     port-legacy.mjs), opened beside this one. Store stock does not load it to
 *     fill a sample inventory: a saved loop's stock is its own;
 *   - no fonts from the internet (a plant may have none).
 *
 * Each change is an exact replacement that must match, so a new ORBIX drop
 * that moved something stops this script instead of giving a half-working copy.
 *
 * Output: frontend/app/sandman/orbix/mnt.html.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = process.argv[2]
if (!source) {
  console.error('Usage: node port-mnt.mjs "<folder holding mnt/index.html>"')
  process.exit(1)
}
const input = join(source, 'mnt', 'index.html')
if (!existsSync(input)) {
  console.error(`Not found: ${input}`)
  process.exit(1)
}
const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'app', 'sandman', 'orbix')

let text = readFileSync(input, 'utf8').replace(/\r\n/g, '\n')

/**
 * Every change that no longer fits this drop. All of them are listed before
 * the script stops, so a new ORBIX drop is fixed in one pass, and nothing is
 * written while any is left.
 */
const misses = []
/** Replace `from` with `to`, exactly `count` times. */
function swap(from, to, count = 1) {
  const found = text.split(from).length - 1
  if (found !== count) { misses.push(`swap: expected ${count} × ${JSON.stringify(from.slice(0, 90))}, found ${found}`); return }
  text = text.split(from).join(to)
}
/** As swap, for a pattern (a version tag that changes with every ORBIX release). */
function swapRe(re, to, count = 1) {
  const found = (text.match(new RegExp(re.source, 'g')) || []).length
  if (found !== count) { misses.push(`swapRe: expected ${count} × ${re}, found ${found}`); return }
  text = text.replace(new RegExp(re.source, 'g'), to)
}
/** Replace everything from `start` up to (not including) `end`; both must be there once. */
function cut(start, end, to) {
  const a = text.indexOf(start)
  if (a < 0 || text.indexOf(start, a + 1) >= 0) { misses.push(`cut: start not found once: ${JSON.stringify(start.slice(0, 70))}`); return }
  const b = text.indexOf(end, a + start.length)
  if (b < 0) { misses.push(`cut: end not found: ${JSON.stringify(end.slice(0, 70))}`); return }
  text = text.slice(0, a) + to + text.slice(b)
}

/* ------------------------------------------------------------ the store --*/

// ORBIX's browser-only store → Digital Loop's (mnt-store.js), same API.
cut('<script>\n/* MyOrbix Maintenance (separate build) — browser-only data store.', '\n<div id="app">',
  '<script src="mnt-store.js"></script>\n')
swap("localStorage.getItem('orbix-", "ORBIX_KV.getItem('orbix-", 8)
swap("localStorage.setItem('orbix-", "ORBIX_KV.setItem('orbix-", 8)

// The stock-check record is read when the page starts, before the loop's copy has arrived: read it again once it has.
swap("  try{db=await ORBIX_SVC.use('db')}catch(e){db=null}\n",
  "  try{db=await ORBIX_SVC.use('db')}catch(e){db=null}\n  try{const m=JSON.parse(ORBIX_KV.getItem('orbix-matcheck')||'null');if(m)S.mat=m}catch(e){}\n")
swap("S.err='The maintenance data store is not available in this view. Sign in to claude.ai to use the module.'",
  "S.err=window.ORBIX_STORE_ERR||'The maintenance data could not be loaded. Open Maintenance again from Digital Loop.'")

/* ------------------------------------------------------------ the studio --*/

// The studio is the page around this frame, not an iframe #app beside it.
swap("parent.document.getElementById('app').contentWindow", 'ORBIX_STUDIO()', 3)
swap("EMB=window.parent!==window && !!parent.document.getElementById('app')", 'EMB=!!ORBIX_STUDIO()')

// ORBIX's shell draws the module's menu and the module hides its own. Digital Loop has no such menu:
// the module keeps its own, which already shows each person only the pages their role may open.
swap('  var EMB=false; try{EMB=window.parent!==window}catch(e){EMB=true}\n',
  '  var EMB=false; /* Digital Loop: the module keeps its own menu (port-mnt.mjs) */\n')

/* ---------------------------------------------------------------- emails --*/

swap("try{const api=((parent&&parent.ORBIX_CONFIG)||window.ORBIX_CONFIG||{}).mailApi;if(api)fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event:k,to,subject:subj,body,wo})}).catch(()=>{})}catch(e){}",
  'try{if(window.ORBIX_MAIL)window.ORBIX_MAIL({event:k,to,subject:subj,body,wo})}catch(e){}')
swap('   If ORBIX_CONFIG.mailApi is set, they are also posted there to be sent. */',
  '   In Digital Loop they are also sent by the Digital Loop server (ORBIX_MAIL, mnt-store.js). */')

/* ---------------------------------------------------- sample data: demo --*/

// Drops every machine that is not on the drawing, with its plans and work orders: a clean-up of ORBIX's sample plant.
swap('(function(){ var n=0,t=setInterval(function(){ try{ if(!ready()){ if(++n>40) clearInterval(t); return } clearInterval(t);\n  /* only machines',
  '(function(){ if(!window.ORBIX_DEMO) return; var n=0,t=setInterval(function(){ try{ if(!ready()){ if(++n>40) clearInterval(t); return } clearInterval(t);\n  /* only machines')
// Made-up manufacturer, model and serial for every machine without one.
swap("  var hash=function(t){var h=0;for(var i=0;i<t.length;i++)h=(h*31+t.charCodeAt(i))>>>0;return h};\n  function fill(){ if(typeof ready!=='function'||!ready()) return false;",
  "  var hash=function(t){var h=0;for(var i=0;i<t.length;i++)h=(h*31+t.charCodeAt(i))>>>0;return h};\n  function fill(){ if(!window.ORBIX_DEMO) return true; if(typeof ready!=='function'||!ready()) return false;")
// ORBIX's sample SOP PDFs (sop/SOP-MNT-0xx.pdf), which are not shipped here.
swap("(function(){ var c=0,t=setInterval(function(){ try{ if(!ready()){ if(++c>40) clearInterval(t); return } clearInterval(t); var n=0;\n  Object.values(S.plans).forEach(function(p){ var m=/^SOP-MNT-0",
  "(function(){ if(!window.ORBIX_DEMO) return; var c=0,t=setInterval(function(){ try{ if(!ready()){ if(++c>40) clearInterval(t); return } clearInterval(t); var n=0;\n  Object.values(S.plans).forEach(function(p){ var m=/^SOP-MNT-0")
// "Load sample foundry data" and "Restore sample data".
swap('    <button class="btn2" data-act="sample">Load sample foundry data</button></div>\n    <p class="s m" style="margin-top:18px">Sample data adds',
  '    ${window.ORBIX_DEMO?`<button class="btn2" data-act="sample">Load sample foundry data</button>`:\'\'}</div>\n    <p class="s m" style="margin-top:18px${window.ORBIX_DEMO?\'\':\';display:none\'}">Sample data adds')
swap('const __hint=__empty?', 'const __hint=__empty&&window.ORBIX_DEMO?')
swap('    ${adm?`<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">${S.form.rsOk?',
  '    ${adm&&window.ORBIX_DEMO?`<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">${S.form.rsOk?')
swap('  restoreSample(){ if(!S.form.rsOk){', "  restoreSample(){ if(!window.ORBIX_DEMO) return toast('Sample data is only in the demo loop.'); if(!S.form.rsOk){")
swap('  async sample(){\n', "  async sample(){\n    if(!window.ORBIX_DEMO)return toast('Sample data is only in the demo loop.');\n")

/* ----------------------------------------------------------- Master Data --*/

// ORBIX loads its second page (legacy.html) here to fill the shared inventory with sample parts. A saved loop's stock is its own.
swapRe(/fr\.src='legacy\.html\?seed=1(&v=\d+)?'/, "fr.src='about:blank'", 2)
swap("<p class=\"sub\">Loading the MyOrbix inventory…</p>",
  "<p class=\"sub\">No parts in store stock yet.</p>")

/* ------------------------------------------------- Digital Loop's changes --*/

// Inventory with no parts yet: ORBIX shows "Loading…" while its sample inventory is filled in. A saved loop gets no
// sample, so it shows ORBIX's Inventory page with an empty list, and "+ Add material from SAP" starts the record.
swap("const O=(()=>{try{return JSON.parse(ORBIX_KV.getItem('orbix-mnt-v2')||'null')}catch(e){return null}})();\n  if(!O||!O.mats||!O.mats.length){ if(!window.__ivSeed)",
  "const O=(()=>{try{return JSON.parse(ORBIX_KV.getItem('orbix-mnt-v2')||'null')}catch(e){return null}})()||(window.ORBIX_DEMO?null:window.ORBIX_NEW_INVENTORY());\n  if(window.ORBIX_DEMO&&(!O||!O.mats||!O.mats.length)){ if(!window.__ivSeed)")
swap("ivAdd(){let O;try{O=JSON.parse(ORBIX_KV.getItem('orbix-mnt-v2')||'null')}catch(e){}if(!O)return;",
  "ivAdd(){let O;try{O=JSON.parse(ORBIX_KV.getItem('orbix-mnt-v2')||'null')}catch(e){}if(!O){if(window.ORBIX_DEMO)return;O=window.ORBIX_NEW_INVENTORY()}")

// 21 Dec: ORBIX's Frutiger rule → Digital Loop's (sandman/frutiger.css, which also loads the font file).
swap('<link rel="stylesheet" href="../assets/frutiger.css">', '<link rel="stylesheet" href="../frutiger.css">')
// The page opens on the screen named in its address (the side panel's entries), and on ORBIX's Command Centre when none is.
swap("route:{v:'dash'},", "route:(function(){var x='';try{x=decodeURIComponent(location.hash.slice(1))}catch(e){}return ['dash','eq','plans','wos','stock','io','users','audit'].indexOf(x)>=0?{v:x}:{v:'dash',home:true}})(),")
// Opened without a screen: a role that cannot open the Command Centre lands on the first screen it can (as ORBIX's shell does).
swap("    if(md&&r&&roleDef(r)&&!roleMod(r,md)) return `<div class=\"card empty\"",
  "    if(S.route.home&&md&&r&&roleDef(r)&&!roleMod(r,md)){ const f=RM_MODS.find(x=>MM[x[0]]===x[0]&&roleMod(r,x[0])); if(f){ S.route={v:f[0]}; return view() } }" + "\n    if(md&&r&&roleDef(r)&&!roleMod(r,md)) return `<div class=\"card empty\"")

/* ----------------------------------------------------------------- files --*/

// Uploads are kept on the server, up to 25 MB (as SOP files).
swap('file.size>32*1024*1024', 'file.size>25*1024*1024', 2)
swap("toast('File is over 32 MB.')", "toast('File is over 25 MB.')", 2)

/* ------------------------------------------------------------- equipment --*/

// The machine page's picture: one fixed size, the picture fitted inside on white. ORBIX's sample pictures carry a
// white background and suit its box; a loop's pictures are its drawing's machines (no background, any shape), which
// otherwise grow the box with them (asked for on 21 Dec).
swap(`<div class="card" style="flex:1 1 260px;max-width:340px;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#f0f2f5;min-height:200px">
      \${e.imgId?eqImg(e.imgId,'width:100%;height:100%;min-height:200px')`,
  `<div class="card" style="flex:1 1 260px;max-width:340px;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#f0f2f5;height:320px;align-self:flex-start">
      \${e.imgId?eqImg(e.imgId,'width:100%;height:260px;background:#fff;padding:14px;box-sizing:border-box')`)
// No drag and drop on the Maintenance calendar (asked for on 21 Dec): a task is rescheduled from its work order or
// PM plan. The tasks stay buttons that open them; the sentence about dragging goes, and so does the drop handler.
swap("const dragOK=x=>x.s!=='done'&&(x.act==='openWO'?(can('assign')||can('approveWO')||can('stage0')):(x.pid&&can('plan')));",
  "const dragOK=x=>false;")
swap(' Drag a task to another day to reschedule it.', '')
swap("document.addEventListener('dragstart',e=>{const c=e.target.closest&&e.target.closest('[data-drag]');if(!c)return;",
  "document.addEventListener('dragstart',e=>{const c=null;if(!c)return;")
// 21 Dec (asked for): NPD announcement is a Maintenance email alert (port-legacy.mjs), and it is emailed. ORBIX's
// npdMail() only wrote it in the email log; evMail() also sends it (ORBIX_MAIL). NPD maintenance plan stays as ORBIX has it.
swap("function npdMail(kind,subj,body){const o=orbixO();if(!o)return 0;o.comm=o.comm||[];",
  "function npdMail(kind,subj,body){const o=orbixO();if(!o)return 0;\n" +
  "  if(kind==='npd'){o.events=o.events||[];if(!o.events.some(e=>e.k==='npd')){const c=(o.comm||[]).find(x=>x.k==='npd')||{};o.events.push({k:'npd',name:'NPD announcement',to:c.to||['Plant Manager','Production Manager','Maintenance Manager'],mails:c.mails||[],on:c.on!==false});try{ORBIX_KV.setItem('orbix-mnt-v2',JSON.stringify(o))}catch(e){}}\n" +
  "    if(o.events.find(e=>e.k==='npd').on===false)return -1;return evMail('npd',subj,body)}\n" +
  "  o.comm=o.comm||[];")
swap('Recipients and timing: Master Data › Users &amp; alerts › Plant communication › NPD announcement / NPD maintenance plan.',
  'Recipients: Administration › Plant &amp; Configuration › Maintenance email alerts › NPD announcement.')
// "Work order rescheduled": ORBIX's reschedMail() only writes the email in the log. Send it too (ORBIX_MAIL),
// unless the event is switched off in Maintenance email alerts.
swap("try{ORBIX_KV.setItem('orbix-mnt-v2',JSON.stringify(o))}catch(x){}return {n:all.length,tech:tech.length,prod:prod.length}}",
  "try{ORBIX_KV.setItem('orbix-mnt-v2',JSON.stringify(o))}catch(x){}\n" +
  "  try{const L=o.log[0];if(ev.on!==false&&all.length&&window.ORBIX_MAIL)window.ORBIX_MAIL({event:'resched',to:all,subject:L.subj,body:L.body,wo:w.num})}catch(x){}\n" +
  "  return {n:all.length,tech:tech.length,prod:prod.length}}")

// Moving to another page closes an open SOP preview.
swap("function go(v,extra){S.gq='';", "function go(v,extra){try{const sv=document.getElementById('sopv');if(sv){sv.classList.remove('on');sv.innerHTML=''}}catch(e){}S.gq='';")

// "Instruments, valves, lamps, PLCs and panels are left out" — ORBIX defines that list (NOTM) but never uses it.
swap("B.filter(function(b){return b.name&&!NOTEQ_T.test(b.type||'')})",
  "B.filter(function(b){return b.name&&!NOTEQ_T.test(b.type||'')&&!NOTM.test(b.type||'')})")

// Taking machines from the drawing registers equipment: only for someone who may (the server refuses everyone else).
swap("function sync(){ if(!ready()) return false;", "function sync(){ if(!ready()) return false; if(!can('eq')) return true;")

/* ------------------------------------------------------------- the page --*/

// Digital Loop's additions (the server's stock check, Master Data people and alerts, the email log), after ORBIX's own script.
swap('</body>', '<script src="mnt-extra.js"></script>\n</body>')

swap('Plant 1 · ${h(fd(t))}', '${h(window.ORBIX_PLANT)} · ${h(fd(t))}')
cut('<link rel="preconnect" href="https://fonts.googleapis.com">', '\n<style>', '')
swap('<!DOCTYPE html>', '<!DOCTYPE html><!-- Ported from ORBIX mnt/index.html by frontend/studio/port-mnt.mjs — do not edit by hand. -->')

if (misses.length) {
  console.error(`${misses.length} change(s) no longer fit this drop:\n  ` + misses.join('\n  '))
  process.exit(1)
}
for (const gone of ['localStorage.getItem(\'orbix-', 'localStorage.setItem(\'orbix-', "getElementById('app').contentWindow",
  'legacy.html', 'ORBIX_CONFIG', 'fonts.googleapis', 'orbix-mpm-v1\',KEY', 'indexedDB']) {
  if (text.includes(gone)) throw new Error(`mnt.html still mentions ${gone}`)
}
writeFileSync(join(out, 'mnt.html'), text)
console.log(`mnt.html ${Math.round(text.length / 1024)} KB → ${out}`)
