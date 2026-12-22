#!/usr/bin/env node
/**
 * Bring ORBIX's second Maintenance page (mnt/legacy.html) into Digital Loop.
 *
 *   node frontend/studio/port-legacy.mjs "<ORBIX developer pack>/app"
 *
 * The folder is the one holding `mnt/legacy.html`. Inside MyOrbix this page
 * serves Master Data (go('setup'): maintenance teams and types) and, under
 * Administration, Users & alerts (#users, one tab at a time: User management,
 * Role & access). Digital Loop opens it the same way (sandman/maint.mjs).
 *
 * ORBIX keeps the page's data in localStorage ('orbix-mnt-v2') and fills it
 * with a sample plant when there is none. Here:
 *
 *   - the data is the loop's, on the server, through ORBIX_KV
 *     (sandman/orbix/mnt-store.js), the same record the Maintenance page and
 *     the server read (users and roles: backend/src/services/maint-roles.js);
 *   - the page waits for the loop's record before it starts;
 *   - a saved loop never gets the sample plant: it starts from ORBIX's own
 *     settings (maintenance types, alerts, plant communication, roles) with no
 *     users, equipment, parts, plans or work orders. The demo loop keeps the
 *     sample plant, in memory;
 *   - the person is the one signed in (SandMan), found in the users list by
 *     name, as the server finds them; ORBIX's "Viewing as" is hidden inside
 *     MyOrbix anyway;
 *   - no fonts from the internet: SandMan's Frutiger (sandman/frutiger.css).
 *
 * Each change is an exact replacement that must match, so a new ORBIX drop
 * that moved something stops this script instead of giving a half-working copy.
 *
 * Output: frontend/app/sandman/orbix/legacy.html.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = process.argv[2]
if (!source) {
  console.error('Usage: node port-legacy.mjs "<folder holding mnt/legacy.html>"')
  process.exit(1)
}
const input = join(source, 'mnt', 'legacy.html')
if (!existsSync(input)) {
  console.error(`Not found: ${input}`)
  process.exit(1)
}
const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'app', 'sandman', 'orbix')

let text = readFileSync(input, 'utf8').replace(/\r\n/g, '\n')

const misses = []
/** Replace `from` with `to`, exactly `count` times. */
function swap(from, to, count = 1) {
  const found = text.split(from).length - 1
  if (found !== count) { misses.push(`swap: expected ${count} × ${JSON.stringify(from.slice(0, 90))}, found ${found}`); return }
  text = text.split(from).join(to)
}
/** Replace everything from `start` up to (not including) `end`; both must be there once. */
function cut(start, end, to) {
  const a = text.indexOf(start)
  if (a < 0 || text.indexOf(start, a + 1) >= 0) { misses.push(`cut: start not found once: ${JSON.stringify(start.slice(0, 70))}`); return }
  const b = text.indexOf(end, a + start.length)
  if (b < 0) { misses.push(`cut: end not found: ${JSON.stringify(end.slice(0, 70))}`); return }
  text = text.slice(0, a) + to + text.slice(b)
}

// 21 Dec: ORBIX is MyOrbix on screen. Names in code (ORBIX_MNT_GO, orbix-mnt-v2) stay.
text = text.replace(/(?<![\w.\-])ORBIX(?![\w\-]|\.\w)/g, 'MyOrbix')

/* ------------------------------------------------------------ the store --*/

// The loop's store (the same one as the Maintenance page), loaded first; the page's script waits for it.
cut('<link rel="preconnect" href="https://fonts.googleapis.com">', '\n<style>',
  '<link rel="stylesheet" href="../frutiger.css">\n<script src="mnt-store.js"></script>')
swap('<script>\n{\n', '<script type="text/x-orbix" id="dlMain">\n{\n')
swap('</body>', `<script>
/* Digital Loop (port-legacy.mjs): the page starts once the loop's record has arrived. */
ORBIX_SVC.use('db').then(function () {
  var s = document.createElement('script')
  s.textContent = document.getElementById('dlMain').textContent
  document.body.appendChild(s)
})
</script>
</body>`)

swap('try { S = JSON.parse(localStorage.getItem(KEY)); } catch(e) { S = null; }',
  'try { S = JSON.parse(ORBIX_KV.getItem(KEY)); } catch(e) { S = null; }')
// A saved loop: ORBIX's settings without the sample plant. The demo loop: ORBIX's sample plant.
swap("if (!S || S.v !== 5 || S.demo !== '11dec-a') { S = seedData(); demoFill(S); S.demo = '11dec-a'; fresh = true; }",
  "if (!window.ORBIX_DEMO) S = dlBase(S);\n" +
  "else if (!S || S.v !== 5 || S.demo !== '11dec-a') { S = seedData(); demoFill(S); S.demo = '11dec-a'; fresh = true; }")
swap('/* ---------------- state ---------------- */\n', `/* ---------------- state ---------------- */
/* Digital Loop (port-legacy.mjs): a saved loop's record, filled out with ORBIX's settings (the sample's lists left empty).
   Users from SandMan have no id: they are given one here, kept out of what is saved (the server matches people by name). */
const DL_ALIAS = {planner:'Maintenance Engineer', store:'Store Manager', manager:'Maintenance Manager', tech:'Technician'};
function dlFix(o){
  (o.users||[]).forEach(u=>{ if (!u.id) Object.defineProperty(u, 'id', {value:'sm:'+(u.sm||u.name), enumerable:false, writable:true, configurable:true}); u.role = DL_ALIAS[u.role] || u.role || ''; });
  (o.events||[]).forEach(e=>{ e.to = (e.to||[]).map(r=>DL_ALIAS[r]||r); });
  return o;
}
function dlBase(had){
  if (had && had.v === 5 && had.demo === '11dec-a') return dlFix(had);
  const B = seedData(); ['users','eq','mats','SAPX','plans','wos','proc','log'].forEach(k=>{ B[k] = []; }); B.conds = [];
  const o = Object.assign(B, had||{}); o.v = 5; o.demo = '11dec-a';
  ['users','eq','mats','SAPX','plans','wos','proc','log','comm','events','types'].forEach(k=>{ if (!Array.isArray(o[k])) o[k] = B[k] || []; });
  return dlFix(o);
}
let DL_LAST = null;
`)
swap('const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e) {} };',
  'const save = () => { try { const v = JSON.stringify(S); DL_LAST = v; ORBIX_KV.setItem(KEY, v); } catch(e) {} };')
// What other people change arrives from the server: shown as ORBIX shows a change made in another tab.
swap("window.addEventListener('storage', e => { if (e.key===KEY && e.newValue){ try { S = JSON.parse(e.newValue); render(); } catch(x){} } });",
  "DL_LAST = ORBIX_KV.getItem(KEY);\nsetInterval(() => { const v = ORBIX_KV.getItem(KEY); if (v && v !== DL_LAST){ DL_LAST = v; try { S = window.ORBIX_DEMO ? JSON.parse(v) : dlBase(JSON.parse(v)); render(); } catch(x){} } }, 1500);")
swap("{ try{ localStorage.removeItem(KEY); }catch(e){} location.reload(); }",
  "{ try{ ORBIX_KV.removeItem(KEY); }catch(e){} location.reload(); }")

/* ------------------------------------------------------- who is signed in --*/

// The person signed in to SandMan, found in the users list by name (as the server finds them). Not listed:
// or listed with no role yet: the role the server gives them (a Digital Loop administrator is Maintenance Manager), or none (view only).
swap("let ME = (()=>{ try { return localStorage.getItem(KEY+'-who') || 'u1'; } catch(e) { return 'u1'; } })();",
  "let ME = window.ORBIX_DEMO ? (()=>{ try { return localStorage.getItem(KEY+'-who') || 'u1'; } catch(e) { return 'u1'; } })()\n" +
  "  : (()=>{ const m = (window.ORBIX_ME && ORBIX_ME()) || {}, n = String(m.name||'').trim().toLowerCase(), u = (S.users||[]).find(x=>x.active!==false && String(x.name||'').trim().toLowerCase()===n); return u && u.role ? u.id : '__me'; })();\n" +
  "const DL_ME = () => { const m = (window.ORBIX_ME && ORBIX_ME()) || {}; return {id:'__me', name:m.name||'You', role:DL_ALIAS[m.role]||m.role||'', dept:'', email:'', phone:'', active:true}; };")
swap("const U = id => S.users.find(u=>u.id===id) || {name:id,role:''};",
  "const U = id => S.users.find(u=>u.id===id) || (id==='__me' ? DL_ME() : {name:id,role:''});")

/* ------------------------------------------------------------- the page --*/

// Inside MyOrbix the page finds ORBIX's studio frame (#app) around it and hides its own top bar and side menu
// ('emb'): the shell's menu is the way around. Digital Loop's side panel is that menu, so the page hides them
// whenever it is in a frame. Reading the studio's machines (EMB) stays off: the equipment is the Maintenance page's.
swap("if (EMB) document.documentElement.classList.add('emb');",
  "if (EMB || window.parent !== window) document.documentElement.classList.add('emb');")

// 21 Dec (asked for): Plant communication is not offered in Digital Loop. Two of its notices are Maintenance email
// alerts instead, in the same table as the work-order events: "Initial notice" (sent by the server the set days before
// a work order's planned date, services/maint-stock.js) and "NPD announcement" (sent by the Maintenance page when an
// NPD is marked). ORBIX moves NPD announcement the other way on every load, so that step keeps it where it is.
swap("if (S.events){ const old=S.events.find(e=>e.k==='npd'); S.events=S.events.filter(e=>e.k!=='npd');",
  "if (S.events){ const old=S.events.find(e=>e.k==='npd');")
swap('/* jobs already approved with a machine stop were agreed with production */', `/* Digital Loop: Initial notice and NPD announcement are Maintenance email alerts (Plant communication is not offered) */
if (S.events){ const C=S.comm||[], mv=(k,name,to)=>{ if(S.events.some(e=>e.k===k)) return; const c=C.find(x=>x.k===k)||{};
    S.events.push(Object.assign({k,name,to:(c.to||to).slice(),mails:(c.mails||[]).slice(),on:c.on!==false},c.off!=null?{off:+c.off}:{})) };
  mv('d7','Initial notice',['Plant Manager','Production Manager']); mv('npd','NPD announcement',['Plant Manager','Production Manager','Maintenance Manager']); }
/* jobs already approved with a machine stop were agreed with production */`)

// No coloured bar on the left of a selected item (Role & access list, PM plan rows): the highlight is enough.
swap('.rc-i.on{background:#F3F8E8;box-shadow:inset 3px 0 0 #5F7B17}', '.rc-i.on{background:#F3F8E8}')
swap('.pmx tr.pmx-r.on td:first-child{box-shadow:inset 3px 0 0 var(--pri)}', '', 2)
swap('<!DOCTYPE html>','<!DOCTYPE html><!-- Ported from ORBIX mnt/legacy.html by frontend/studio/port-legacy.mjs — do not edit by hand. -->')

if (misses.length) {
  console.error(`${misses.length} change(s) no longer fit this drop:\n  ` + misses.join('\n  '))
  process.exit(1)
}
for (const gone of ['localStorage.getItem(KEY)', 'localStorage.setItem(KEY,', 'localStorage.removeItem(KEY)', 'fonts.googleapis']) {
  if (text.includes(gone)) throw new Error(`legacy.html still has ${gone}`)
}
writeFileSync(join(out, 'legacy.html'), text)
console.log('Wrote', join(out, 'legacy.html'))
