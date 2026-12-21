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
 *   - no tour and no "What's new" button: it was taken out of Digital Loop;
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


/**
 * ORBIX is "MyOrbix" from its 21 Dec drop on, wherever a person reads it. The
 * changes below match the text as it was, so the name is put back on reading
 * and renamed again on writing, by ORBIX's own rule: the whole word, not joined
 * to a letter, digit, "_", "." or "-", so code names (ORBIX_*, orbix-*.js) stay.
 */
const unrename = t => t.replace(/(?<![\w.\-])MyOrbix(?![\w.\-])/g, 'ORBIX')
const rename = t => t.replace(/(?<![\w.\-])ORBIX(?![\w.\-])/g, 'MyOrbix')
let js = unrename(readFileSync(join(source, 'assets', 'kpi.js'), 'utf8'))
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
// No "✦ What's new" button: with nowhere to put it, ORBIX adds none.
swap("var r0 = document.querySelector('.hb .r')", 'var r0 = null')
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

// Component spec limits in every process, not only where traceability is (Moulding, Pouring, Muller):
// Sand preparation, Return sand & cooling, Shakeout… are listed too.
swap("}).filter(function (p) { return p.mem.some(function (b) { return /moulding_line|pouring|muller_pan|sand_muller|intensive_mixer|mixer/i.test(b.type || '') && !/motor|drive/i.test(b.type || '') }) }).sort(",
  "}).filter(function (p) { return p.mem.length }).sort(")
// A process may use another process's groups ("Same groups as Moulding") or keep its own, and a process with no
// traced machine takes its running component from another one — by default the muller (the biggest share in the
// batch), since the sand prepared now goes into that batch. Server: backend/src/services/component-limits.js.
swap("  function csGroups(key) { var pk = csPKey(key); if (!pk) return [];",
  String.raw`  var CS_MIXRE = /muller_pan|sand_muller|intensive_mixer|mixer/i, CS_TRRE = /moulding_line|pouring|muller_pan|sand_muller|intensive_mixer|mixer/i;
  function csTraced(b) { return CS_TRRE.test(b.type || '') && !/motor|drive/i.test(b.type || '') }
  /* where a process's groups live: its own, or the process it shares them from (one step, never a chain) */
  function csGSrc(pk) { var C = S.cspec || {}, s = C[pk] && C[pk].share; if (!s || s === pk || !csScope(s) || (C[s] || {}).share) return pk; return s }
  /* where a process takes its running component from when its machines are not traced: 'mix', 'p_<area>' or 'none' */
  function csFollowKey(pk) { var d = (S.cspec || {})[pk] || {}, sc = csScope(pk); if (!sc) return 'none'; if (d.cfrom) return d.cfrom; return sc.mem.some(csTraced) ? 'none' : 'mix' }
  function csFollow(pk) { var f = csFollowKey(pk), src, nm; if (!f || f === 'none' || f === pk) return null;
    if (f === 'mix') { src = K().blocks().filter(function (b) { return csTraced(b) && CS_MIXRE.test(b.type || '') }); nm = src[0] ? src[0].name : 'the muller' }
    else { var sc = csScope(f); if (!sc) return null; src = sc.mem.slice().sort(function (a, b) { return (CS_MIXRE.test(b.type || '') ? 1 : 0) - (CS_MIXRE.test(a.type || '') ? 1 : 0) }); nm = sc.name }
    for (var i = 0; i < src.length; i++) { var c = csTraceComp(src[i].id); if (c) return { cid: c, from: nm } } return null }
  function csLinkBar(sc) { if (sc.mode !== 'process') return ''; var C = S.cspec || {}, ps = csProcs(), me = sc.key, src = csGSrc(me);
    var users = ps.filter(function (p) { var x = C['p_' + p.id]; return x && x.share === me }).map(function (p) { return p.name });
    var opts = '<option value="">Own groups</option>' + ps.filter(function (p) { var k = 'p_' + p.id; return k !== me && !(C[k] && C[k].share) }).map(function (p) { var k = 'p_' + p.id; return '<option value="' + h(k) + '"' + (src === k ? ' selected' : '') + '>Same groups as ' + h(p.name) + '</option>' }).join('');
    var gsel = users.length ? '<span class="cs2-lkv">Own groups</span><span class="kd-mute">Also used by ' + h(users.join(', ')) + '</span>' : '<select data-cs="share" aria-label="Component groups">' + opts + '</select>' + (src !== me ? '<button type="button" class="kd-btn" data-cs="pickp" data-k="' + h(src) + '">Edit the groups in ' + h(csScope(src).name) + '</button>' : '<span class="kd-mute">Groups made here, for this process only</span>');
    var traced = sc.mem.some(csTraced), fk = csFollowKey(me), fw = traced ? null : csFollow(me), fsel;
    if (traced) fsel = '<span class="cs2-lkv">Component traceability</span><span class="kd-mute">machine by machine</span>';
    else fsel = '<select data-cs="cfrom" aria-label="Running component">' + [['mix', 'Same as the muller (biggest share in the batch)']].concat(ps.filter(function (p) { return 'p_' + p.id !== me && p.mem.some(csTraced) }).map(function (p) { return ['p_' + p.id, 'Same as ' + p.name] })).concat([['none', 'None (normal limits only)']]).map(function (o) { return '<option value="' + h(o[0]) + '"' + (fk === o[0] ? ' selected' : '') + '>' + h(o[1]) + '</option>' }).join('') + '</select><span class="kd-mute">' + (fk === 'none' ? 'Tags of ' + h(sc.name) + ' keep their normal limits' : fw ? 'Now: ' + h(fw.cid) + (csCompName(fw.cid) ? ' · ' + h(csCompName(fw.cid)) : '') : 'Nothing running there now') + '</span>';
    return '<section class="cs2-card cs2-link"><div class="cs2-lk"><span class="cs2-lkl">Component groups</span>' + gsel + '</div><div class="cs2-lk"><span class="cs2-lkl">Running component</span>' + fsel + '</div></section>' }
  function csGroups(key) { var pk = csPKey(key); if (!pk) return []; pk = csGSrc(pk);`)
swap("return cid ? { cid: cid, by: 'hand' } : null }",
  "if (cid) return { cid: cid, by: 'hand' }; var fw = csFollow(csPKey(ek)); return fw ? { cid: fw.cid, by: 'follow', from: fw.from } : null }")
swap("o.push({ b: b, cid: rc.cid, g: g, by: rc.by })", "o.push({ b: b, cid: rc.cid, g: g, by: rc.by, from: rc.from })")
swap("(r.by === 'hand' ? ' <small class=\"kd-mute\">(chosen by hand)</small>' : '')",
  "(r.by === 'hand' ? ' <small class=\"kd-mute\">(chosen by hand)</small>' : r.by === 'follow' ? ' <small class=\"kd-mute\">(same as ' + h(r.from || '') + ')</small>' : '')")
// The bar under the process header; a process using another's groups edits them there, not here.
swap("if (!G.length && sc.mode === 'process') return head +",
  "head += csLinkBar(sc); var shared = sc.mode === 'process' && csGSrc(sc.key) !== sc.key; if (shared && !G.length) return head + '<section class=\"cs2-card\"><p class=\"kd-mute\" style=\"margin:0\">' + h(csScope(csGSrc(sc.key)).name) + ' has no groups yet. Add them there, then set the limits of ' + h(sc.name) + ' here.</p></section>'; if (!G.length && sc.mode === 'process') return head +")
swap("    if (!G.length) return head;", "    if (shared) gbox = '';\n    if (!G.length) return head;")
swap("      if (t.dataset.cs === 'runby')",
  "      if (t.dataset.cs === 'share') { d.share = t.value || ''; CS.gopen = null; audit('Component groups', t.value ? 'Same groups as ' + ((csScope(t.value) || {}).name || t.value) : 'Own groups', sc.name); save(); csCheck(); return csPage() }\n" +
  "      if (t.dataset.cs === 'cfrom') { d.cfrom = t.value; audit('Running component from', t.selectedOptions[0] ? t.selectedOptions[0].textContent : t.value, sc.name); save(); csCheck(); return csPage() }\n" +
  "      if (t.dataset.cs === 'runby')")

// Component Master: Sand weight (kg) per component — sand in one mould of it. Component traceability uses it
// (ORBIX CHANGES 10 Dec, "Sand per mould … from the Component Master"); the server hands it to the trace page
// with its settings (backend routes/trace.js sandOf). Edited in the dialog, read from and written to Excel.
swap("['cav', 'Cavities', 'number']];", "['cav', 'Cavities', 'number'], ['sand', 'Sand weight (kg)', 'number']];")
swap("<th>Cavities</th><th></th>", "<th>Cavities</th><th>Sand weight (kg)</th><th></th>")
swap("'</td><td>' + h(c.cav == null ? '' : c.cav) + '</td><td style=\"white-space:nowrap\">'",
  "'</td><td>' + h(c.cav == null ? '' : c.cav) + '</td><td>' + h(c.sand == null ? '' : c.sand) + '</td><td style=\"white-space:nowrap\">'")
swap("{ err = 'Weight cannot be negative and cavities must be a whole number.'; return draw() }",
  "{ err = 'Weight cannot be negative and cavities must be a whole number.'; return draw() }\n        if (c.sand != null && !(c.sand > 0 && c.sand < 100000)) { err = 'Sand weight must be a number of kg above 0.'; return draw() }\n        if (c.bunch != null && !(c.bunch >= 0 && c.bunch < 100000)) { err = 'Bunch weight must be a number of kg, 0 or more.'; return draw() }\n        if (c.cwt != null && !(c.cwt >= 0 && c.cwt < 100000)) { err = 'Core weight must be a number of kg, 0 or more.'; return draw() }")
swap("cav: g(/^cavities/) }", "cav: g(/^cavities/), sand: g(/^sand (weight|per mou?ld)/), bunch: g(/^bunch weight/), cwt: g(/^core weight/) }")
swap("type: g(/types? of cores/)", "type: g(/types? of cores?/)")
swap("c[k] = typeof v === 'string' ? v.trim() : v } });",
  "c[k] = typeof v === 'string' ? v.trim() : v } }); if (c.sand !== undefined) { var sw = parseFloat(String(c.sand).replace(',', '.')); if (sw > 0 && sw < 100000) c.sand = sw; else delete c.sand } ['bunch', 'cwt'].forEach(function (k) { if (c[k] === undefined) return; var n = parseFloat(String(c[k]).replace(',', '.')); if (n >= 0 && n < 100000) c[k] = n; else delete c[k] });")
swap("var M = [['Component ID', 'Component Name', 'Metal Grade', 'Pouring Temperature (C)', 'Pouring Time (seconds)']];",
  "var M = [['Component ID', 'Component Name', 'Metal Grade', 'Pouring Temperature (C)', 'Pouring Time (seconds)', 'Sand Weight (Kg)', 'Bunch Weight (Kg)', 'Type of Core', 'Core Weight (Kg)']];")
swap("M.push([c.id, c.name, c.grade || '', c.pt || '', c.ptime || ''])", "M.push([c.id, c.name, c.grade || '', c.pt || '', c.ptime || '', c.sand == null ? '' : c.sand, c.bunch == null ? '' : c.bunch, c.type || '', c.cwt == null ? '' : c.cwt])")

// Component Master (12 Dec): Bunch weight (kg) after Weight; "Cores" is now "Type of core", followed by Core weight (kg).
swap("['wt', 'Weight (kg)', 'number'],", "['wt', 'Weight (kg)', 'number'], ['bunch', 'Bunch weight (kg)', 'number'],")
swap("['type', 'Cores', 'text', 'Shell & Cold box'],", "['type', 'Type of core', 'text', 'Shell & Cold box'], ['cwt', 'Core weight (kg)', 'number'],")
swap("<th>Weight (kg)</th><th>Pouring temp (°C)</th><th>Pouring time (s)</th><th>Cores</th>",
  "<th>Weight (kg)</th><th>Bunch weight (kg)</th><th>Pouring temp (°C)</th><th>Pouring time (s)</th><th>Type of core</th><th>Core weight (kg)</th>")
swap("'</td><td>' + h(c.wt == null ? '' : c.wt) + '</td><td>' + h(c.pt)",
  "'</td><td>' + h(c.wt == null ? '' : c.wt) + '</td><td>' + h(c.bunch == null ? '' : c.bunch) + '</td><td>' + h(c.pt)")
swap("'</td><td>' + h(c.type) + '</td><td>'", "'</td><td>' + h(c.type) + '</td><td>' + h(c.cwt == null ? '' : c.cwt) + '</td><td>'")

const banner = `/* Ported from ORBIX assets/kpi.js by frontend/studio/port-kpi.mjs — do not edit by hand; edit the port script and run it again. */\n`
writeFileSync(join(out, 'kpi.js'), banner + rename(js))
writeFileSync(join(out, 'kpi.css'), css)
console.log(`kpi.js ${Math.round(js.length / 1024)} KB · kpi.css ${Math.round(css.length / 1024)} KB → ${out}`)
