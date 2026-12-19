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
 *   - emails go through SandMan's mail server (ORBIX_MAIL);
 *   - nothing writes sample data into a real loop: the machine clean-up, the
 *     sample specifications, the sample SOP PDFs, "Load sample foundry data"
 *     and "Restore sample data" are for the demo loop only;
 *   - Master Data (legacy.html) is not part of this: Store stock says so
 *     instead of waiting for it;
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
cut('<script>\n/* ORBIX Maintenance (separate build) — browser-only data store.', '\n<div id="app">',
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
  '   In Digital Loop they are also sent by SandMan\'s mail server (ORBIX_MAIL, mnt-store.js). */')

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

// ORBIX's Master Data page (legacy.html) creates the shared inventory. It is not part of Digital Loop.
swapRe(/fr\.src='legacy\.html\?seed=1(&v=\d+)?'/, "fr.src='about:blank'", 2)
// Digital Loop draws Store stock with no parts yet itself (mnt-extra.js): this note is only seen if that file is missing.
swap("<p class=\"sub\">Loading the ORBIX inventory…</p>",
  "<p class=\"sub\">No parts in store stock yet.</p>")

/* ----------------------------------------------------------------- files --*/

// Uploads are kept on the server, up to 25 MB (as SOP files).
swap('file.size>32*1024*1024', 'file.size>25*1024*1024', 2)
swap("toast('File is over 32 MB.')", "toast('File is over 25 MB.')", 2)
// The PDF preview needs pdf.js (lib/pdf.min.js), which ORBIX does not ship: the browser's own viewer shows it.
cut("  try{\n    if(!window.pdfjsLib) await new Promise(",
  "\n}\ndocument.addEventListener('click',e=>{",
  "  C.innerHTML=`<iframe src=\"${h(url)}\" title=\"${h(name)}\" style=\"display:block;width:100%;height:75vh;border:0\"></iframe>`;")

/* ------------------------------------------------------------- equipment --*/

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
