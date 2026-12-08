#!/usr/bin/env node
/**
 * Bring ORBIX's Equipment KPI module into Digital Loop.
 *
 *   node frontend/studio/port-kpi.mjs "<ORBIX_App_Source folder>"
 *
 * ORBIX ships `assets/kpi.js` + `assets/kpi.css`: the KPIs tab in the
 * equipment panel, the KPI library, Equipment KPI alerts and Component spec
 * limits. It was written for ORBIX's app shell — the studio in an iframe
 * (`#app`), pages switched with `.view`, the header's `.mod` tabs, and a
 * browser-side document store. Digital Loop has none of those: the studio is
 * this page, Administration is sandman/admin.mjs, and what is kept belongs in
 * the database.
 *
 * So the module is taken as it is and only its joints are changed, each by an
 * exact replacement that must match — a new ORBIX drop that moved something
 * stops this script rather than producing a half-working copy:
 *
 *   - the studio is `window`, not the iframe's window;
 *   - its store is sandman/kpi.mjs (the kpi_doc table through /kpi-docs), and
 *     every snapshot replaces what it had — a loop with no KPIs shows none,
 *     not the last loop's;
 *   - no copying "this browser's KPIs" into a loop that has none;
 *   - its pages are `.ox-view` sections inside the Administration page, and
 *     "‹ Administration" / "open in the Live Cockpit" go through sandman/kpi.mjs;
 *   - example KPIs and the sample Component Master are added on the demo
 *     loop only, never to a plant's loop;
 *   - no tour on its own; "✦ What's new" sits in the ORBIX header;
 *   - ORBIX's own Administration control centre is left out: admin.mjs is it.
 *
 * Output: frontend/app/sandman/orbix/kpi.js and kpi.css.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = process.argv[2]
if (!source) {
  console.error('Usage: node port-kpi.mjs "<ORBIX_App_Source folder>"')
  process.exit(1)
}
const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'app', 'sandman', 'orbix')

let js = readFileSync(join(source, 'assets', 'kpi.js'), 'utf8')
const css = readFileSync(join(source, 'assets', 'kpi.css'), 'utf8')

/** Replace `from` with `to`, exactly `count` times — or stop. */
function swap(from, to, count = 1) {
  const found = js.split(from).length - 1
  if (found !== count) throw new Error(`Expected ${count} × ${JSON.stringify(from.slice(0, 80))}, found ${found}`)
  js = js.split(from).join(to)
}

// ORBIX's control centre (it renders #v-admin of its shell). admin.mjs is that page here.
const cut = js.indexOf('/* ===== Administration · Control centre (design B) ===== */')
if (cut < 0) throw new Error('Control centre block not found')
js = js.slice(0, cut).trimEnd() + '\n'

// The studio is this window.
swap("function W() { var f = document.getElementById('app'); return f && f.contentWindow }", 'function W() { return window }')
swap("function claudeObj() {", 'function claudeObj() { return window.__dlKpiStore || null;')

// The browser cache is per foundry, and only a cache.
swap("var KEY = 'orbix.kpi.v1'", "var KEY = window.__dlKpiKey || 'orbix.kpi.v1'")
swap('var empty = !Object.keys(LAST).length;', 'var empty = false;')
swap('if (GOT.kpis || q.size) S.kpis = a;', 'S.kpis = a;')
swap('if (GOT.typelib || q.size) S.typeLib = T;', 'S.typeLib = T;')
swap('if (GOT.nameplate || q.size) S.nameplate = N;', 'S.nameplate = N;')
swap('if (GOT.audit || q.size) S.audit = A;', 'S.audit = A;')
swap('if (GOT.cspec || q.size) S.cspec = C;', 'S.cspec = C;')
swap("S.seeded = !!x.seeded } done('meta')", "S.seeded = !!x.seeded } else S.seeded = false; done('meta')")

// Examples only on the demo loop.
swap('function seed() { if (!READY || S.seeded) return;', 'function seed() { if (!READY || S.seeded || !window.__dlKpi.demo()) return;')
swap('function csSeed() { if (READY', 'function csSeed() { if (window.__dlKpi.demo() && READY')

// Pages inside the Administration page.
swap("document.querySelectorAll('.view')", "document.querySelectorAll('#dlAdmPage .ox-view')", 3)
swap("sec.className = 'view'", "sec.className = 'ox-view'")
swap("s2.className = 'view'", "s2.className = 'ox-view'")
swap("s3.className = 'view'", "s3.className = 'ox-view'")
swap("document.getElementById('v-admin')", "document.getElementById('dlAdmHome')", 3)
swap(" show('admin')", ' __dlKpi.back()', 2)
swap(" show('cockpit')", ' __dlKpi.cockpit()', 2)
swap(' studio(function', ' __dlKpi.studio(function')
swap(`var m = document.querySelector('.mod[data-v="admin"]'); if (m) m.click(); return`, '__dlKpi.back(); return')
swap("PCSS.href = 'assets/kpi.css'", "PCSS.href = 'sandman/orbix/kpi.css'")

// The tour: on request only, placed against this page.
swap("f = document.getElementById('app').getBoundingClientRect()", 'f = { left: 0, top: 0 }')
swap(`prect('.mod[data-v="admin"]')`, `prect('[data-ox="admin"]')`)
swap("if (document.getElementById('v-cockpit').classList.contains('on') && !document.body.classList.contains('pub-on') && !DL) tourStart()", 'void 0')
swap("document.querySelector('.hb .r')", "document.querySelector('#oxHeader .ox-r')")
swap("nb.className = 'chip fsb'", "nb.className = 'ox-chip'")

// Component spec limits has no backend yet: say where it is really kept.
{
  const a = js.indexOf('function csPage'), b = js.indexOf('function csPendHTML')
  const part = js.slice(a, b)
  if (a < 0 || b < 0 || part.split('syncLabel()').length !== 2) throw new Error('csPage syncLabel not found once')
  js = js.slice(0, a) + part.replace('syncLabel()', `'<span class="kd-sync w">● Saved in this browser only, for now. Component spec limits are not stored on the server yet.</span>'`) + js.slice(b)
}

// "Read equation" goes through the Digital Loop server (kpi.mjs › reader); show its reason when it cannot.
// (Its own `ORBIX_CONFIG.equationApi` is left unset: the store's reader already reaches that server.)
swap('else { DL.err = true; DL.msg = ', 'else { DL.err = true; DL.msg = er && er.dlMessage ? er.dlMessage : ')

// A rate written as X/t (heat flow Q/t) is the symbol X_dot: draw any X_dot as Ẋ, not only m_dot.
swap(String.raw`if (id === 'm_dot') return '\\dot{m}';`,
  String.raw`if (/^[A-Za-z]+_dot$/.test(id)) return '\\dot{' + texBase(id.slice(0, -4)) + '}';`)

// Users see ORBIX, never the name of the AI service behind "Read equation".
swap('Open ORBIX inside Claude to share with your team.', 'Sign in through SandMan to share with your team.')
swap('Claude is reading the equation…', 'ORBIX is reading the equation…')
swap('Open ORBIX inside Claude to record the signed-in engineer automatically.', 'Open ORBIX from SandMan to record the signed-in engineer automatically.')
swap('Read by Claude. Check the equation below, then press Next.', 'Read by ORBIX. Check the equation below, then press Next.')
swap('Reading pictures needs permission to use Claude. Allow it, or type the formula in the box below.',
  'Reading pictures is not allowed for this account. Type the formula in the box below.')
swap('Reading pictures works only when ORBIX is opened inside Claude, not in a separate browser tab. Open the ORBIX link in Claude and try again, or type the formula below.',
  'Reading pictures is not available in this view. Open ORBIX from SandMan and try again, or type the formula below.')
swap('Claude could not be reached from this view (for example a shared or public link). Open ORBIX from your own Claude account, or type the formula below.',
  'The equation reader could not be reached. Try again in a moment, or type the formula below.')
swap('upload an equation picture for Claude to read', 'upload an equation picture for ORBIX to read')
swap('Download works when ORBIX is opened inside Claude.', 'Download is not available in this view.')

// The left side stays as written: "Q/t = …" keeps Q/t, pasted or read, and is drawn as Q/t.
swap(String.raw`m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/.exec(t);`,
  String.raw`m = /^\s*([A-Za-z_][A-Za-z0-9_\s*\/^()]*?)\s*=(?!=)\s*([\s\S]+)$/.exec(t);`)
swap('if (m) { sym = m[1]; expr = m[2] }', "if (m) { sym = m[1].replace(/\\s+/g, ''); expr = m[2] }")
swap(String.raw`try { if (window.katex && /^[A-Za-z_][A-Za-z0-9_]*$/.test(sym)) return window.katex.renderToString(texId(sym), { throwOnError: true, output: 'html' }); } catch (e) {}`,
  `try { if (window.katex) return window.katex.renderToString(texLeft(sym), { throwOnError: true, output: 'html' }); } catch (e) {}`)
swap('  function mathEq(sym, expr) {',
  '  // The left side as maths: one symbol (P_h), or an expression kept as written (Q/t).\n' +
  "  function texLeft(sym) { return /^[A-Za-z_][A-Za-z0-9_]*$/.test(sym) ? texId(sym) : toTex(sym) }\n" +
  '  function mathEq(sym, expr) {')
swap("(sym ? texId(sym) + ' = ' : '') + toTex(expr)", "(sym ? texLeft(sym) + ' = ' : '') + toTex(expr)")

// What admin.mjs reads for its numbers and opens from its cards.
swap('  load(); initUser(); startSync();',
  '  window.ORBIX_KPI = { openAdmin: openAdmin, openLibPage: openLibPage, openCspec: openCspec, tourStart: tourStart, state: function () { return S }, rerender: rerenderAll };\n' +
  '  load(); initUser(); startSync();')

const banner = `/* Ported from ORBIX assets/kpi.js by frontend/studio/port-kpi.mjs — do not edit by hand; edit the port script and run it again. */\n`
writeFileSync(join(out, 'kpi.js'), banner + js)
writeFileSync(join(out, 'kpi.css'), css)
console.log(`kpi.js ${Math.round(js.length / 1024)} KB · kpi.css ${Math.round(css.length / 1024)} KB → ${out}`)
