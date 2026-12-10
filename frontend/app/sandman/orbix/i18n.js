/* Ported from ORBIX assets/i18n.js by frontend/studio/port-i18n.mjs — do not edit by hand; edit the port script and run it again. */
/* ORBIX language layer: English / 中文 / 日本語 / Deutsch.
   Built-in dictionary for the core screens; anything else is translated once by Claude (when ORBIX runs inside Claude)
   and saved for everyone. Equipment names, tag IDs, tag display names and formulas are never translated. */
(function () {
  if (window.ORBIX_I18N) return;
  var LANGS = [['en', 'English'], ['zh', '中文 · Chinese'], ['ja', '日本語 · Japanese'], ['de', 'Deutsch · German']];
  var NAMES = { zh: 'Simplified Chinese', ja: 'Japanese', de: 'German' };
  var KEY = 'orbix.lang', CK = 'orbix.i18n.v1.';
  var L = 'en'; try { L = localStorage.getItem(KEY) || 'en' } catch (e) {}
  if (!LANGS.some(function (x) { return x[0] === L })) L = 'en';
  var D = window.ORBIX_DICT || {}, CACHE = {}, MISS = {}, FAIL = {}, DOCS = [], PROT = {}, used = L !== 'en';
  var NUM = /\d+(?:[.,]\d+)*/g, SKIPSEL = 'script,style,textarea,code,kbd,pre,.kd-math,.kd-mono,.kd-sym,[data-noi18n],[contenteditable=""],[contenteditable=true]';
  function cache(l) { if (CACHE[l]) return CACHE[l]; var m = {}; try { m = JSON.parse(localStorage.getItem(CK + l) || '{}') } catch (e) {} return (CACHE[l] = m) }
  function saveCache(l) { try { localStorage.setItem(CK + l, JSON.stringify(cache(l))) } catch (e) {} }
  function refreshProt() { try { var R = typeof REG !== 'undefined' && REG ? REG : {}, Bk = typeof DOC !== 'undefined' && DOC && DOC.blocks ? DOC.blocks : [];
    Object.keys(R).forEach(function (id) { PROT[id] = 1; var t = R[id]; if (t && t.name) PROT[t.name] = 1 }); Bk.forEach(function (b) { if (b.name) PROT[b.name] = 1 }) } catch (e) {} }
  function tr(raw, l) {
    var m = /^(\s*[^\p{L}\p{N}]*)([\s\S]*?)([\s▾›→:…]*)$/u.exec(raw); if (!m) return null;
    var lead = m[1], core = m[2], trail = m[3];
    var pm = /^([A-Z0-9]{1,3}\s*·\s*)(.+)$/.exec(core); if (pm) { var tp = tr(pm[2], l); return tp == null ? null : lead + pm[1] + tp + trail }
    if (!core || !(/[a-z]{2}/.test(core) || /^[A-Z][A-Z &]{3,}$/.test(core)) || core.length > 400) return null;
    if (PROT[core] || / = /.test(core) || /^[A-Z0-9][A-Za-z0-9]*[-_.][A-Za-z0-9_.-]+$/.test(core)) return null;
    var d = D[l] || {}, c = cache(l), t = d[core]; if (t == null) t = c[core]; if (t == null) t = lower(l)[core.toLowerCase()];
    if (t == null) { var nums = [], k = core.replace(NUM, function (x) { nums.push(x); return '{' + (nums.length - 1) + '}' });
      if (nums.length) { t = d[k]; if (t == null) t = c[k]; if (t != null) t = t.replace(/\{(\d+)\}/g, function (_, i) { return nums[+i] != null ? nums[+i] : '' }); else miss(k) } else miss(core) }
    if (t == null || t === false) return null; return lead + t + trail }
  var LOW = {}; function lower(l) { if (LOW[l]) return LOW[l]; var m = {}, d = D[l] || {}; Object.keys(d).forEach(function (k) { m[k.toLowerCase()] = d[k] }); return (LOW[l] = m) }
  function skip(el) { return !el || (el.closest && el.closest(SKIPSEL)) }
  function doText(n) { var v = n.nodeValue; if (n.__oxv === undefined || v !== n.__oxv) n.__oxo = v; var o = n.__oxo, t = L === 'en' ? null : tr(o, L), nv = t == null ? o : t; n.__oxv = nv; if (nv !== v) n.nodeValue = nv }
  var ATTRS = ['placeholder', 'title', 'aria-label'];
  function doAttrs(el) { if (!el.getAttribute) return; ATTRS.forEach(function (a) { var v = el.getAttribute(a); if (v == null) return; var s = el.__oxa || (el.__oxa = {}), r = s[a]; if (!r || v !== r.v) r = s[a] = { o: v }; var t = L === 'en' ? null : tr(r.o, L), nv = t == null ? r.o : t; r.v = nv; if (nv !== v) el.setAttribute(a, nv) }) }
  function walk(root) { if (!root) return; if (root.nodeType === 3) { if (!skip(root.parentElement)) doText(root); return } if (root.nodeType !== 1 || skip(root)) return; doAttrs(root);
    var doc = root.ownerDocument, w = doc.createTreeWalker(root, 5, { acceptNode: function (n) { if (n.nodeType === 1) return skip(n) ? 2 : (doAttrs(n), 3); return n.nodeValue.trim() ? 1 : 3 } }), n; while ((n = w.nextNode())) doText(n) }
  function watch(doc) { if (!doc || doc.__oxI18n) return; doc.__oxI18n = 1; DOCS.push(doc); var q = [], qa = [], sch = false;
    new MutationObserver(function (ms) { if (!used) return; ms.forEach(function (m) { if (m.type === 'characterData') { if (m.target.nodeValue !== m.target.__oxv) q.push(m.target) } else if (m.type === 'childList') { for (var i = 0; i < m.addedNodes.length; i++) q.push(m.addedNodes[i]) } else qa.push(m.target) });
      if (!sch) { sch = true; (doc.defaultView || window).requestAnimationFrame(function () { sch = false; var a = q, b = qa; q = []; qa = []; a.forEach(function (x) { if (x.isConnected) walk(x) }); b.forEach(function (x) { if (x.isConnected && !skip(x)) doAttrs(x) }) }) } })
      .observe(doc.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    doc.documentElement.lang = L; if (used) walk(doc.body) }
  function all() { refreshProt(); DOCS.forEach(function (d) { try { d.documentElement.lang = L; walk(d.body) } catch (e) {} }); paintSwitch() }
  /* ---- Claude fills what the dictionary does not cover ---- */
  var mt = null, busy = false;
  function miss(k) { if (L === 'en' || (FAIL[L] && FAIL[L][k])) return; (MISS[L] = MISS[L] || {})[k] = 1; if (!mt && !busy) mt = setTimeout(flush, 1800) }
  function claudeObj() { var w = window; for (var i = 0; i < 5 && w; i++) { try { if (w.claude && typeof w.claude.use === 'function') return w.claude } catch (e) { return null } if (w === w.parent) break; w = w.parent } return null }
  var SP = null; function sampler() { if (SP) return SP; var c = claudeObj(); SP = c ? c.use('sample').catch(function () { return null }) : Promise.resolve(null); return SP }
  var DBP = null; function dbp() { if (DBP) return DBP; var c = claudeObj(); DBP = c ? c.use('db').catch(function () { return null }) : Promise.resolve(null); return DBP }
  function hashChunk(k) { var h = 0; for (var i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0; return Math.abs(h) % 6 }
  function pushDb(l, keys) { dbp().then(function (db) { if (!db) return; var c = cache(l), chunks = {}; keys.forEach(function (k) { chunks[hashChunk(k)] = 1 }); Object.keys(chunks).reduce(function (p, ch) { return p.then(function () { var m = {}; Object.keys(c).forEach(function (k) { if (hashChunk(k) === +ch && typeof c[k] === 'string') m[k] = c[k] }); return db.doc('i18n/' + l + '-' + ch).set({ m: m }) }).catch(function () {}) }, Promise.resolve()) }) }
  function pullDb(l) { return dbp().then(function (db) { if (!db) return; var c = cache(l), ps = []; for (var ch = 0; ch < 6; ch++) ps.push(db.doc('i18n/' + l + '-' + ch).get().then(function (d) { if (d && d.exists) { var m = (d.data() || {}).m || {}; Object.keys(m).forEach(function (k) { if (c[k] == null) c[k] = m[k] }) } }).catch(function () {})); return Promise.all(ps).then(function () { saveCache(l) }) }) }
  function flush() { mt = null; var l = L; if (l === 'en') return; var keys = Object.keys(MISS[l] || {}).slice(0, 70); if (!keys.length) return; keys.forEach(function (k) { delete MISS[l][k] }); busy = true;
    sampler().then(function (sm) { if (!sm) { FAIL[l] = FAIL[l] || {}; keys.forEach(function (k) { FAIL[l][k] = 1 }); return }
      var prompt = 'You translate the user interface of ORBIX, an industrial plant-monitoring web app for foundries and process plants. Translate every string below into ' + NAMES[l] + '.\nRules: keep placeholders like {0} {1} exactly; keep product names (ORBIX, MPM Infosoft, SandMan, Claude) and abbreviations (PLC, KPI, CSV, SOP, QR, HMI, GCS, P&ID, PIN) unchanged; keep units (kg, °C, kW, %, rpm, psi, min, s, h) unchanged; keep equipment codes and tag IDs unchanged; keep it as short as the English UI label; use standard industrial and foundry terminology.\nReturn ONLY a JSON object whose keys are the exact input strings and whose values are the translations.\n\n' + JSON.stringify(keys);
      return sm.json(prompt, { modelTier: 'quick' }).then(function (res) { var c = cache(l), got = []; keys.forEach(function (k) { if (res && typeof res[k] === 'string' && res[k].trim()) { c[k] = res[k]; got.push(k) } else { FAIL[l] = FAIL[l] || {}; FAIL[l][k] = 1 } }); saveCache(l); if (got.length) { pushDb(l, got); if (l === L) all() } }) })
      .catch(function () { FAIL[l] = FAIL[l] || {}; keys.forEach(function (k) { FAIL[l][k] = 1 }) })
      .then(function () { busy = false; if (Object.keys(MISS[L] || {}).length) mt = setTimeout(flush, 600) }) }
  /* ---- switcher ---- */
  var GLOBE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>';
  function paintSwitch() { document.querySelectorAll('[data-oxlang]').forEach(function (b) { var n = LANGS.filter(function (x) { return x[0] === L })[0][1]; b.querySelector('.oxl-n').textContent = n }); document.querySelectorAll('.oxl-m button').forEach(function (b) { b.classList.toggle('on', b.dataset.l === L); b.setAttribute('aria-checked', String(b.dataset.l === L)) }) }
  function mountSwitch(host, before, cls) { if (!host || host.querySelector('.oxl')) return; var w = document.createElement('div'); w.className = 'oxl ' + (cls || ''); w.setAttribute('data-noi18n', '');
    w.innerHTML = '<button type="button" class="chip oxl-b" data-oxlang aria-haspopup="menu" aria-expanded="false" title="Language">' + GLOBE + '<span class="oxl-n"></span><span aria-hidden="true">▾</span></button><div class="oxl-m" role="menu" hidden>' + LANGS.map(function (x) { return '<button type="button" role="menuitemradio" data-l="' + x[0] + '">' + x[1] + '</button>' }).join('') + '</div>';
    host.insertBefore(w, before || null); var b = w.querySelector('.oxl-b'), m = w.querySelector('.oxl-m');
    b.onclick = function (e) { e.stopPropagation(); m.hidden = !m.hidden; b.setAttribute('aria-expanded', String(!m.hidden)) };
    m.onclick = function (e) { var x = e.target.closest('[data-l]'); if (!x) return; m.hidden = true; set(x.dataset.l) };
    document.addEventListener('click', function () { m.hidden = true; b.setAttribute('aria-expanded', 'false') }); paintSwitch() }
  function set(l) { L = l; used = used || l !== 'en'; if (l !== 'en') watch(document); try { localStorage.setItem(KEY, l) } catch (e) {} if (l !== 'en') pullDb(l).then(all); all() }
  var css = document.createElement('style'); css.textContent = '.oxl{position:relative;display:inline-flex}.oxl-b{display:inline-flex!important;align-items:center;gap:6px;cursor:pointer;font:inherit}.oxl-m{position:absolute;right:0;top:calc(100% + 6px);z-index:200;min-width:190px;background:#fff;border:1px solid #E3E8EF;border-radius:10px;padding:5px;box-shadow:0 14px 34px -12px rgba(15,23,42,.3)}.oxl-m button{display:block;width:100%;text-align:left;border:0;background:none;padding:8px 10px;border-radius:7px;font:500 14px Inter,system-ui,sans-serif;color:#1F2937;cursor:pointer}.oxl-m button:hover{background:#EEF1F5}.oxl-m button.on{background:#EAF0F7;font-weight:600}.oxl-login{position:fixed;top:14px;right:16px}.oxl-login .oxl-b{background:#fff;border:1px solid #E3E8EF;border-radius:999px;padding:6px 12px;color:#374151;font-size:13.5px}html[lang=zh] body,html[lang=ja] body{font-family:Inter,"Noto Sans SC","Noto Sans JP","PingFang SC","Hiragino Sans","Microsoft YaHei","Yu Gothic",system-ui,sans-serif}';
  document.head.appendChild(css);
  window.ORBIX_I18N = { lang: function () { return L }, set: set, watch: watch, mount: mountSwitch, t: function (s) { return L === 'en' ? s : (tr(s, L) || s) } };
  function start() { if (L !== 'en') { watch(document); pullDb(L).then(all) } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.I18N_HOOK = function (w, d) { try { var st = d.createElement('style'); st.textContent = 'html[lang=zh] body,html[lang=ja] body{font-family:Inter,"Noto Sans SC","Noto Sans JP","PingFang SC","Hiragino Sans","Microsoft YaHei","Yu Gothic",system-ui,sans-serif}'; d.head.appendChild(st); refreshProt(); watch(d) } catch (e) {} };
})();
