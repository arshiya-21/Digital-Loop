#!/usr/bin/env node
/**
 * Bring ORBIX's language switch (English / 中文 / 日本語 / Deutsch) into Digital Loop.
 *
 *   node frontend/studio/port-i18n.mjs "<ORBIX_App_Source folder>"
 *
 * ORBIX ships `assets/i18n.js` (the switch, and a watcher that swaps the text of
 * the page for the chosen language) and `assets/i18n-dict.js` (the built-in
 * dictionary for the core screens). The language is the person's own, kept in
 * their browser ('orbix.lang'), as ORBIX does.
 *
 * Changed here, each by an exact replacement that must match, so a new ORBIX drop
 * that moved something stops this script instead of giving a half-working copy:
 *
 *   i18n.js
 *     - equipment names and tag names are never translated: ORBIX finds them in
 *       its studio iframe (`#app` → __oxK); here the studio is this page, so they
 *       come from its own REG and DOC;
 *     - the switch is placed by sandman/orbix-shell.mjs in Digital Loop's header,
 *       not looked for in ORBIX's (`.hb .r`).
 *     Strings the dictionary does not have stay in English: ORBIX asks Claude for
 *     them only when it runs inside claude.ai, which Digital Loop never does.
 *   i18n-dict.js
 *     - "Digital Twin" (ORBIX renamed the Live Cockpit on 10 Dec; its dictionary
 *       still has only the old name).
 *
 * Output: frontend/app/sandman/orbix/i18n.js and i18n-dict.js.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = process.argv[2]
if (!source) {
  console.error('Usage: node port-i18n.mjs "<ORBIX_App_Source folder>"')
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

/* ================================================================== i18n.js */
text = readFileSync(join(source, 'assets', 'i18n.js'), 'utf8').replace(/\r\n/g, '\n')

// Names on the loop are the plant's: the studio is this page, so its REG and DOC say which they are.
swap("  function refreshProt() { try { var f = document.getElementById('app'), K = f && f.contentWindow && f.contentWindow.__oxK; if (!K) return; var R = K.reg(); Object.keys(R).forEach(function (id) { PROT[id] = 1; var t = R[id]; }); K.blocks().forEach(function (b) { if (b.name && !/\\s/.test(b.name)) PROT[b.name] = 1 }) } catch (e) {} }",
  "  function refreshProt() { try { var R = typeof REG !== 'undefined' && REG ? REG : {}, Bk = typeof DOC !== 'undefined' && DOC && DOC.blocks ? DOC.blocks : [];\n" +
  "    Object.keys(R).forEach(function (id) { PROT[id] = 1; var t = R[id]; if (t && t.name) PROT[t.name] = 1 }); Bk.forEach(function (b) { if (b.name) PROT[b.name] = 1 }) } catch (e) {} }")

// The switch goes where sandman/orbix-shell.mjs puts it; ORBIX's header and sign-in page are not here.
// The page is watched only once a language other than English is chosen: the Digital Twin changes its
// text many times a second, and in English there is nothing to translate.
swap("  function start() { watch(document); var r = document.querySelector('.hb .r'); if (r) mountSwitch(r, r.querySelector('.chip.pl') || r.firstChild); else if (document.querySelector('main.card')) mountSwitch(document.body, null, 'oxl-login'); if (L !== 'en') pullDb(L).then(all) }",
  "  function start() { if (L !== 'en') { watch(document); pullDb(L).then(all) } }")
swap("  function set(l) { L = l; used = used || l !== 'en';",
  "  function set(l) { L = l; used = used || l !== 'en'; if (l !== 'en') watch(document);")

const banner = '/* Ported from ORBIX assets/i18n.js by frontend/studio/port-i18n.mjs — do not edit by hand; edit the port script and run it again. */\n'
writeFileSync(join(out, 'i18n.js'), banner + text)
const i18nKB = Math.round(text.length / 1024)

/* ============================================================= i18n-dict.js */
text = readFileSync(join(source, 'assets', 'i18n-dict.js'), 'utf8').replace(/\r\n/g, '\n')
const sandbox = { window: {} }
new Function('window', text)(sandbox.window)
const D = sandbox.window.ORBIX_DICT
if (!D || !D.zh || !D.ja || !D.de) throw new Error('i18n-dict.js no longer sets window.ORBIX_DICT with zh, ja and de')

// The Live Cockpit is the Digital Twin since 10 Dec.
const TWIN = {
  zh: { 'Digital Twin': '数字孪生', 'Opening Digital Twin…': '正在打开数字孪生…' },
  ja: { 'Digital Twin': 'デジタルツイン', 'Opening Digital Twin…': 'デジタルツインを開いています…' },
  de: { 'Digital Twin': 'Digitaler Zwilling', 'Opening Digital Twin…': 'Digitaler Zwilling wird geöffnet…' },
}
for (const l of Object.keys(TWIN)) for (const [k, v] of Object.entries(TWIN[l])) if (D[l][k] == null) D[l][k] = v

writeFileSync(join(out, 'i18n-dict.js'),
  '/* Ported from ORBIX assets/i18n-dict.js by frontend/studio/port-i18n.mjs — do not edit by hand; edit the port script and run it again. */\n' +
  'window.ORBIX_DICT=' + JSON.stringify(D) + ';\n')
console.log(`i18n.js ${i18nKB} KB · i18n-dict.js ${Object.keys(D.zh).length} phrases per language → ${out}`)
