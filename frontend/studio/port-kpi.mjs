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

// Component spec limits (the Component Master, groups and Min / Max) are stored on the server
// like the KPIs (kpi_doc: settings/components, cspec/…), so its "saved for everyone" line is true as it is.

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

// Component spec limits and their alerts exist only where component traceability is:
// the processes holding a moulding line, a pouring line or the muller / mixer.
swap("return { id: a.id, name: t, mem: mem } }).sort(",
  "return { id: a.id, name: t, mem: mem } }).filter(function (p) { return p.mem.some(function (b) { return /moulding_line|pouring|muller_pan|sand_muller|intensive_mixer|mixer/i.test(b.type || '') && !/motor|drive/i.test(b.type || '') }) }).sort(")

// A machine that is not traced itself (a tester, a sensor) in a traced process takes the
// component of the traced machine beside it: the one with the same number, else the only one.
swap("function csCompAt(ek) { if (!ek) return null; var cid = csTraceComp(ek.slice(2)); if (cid) return { cid: cid, by: 'trace' };",
  "function csNear(bid) { var p = csProcOf(bid); if (!p) return ''; var num = function (n) { var m = /(\\d+)\\s*$/.exec(String(n || '')); return m ? +m[1] : null }, me = p.mem.filter(function (b) { return b.id === bid })[0], tr = p.mem.map(function (b) { return { b: b, c: csTraceComp(b.id) } }).filter(function (x) { return x.c }); if (!tr.length) return ''; var n = me ? num(me.name) : null, same = n == null ? [] : tr.filter(function (x) { return num(x.b.name) === n }); return same.length ? same[0].c : (tr.length === 1 ? tr[0].c : '') }\n" +
  "function csCompAt(ek) { if (!ek) return null; var cid = csTraceComp(ek.slice(2)) || csNear(ek.slice(2)); if (cid) return { cid: cid, by: 'trace' };")

// A component's name: the Component Master's, else the one Production Booking gives (orbix-trace.js).
swap("function csCompName(id) { var c = (S.comps || []).filter(function (x) { return x.id === id })[0]; return c ? c.name : '' }",
  "function csCompName(id) { var c = (S.comps || []).filter(function (x) { return x.id === id })[0]; if (c && c.name) return c.name; try { return (window.oxTraceCompName && window.oxTraceCompName(id)) || '' } catch (e) { return '' } }")
// The alert names the component: "… for component 142764-A · HYDRANT SEAT RING (Heavy blocks)".
swap("' for component ' + L.cid + (L.cn ? ' ' + L.cn : '') + ' (' + L.g + ')'", "' for component ' + L.cid + (L.cn ? ' · ' + L.cn : '') + ' (' + L.g + ')'")

// What admin.mjs reads for its numbers and opens from its cards.
swap('  load(); initUser(); startSync();',
  '  window.ORBIX_KPI = { openAdmin: openAdmin, openLibPage: openLibPage, openCspec: openCspec, tourStart: tourStart, state: function () { return S }, rerender: rerenderAll };\n' +
  '  load(); initUser(); startSync();')

// Component spec limits: Low-Low and High-High besides Min and Max, judged like a reading's own limits —
// past LL/HH Critical, past Min/Max Warning, in the outer quarter of Min–Max Cautionary.
swap("  function csOk(x) { return x && (x.lo !== '' && x.lo != null || x.hi !== '' && x.hi != null) }",
  "  function csOk(x) { return !!x && ['ll', 'lo', 'hi', 'hh'].some(function (k) { return x[k] !== '' && x[k] != null }) }\n  function csNum(x, k) { var v = x && x[k]; return v !== '' && v != null && isFinite(+v) ? +v : null }\n  function csSevOf(x, v) { if (!x || v == null || !isFinite(v)) return 0; v = +v; var ll = csNum(x, 'll'), lo = csNum(x, 'lo'), hi = csNum(x, 'hi'), hh = csNum(x, 'hh'); if ((hh != null && v >= hh) || (ll != null && v <= ll)) return 3; if ((hi != null && v > hi) || (lo != null && v < lo)) return 2; if (lo != null && hi != null && hi > lo) { var m = (lo + hi) / 2; if (v >= m + (hi - m) * 0.75 || v <= m - (m - lo) * 0.75) return 1 } return 0 }\n  function csHighSide(x, v) { var lo = csNum(x, 'lo'), hi = csNum(x, 'hi'); if (lo == null) lo = csNum(x, 'll'); if (hi == null) hi = csNum(x, 'hh'); if (lo != null && hi != null) return +v > (lo + hi) / 2; return hi != null }\n  window.__oxCSev = csSevOf;")
// The alarm on the screen takes its severity from the component's limits (sevAt decides the Fault alarm),
// and the alert says which component and group it was judged against.
swap("    tagSev = function (id, v) { if (arguments.length < 2) v = val(id); var L = window.__oxCL[id]; if (!L) return sev0(id, v); var t = REG[id]; if (!t || v == null) return 0; if (typeof alValid === 'function' && !alValid(t, v)) return 0; return (has(L.hi) && v > +L.hi) || (has(L.lo) && v < +L.lo) ? 2 : 0 };",
  "    tagSev = function (id, v) { if (arguments.length < 2) v = val(id); var L = window.__oxCL[id]; if (!L) return sev0(id, v); var t = REG[id]; if (!t || v == null) return 0; if (typeof alValid === 'function' && !alValid(t, v)) return 0; return csSevOf(L, v) };\n    if (typeof sevAt === 'function') { var sevAt0 = sevAt; sevAt = function (t, v) { var L = t && t.id && window.__oxCL[t.id]; if (!L) return sevAt0.apply(this, arguments); if (v == null || !isFinite(v)) return 0; if (typeof alValid === 'function' && !alValid(t, v)) return 0; return csSevOf(L, v) } }")
swap("    raise = function (key, sev, info) { var L = info && info.tagId && window.__oxCL[info.tagId]; if (L && sev >= 2 && String(key).indexOf('lim:') === 0) { var t = REG[info.tagId] || {}, v = info.val, hi = has(L.hi) && v > +L.hi, lim = +(hi ? L.hi : L.lo); info = Object.assign({}, info, { msg: (t.desc || info.tagId) + ' ' + (hi ? 'high' : 'low') + ' — limit ' + (typeof fmtN === 'function' ? fmtN(lim, t.d) : lim) + ' ' + (t.unit || '') + ' for component ' + L.cid + (L.cn ? ' · ' + L.cn : '') + ' (' + L.g + ')' }) } return raise0(key, sev, info) } }",
  "    raise = function (key, sev, info) { var L = info && info.tagId && window.__oxCL[info.tagId]; if (L && sev >= 1 && String(key).indexOf('lim:') === 0) { var t = REG[info.tagId] || {}, v = info.val, hi = csHighSide(L, v), lk = sev >= 3 ? (hi ? 'hh' : 'll') : (hi ? 'hi' : 'lo'), lim = csNum(L, lk), side = sev >= 3 ? (hi ? 'high-high' : 'low-low') : (hi ? 'high' : 'low'), lt = lim == null ? '' : (typeof fmtN === 'function' ? fmtN(lim, t.d) : lim) + ' ' + (t.unit || ''); info = Object.assign({}, info, { comp: { cid: L.cid, cn: L.cn || '', g: L.g }, msg: (t.desc || info.tagId) + ' ' + (sev === 1 ? 'approaching ' + (hi ? 'high' : 'low') + ' limit' + (lim == null ? '' : ' ' + lt) : side + (lim == null ? '' : ' — limit ' + lt)).trim() + ' for component ' + L.cid + (L.cn ? ' · ' + L.cn : '') + ' (' + L.g + ')' }) } return raise0(key, sev, info) } }")
// Excel: a cell may carry Low-Low and High-High besides the range — "LL 1400; 1410 - 1420; HH 1430".
swap("  function csRange(s) { s = String(s == null ? '' : s).trim(); if (!s) return null;",
  "  function csRange(s) { s = String(s == null ? '' : s).trim(); if (!s) return null; if (/;|\\b(ll|hh)\\b/i.test(s)) { var o = { ll: '', lo: '', hi: '', hh: '' }, ok = true; s.split(';').map(function (p) { return p.trim() }).filter(Boolean).forEach(function (p) { var m = /^(ll|hh)\\s*[:=]?\\s*(-?[\\d.]+)$/i.exec(p); if (m) { o[m[1].toLowerCase()] = +m[2]; return } var r = csRange0(p); if (r === undefined) { ok = false; return } if (!r) return; o.lo = r.lo; o.hi = r.hi }); return ok ? o : undefined } return csRange0(s) }\n  function csRange0(s) { s = String(s == null ? '' : s).trim(); if (!s) return null;")
swap("  function csFmt(x) { if (!x || (x.lo === '' || x.lo == null) && (x.hi === '' || x.hi == null)) return '';",
  "  function csFmt(x) { var b = csFmt0(x), ll = csNum(x, 'll'), hh = csNum(x, 'hh'); if (ll == null && hh == null) return b; return [ll == null ? '' : 'LL ' + ll, b, hh == null ? '' : 'HH ' + hh].filter(Boolean).join('; ') }\n  function csFmt0(x) { if (!x || (x.lo === '' || x.lo == null) && (x.hi === '' || x.hi == null)) return '';")
swap("if (!x) return null; return { lo: x.lo, hi: x.hi, cid: rc.cid,",
  "if (!x) return null; return { ll: x.ll, lo: x.lo, hi: x.hi, hh: x.hh, cid: rc.cid,")
swap("if (typeof v === 'number' && isFinite(v)) st = (x.lo !== '' && x.lo != null && v < +x.lo) ? 'low' : (x.hi !== '' && x.hi != null && v > +x.hi) ? 'high' : 'ok'; var r = { v: v, st: st, cid: x.cid, x: x };",
  "var sv = 0; if (typeof v === 'number' && isFinite(v)) { sv = csSevOf(x, v); st = sv >= 2 ? (csHighSide(x, v) ? 'high' : 'low') : 'ok' } var r = { v: v, st: st, sev: sv, cid: x.cid, x: x };")
// The limits table: Low-Low, Min, Max and High-High for each group and tag.
swap("'><span class=\"rg\"><input data-csv=\"' + h(g.id) + '|' + h(t) + '|lo\"",
  "'><span class=\"rg\"><input class=\"cs-x\" data-csv=\"' + h(g.id) + '|' + h(t) + '|ll\" value=\"' + h(x.ll == null ? '' : x.ll) + '\" inputmode=\"decimal\" placeholder=\"LL\" title=\"Low-Low (Critical)\" aria-label=\"' + h(g.name + ' ' + csDN(t) + ' low-low') + '\"><input data-csv=\"' + h(g.id) + '|' + h(t) + '|lo\"")
swap("placeholder=\"Max\" aria-label=\"' + h(g.name + ' ' + csDN(t) + ' max') + '\">'",
  "placeholder=\"Max\" aria-label=\"' + h(g.name + ' ' + csDN(t) + ' max') + '\"><input class=\"cs-x\" data-csv=\"' + h(g.id) + '|' + h(t) + '|hh\" value=\"' + h(x.hh == null ? '' : x.hh) + '\" inputmode=\"decimal\" placeholder=\"HH\" title=\"High-High (Critical)\" aria-label=\"' + h(g.name + ' ' + csDN(t) + ' high-high') + '\">'")
swap("x[p[2]] = v; if (x.lo === '' && x.hi === '') delete L[p[1]]; if (x.lo !== '' && x.hi !== '' && +x.lo > +x.hi) { t.classList.add('bad'); toast('Min is higher than Max') } else t.classList.remove('bad');",
  "x[p[2]] = v; if (!csOk(x)) delete L[p[1]]; var seq = ['ll', 'lo', 'hi', 'hh'].map(function (k) { return csNum(x, k) }).filter(function (y) { return y != null }); if (seq.some(function (y, i) { return i && y < seq[i - 1] })) { t.classList.add('bad'); toast('Limits must run Low-Low ≤ Min ≤ Max ≤ High-High') } else t.classList.remove('bad');")
swap("(p[2] === 'lo' ? 'min' : 'max')",
  "({ ll: 'low-low', lo: 'min', hi: 'max', hh: 'high-high' }[p[2]] || p[2])")
// An uploaded sheet keeps Low-Low and High-High.
swap("if (v) L[t] = { lo: v.lo, hi: v.hi };",
  "if (v) L[t] = { ll: v.ll == null ? '' : v.ll, lo: v.lo, hi: v.hi, hh: v.hh == null ? '' : v.hh };")

// studioPatch runs as its own script in the page (KPI_HOOK injects studioPatch.toString()), outside this module:
// it carries its own copy of the component severity helpers.
swap("    var sev0 = tagSev, raise0 = raise, has = function (x) { return x !== '' && x != null };",
  "    var sev0 = tagSev, raise0 = raise, has = function (x) { return x !== '' && x != null };\n    function csNum(x, k) { var v = x && x[k]; return v !== '' && v != null && isFinite(+v) ? +v : null } function csSevOf(x, v) { if (!x || v == null || !isFinite(v)) return 0; v = +v; var ll = csNum(x, 'll'), lo = csNum(x, 'lo'), hi = csNum(x, 'hi'), hh = csNum(x, 'hh'); if ((hh != null && v >= hh) || (ll != null && v <= ll)) return 3; if ((hi != null && v > hi) || (lo != null && v < lo)) return 2; if (lo != null && hi != null && hi > lo) { var m = (lo + hi) / 2; if (v >= m + (hi - m) * 0.75 || v <= m - (m - lo) * 0.75) return 1 } return 0 } function csHighSide(x, v) { var lo = csNum(x, 'lo'), hi = csNum(x, 'hi'); if (lo == null) lo = csNum(x, 'll'); if (hi == null) hi = csNum(x, 'hh'); if (lo != null && hi != null) return +v > (lo + hi) / 2; return hi != null }")

const banner = `/* Ported from ORBIX assets/kpi.js by frontend/studio/port-kpi.mjs — do not edit by hand; edit the port script and run it again. */\n`
writeFileSync(join(out, 'kpi.js'), banner + js)
writeFileSync(join(out, 'kpi.css'), css)
console.log(`kpi.js ${Math.round(js.length / 1024)} KB · kpi.css ${Math.round(css.length / 1024)} KB → ${out}`)
