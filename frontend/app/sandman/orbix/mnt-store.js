/*
 * ORBIX Maintenance — the data store, Digital Loop's version.
 *
 * ORBIX's mnt/index.html ships a browser-only store (localStorage, IndexedDB)
 * behind `window.ORBIX_SVC`. frontend/studio/port-mnt.mjs takes that out and
 * loads this file instead, with the same API:
 *
 *   ORBIX_SVC.use('db')        collections and documents (onSnapshot, set, delete, get)
 *   ORBIX_SVC.use('user')      who is signed in, names, search
 *   ORBIX_SVC.use('assets')    uploads
 *   ORBIX_SVC.use('downloads') CSV downloads
 *   ORBIX_KV                   what ORBIX kept in localStorage ('orbix-mnt-v2', 'orbix-matcheck')
 *
 * The page asks Digital Loop (window.parent.__dlMnt, sandman/maint.mjs) which
 * loop it is for:
 *
 *   - a saved loop: everything is the loop's, on the server
 *     (/api/v1/maint/<loop>, backend/src/routes/maint.js). Changes are shown at
 *     once and saved behind; what other people change arrives every few
 *     seconds. The page starts empty: no sample data is ever written.
 *   - the demo loop (or the page opened on its own): ORBIX's sample plant,
 *     in memory, gone on reload. `window.ORBIX_DEMO` is true.
 */
(function () {
  'use strict'

  var host = null
  try { host = window.parent !== window ? window.parent.__dlMnt || null : null } catch (e) { host = null }
  var DEMO = !host || !!host.demo || !host.api
  var API = DEMO ? '' : String(host.api).replace(/\/$/, '')
  window.ORBIX_DEMO = DEMO
  window.ORBIX_PLANT = (host && host.plant) || 'Plant 1'

  /** The studio page (Digital Loop runs it in the page around this frame), when it has a drawing. */
  window.ORBIX_STUDIO = function () {
    try { var w = window.parent; return w && w !== window && (w.__oxK || w.eval('typeof DOC!=="undefined"')) ? w : null } catch (e) { return null }
  }

  var store = {}          // 'collection/id' -> document
  var listeners = []
  var kv = {}             // ORBIX_KV: key -> JSON string
  var clone = function (o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)) }
  var depth = function (p) { return p.split('/').length }
  function notify() { listeners.forEach(function (l) { try { l() } catch (e) { console.error(e) } }); keepSoon() }
  var notifyLater = (function () { var t = 0; return function () { clearTimeout(t); t = setTimeout(notify, 0) } })()

  /* ------------------------------------------------------------ server --*/

  function call(method, path, body) {
    var options = { method: method, credentials: 'same-origin', headers: { 'X-Requested-With': 'digital-loop' } }
    if (body !== undefined) { options.headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(body) }
    return fetch(API + path, options).then(function (r) {
      return r.text().then(function (t) {
        var j = null; try { j = t ? JSON.parse(t) : null } catch (e) { j = null }
        if (!r.ok) {
          // The API answers { error: <code>, message: <text> }.
          var e = new Error((j && j.message) || ('HTTP ' + r.status))
          e.code = r.status === 401 ? 'session expired' : r.status === 403 ? 'not allowed' : r.status === 413 ? 'quota_exceeded' : (j && typeof j.error === 'string' && j.error) || 'error'
          throw e
        }
        return j
      })
    })
  }
  var docUrl = function (c, id) { return '/docs/' + encodeURIComponent(c) + '/' + encodeURIComponent(id) }

  var rev = 0
  var pending = {}        // path -> writes in flight: a poll does not undo them
  var queue = {}          // path -> the chain of writes, so they reach the server in order
  var wrote = {}          // path -> the rev our last write of it got: an answer older than that must not undo it
  var resync = false      // a save failed: the next look takes everything again, so the page shows what was really saved
  var pulling = null
  var closed = null       // the server refused this loop (signed out, no access, deleted): nothing is read or saved any more
  var me = { id: 'u1', name: 'You', isOwner: true, canEdit: true, canWrite: true }

  /** Take one document from the server (or `null`: it is gone). Whether anything changed on the page. */
  function take(path, data, asOf) {
    if (pending[path] || (wrote[path] || 0) > asOf) return false
    var slash = path.indexOf('/'), c = path.slice(0, slash), id = path.slice(slash + 1)
    if (c === 'kv') {
      var s = data === null ? null : JSON.stringify(data)
      if ((id in kv ? kv[id] : null) === s) return false
      if (s === null) delete kv[id]; else kv[id] = s
      // The stock-check record: the page takes it straight into its own (the server's check writes it too). Redraws nothing else.
      if (id === 'orbix-matcheck') {
        if (data && window.ORBIX_MAT_IN) try { window.ORBIX_MAT_IN(data) } catch (e) { /* the page has not started */ }
        return false
      }
      return true
    }
    var before = store[path] === undefined ? null : JSON.stringify(store[path])
    if (before === (data === null ? null : JSON.stringify(data))) return false
    if (data === null) delete store[path]; else store[path] = data
    return true
  }

  /** What changed on the server since the last look (everything, after a failed save). */
  function pull() {
    if (closed) return Promise.reject(closed)
    if (pulling) return pulling
    var full = resync
    resync = false
    pulling = call('GET', '/docs?since=' + (full ? 0 : rev)).then(function (r) {
      var asOf = r.rev || 0, changed = false, seen = {}
      ;(r.docs || []).forEach(function (d) {
        var path = d.c + '/' + d.id
        seen[path] = true
        if (take(path, d.data, asOf)) changed = true
      })
      if (full) {
        // What the page holds that the server does not: a save that never arrived.
        Object.keys(store).forEach(function (path) { if (!seen[path] && take(path, null, asOf)) changed = true })
        Object.keys(kv).forEach(function (k) { if (!seen['kv/' + k] && take('kv/' + k, null, asOf)) changed = true })
      }
      // The server is behind what this page has seen (its data was reset or restored): take everything again.
      if (!full && asOf < rev) { resync = true; rev = 0; setTimeout(function () { pull().catch(function () {}) }, 0); return }
      var moved = rev !== asOf
      rev = full ? asOf : Math.max(rev, asOf)
      if (changed) notify()
      else if (moved) keepSoon()
    }, function (e) {
      if (full) resync = true
      // Access to the loop is gone (signed out, taken away, loop deleted): do not keep showing its copy.
      if (started && e && /session expired|not allowed|not_found/.test(e.code)) refused(e)
      throw e
    }).finally(function () { pulling = null })
    return pulling
  }

  function write(path, data) {
    pending[path] = (pending[path] || 0) + 1
    var slash = path.indexOf('/'), c = path.slice(0, slash), id = path.slice(slash + 1)
    var run = function () { return data === null ? call('DELETE', docUrl(c, id)) : call('PUT', docUrl(c, id), { data: data }) }
    var p = (queue[path] || Promise.resolve()).then(run, run)
    queue[path] = p.catch(function () {})
    return p.then(function (r) {
      if (r && r.rev) wrote[path] = Math.max(wrote[path] || 0, r.rev)
      // The server changed it (a work order renumbered): show it as stored.
      if (r && r.data && c !== 'kv') { store[path] = r.data; notifyLater() }
      return r
    }, function (e) {
      // Not saved: look again at what the server has, so the page does not show it as saved.
      resync = true
      setTimeout(function () { pull().catch(function () {}) }, 0)
      throw e
    }).finally(function () { if (--pending[path] <= 0) delete pending[path] })
  }

  /** Every save still on its way has reached the server (or failed). */
  function flush() {
    var all = Object.keys(queue).map(function (k) { return queue[k] })
    return Promise.all(all).then(function () {})
  }

  /**
   * The stock check, run by the server (its rule is the page's own, and there
   * it runs around the clock): after every save still on its way has arrived,
   * so it sees the stock just entered. Then the page takes in what it changed.
   * Resolves to the run record (`orbix-matcheck`).
   */
  window.ORBIX_STOCK_CHECK = function (src) {
    if (DEMO || closed) return Promise.resolve(null)
    return flush().then(function () { return call('POST', '/stock-check', { src: src || 'change' }) }).then(function (r) {
      return pull().catch(function () {}).then(function () {
        if (r && r.mat) {
          var s = JSON.stringify(r.mat)
          if (kv['orbix-matcheck'] !== s) kv['orbix-matcheck'] = s
          keepSoon()
        }
        return r && r.mat
      })
    })
  }
  /**
   * PM work orders from PM plans, raised by the server (its rule is the
   * page's generate(), and there it runs around the clock): after every save
   * still on its way has arrived. Then the page takes in what it raised.
   */
  window.ORBIX_PM_CHECK = function () {
    if (DEMO || closed) return Promise.resolve(null)
    return flush().then(function () { return call('POST', '/pm-check', {}) }).then(function (r) {
      return (r && r.raised && r.raised.length) || (r && r.released && r.released.length) ? pull().catch(function () {}).then(function () { return r }) : r
    })
  }
  /** Who is signed in, with their role and what it lets them do (from the server). */
  window.ORBIX_ME = function () { return me }
  /** A person's saved member record (name, and from SandMan: email, designation, department, contact). */
  window.ORBIX_MEMBER = function (id) { return store['members/' + id] || null }
  /** Role & Access › Refresh from SandMan: take the foundry's users again, then bring their rows in. */
  window.ORBIX_SANDMAN_USERS = function () {
    return call('POST', '/sandman-users').then(function (r) { me.sandmanUsers = r.sandmanUsers; return pull().then(function () { keep(); return r.sandmanUsers }) })
  }

  /* ------------------------------------------------------------- cache --*/

  /*
   * The loop's maintenance, kept in this browser (IndexedDB) so the next
   * opening shows it at once — after a reload, or the next day — and then
   * fetches only what changed since. Per loop and per person (the key is the
   * loop's address and the SandMan user), so nobody is shown another person's
   * copy. Dropped when the server refuses (signed out, access taken away, loop
   * deleted) and when its data turns out to be behind (reset or restored).
   * Not written while a save is on its way, so it never holds a change the
   * server does not have. Copies not opened for 30 days are removed.
   */
  var CACHE_DB = 'dl-maintenance', CACHE_STORE = 'loops', CACHE_DAYS = 30
  var cacheKey = DEMO ? null : API + '|' + ((host && host.user) || '')
  var cacheDb = null
  function openCache() {
    if (!cacheKey || !window.indexedDB) return Promise.resolve(null)
    if (cacheDb) return cacheDb
    cacheDb = new Promise(function (done) {
      var finished = false
      var settle = function (v) { if (!finished) { finished = true; done(v) } }
      setTimeout(function () { settle(null) }, 1500) // a browser that never answers must not hold the page up
      try {
        var r = indexedDB.open(CACHE_DB, 1)
        r.onupgradeneeded = function () { r.result.createObjectStore(CACHE_STORE) }
        r.onsuccess = function () { settle(r.result) }
        r.onerror = r.onblocked = function () { settle(null) }
      } catch (e) { settle(null) }
    })
    return cacheDb
  }
  function cacheOp(mode, fn) {
    return openCache().then(function (d) {
      if (!d) return null
      return new Promise(function (done) {
        try {
          var tx = d.transaction(CACHE_STORE, mode), st = tx.objectStore(CACHE_STORE), out = fn(st)
          tx.oncomplete = function () { done(out && 'result' in out ? out.result : null) }
          tx.onerror = tx.onabort = function () { done(null) }
        } catch (e) { done(null) }
      })
    })
  }
  var keepT = 0, cacheOn = !!cacheKey
  function keepSoon() {
    if (!cacheOn || !rev) return
    clearTimeout(keepT)
    keepT = setTimeout(keep, 1000)
  }
  function keep() {
    if (!cacheOn || !rev) return
    if (Object.keys(pending).length || resync) return keepSoon()
    var copy = { v: 1, at: Date.now(), me: me, rev: rev, store: store, kv: kv }
    cacheOp('readwrite', function (st) { st.put(copy, cacheKey) })
  }
  function forget() {
    cacheOn = false
    clearTimeout(keepT)
    return cacheOp('readwrite', function (st) { st.delete(cacheKey) })
  }
  /** Copies of loops not opened for a month go. */
  function prune() {
    cacheOp('readwrite', function (st) {
      var c = st.openCursor()
      c.onsuccess = function () {
        var cur = c.result
        if (!cur) return
        if (!cur.value || !(cur.value.at > Date.now() - CACHE_DAYS * 864e5)) cur.delete()
        cur.continue()
      }
    })
  }

  /** The server said no: show nothing of this loop's maintenance any more, and say why. */
  function refused(e) {
    closed = e || new Error('Maintenance could not be opened.')
    forget()
    store = {}; kv = {}; rev = 0
    notify()
    var msg = (e && e.message) || 'Maintenance could not be opened.'
    window.ORBIX_STORE_ERR = msg
    try { window.eval('S.err=' + JSON.stringify(msg) + ';render()') } catch (x) { /* the page has not started */ }
  }

  function follow() {
    var every = function () { if (!document.hidden) pull().catch(function () {}) }
    setInterval(every, 5000)
    document.addEventListener('visibilitychange', every)
    window.addEventListener('focus', every)
  }

  var started = null
  function start() {
    if (started) return started
    if (DEMO) { seed(); return (started = Promise.resolve()) }
    var fresh = function () {
      return call('GET', '/me').then(function (m) { me = m }).then(pull).then(function () { keep(); follow(); prune() })
    }
    started = cacheOp('readonly', function (st) { return st.get(cacheKey) }).then(function (copy) {
      if (!copy || copy.v !== 1 || !copy.rev || !copy.store) return fresh()
      // Shown at once from this browser's copy; who is asking and what changed since come in behind it.
      store = copy.store; kv = copy.kv || {}; rev = copy.rev; me = copy.me || me
      call('GET', '/me').then(function (m) {
        if (m.id !== me.id) { resync = true }
        me = m
        return pull()
      }).then(function () { keep(); follow(); prune() }, function (e) {
        if (e && /session expired|not allowed|not_found/.test(e.code)) return refused(e)
        follow() // the server is not answering now: keep showing the copy and keep asking
      })
    })
    return started
  }

  /* -------------------------------------------------------------- demo --*/

  function shiftDates(o, n) {
    if (!n) return o
    var re = /^(\d{4})-(\d{2})-(\d{2})/
    var pad = function (v) { return String(v).padStart(2, '0') }
    var sh = function (s) { var m = re.exec(s), d = new Date(+m[1], +m[2] - 1, +m[3]); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + s.slice(10) }
    ;(function walk(x) {
      if (Array.isArray(x)) x.forEach(function (v, i) { if (typeof v === 'string' && re.test(v)) x[i] = sh(v); else if (v && typeof v === 'object') walk(v) })
      else if (x && typeof x === 'object') Object.keys(x).forEach(function (k) { var v = x[k]; if (typeof v === 'string' && re.test(v)) x[k] = sh(v); else if (v && typeof v === 'object') walk(v) })
    })(o)
    return o
  }
  /** ORBIX's sample plant, with its dates moved to today. In memory only. */
  function seed() {
    var el = document.getElementById('orbix-seed'); if (!el) return
    var S = JSON.parse(el.textContent)
    var t = new Date(), b = S.base.split('-')
    shiftDates(S, Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(+b[0], +b[1] - 1, +b[2])) / 864e5))
    S.equipment.forEach(function (e) { store['equipment/' + e.id] = e })
    S.plans.forEach(function (p) { store['plans/' + p.id] = p })
    S.wos.forEach(function (w) { store['wos/' + w.id] = w })
    S.stock.forEach(function (s) { var k = s.key; delete s.key; store['stock/' + k] = s })
    store['settings/main'] = S.settings
    Object.keys(S.roles).forEach(function (u) { store['roles/' + u] = S.roles[u] })
    Object.keys(S.names).forEach(function (u) { store['members/' + u] = { at: new Date().toISOString(), name: S.names[u] } })
  }

  /* ------------------------------------------------- shared inventory --*/

  /* ORBIX's localStorage keys, kept per loop on the server (in memory in the demo). */
  window.ORBIX_KV = {
    getItem: function (k) { return k in kv ? kv[k] : null },
    setItem: function (k, v) {
      if (closed) return
      v = String(v)
      if (kv[k] === v) return
      kv[k] = v
      if (k !== 'orbix-matcheck') notifyLater()
      if (DEMO) return
      var data; try { data = JSON.parse(v) } catch (e) { return }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return
      write('kv/' + k, data).catch(function (e) { console.warn('ORBIX maintenance: could not save ' + k, e) })
    },
    /** As setItem, for Digital Loop's own screens: resolves once saved, rejects (with the server's reason) if refused. */
    saveItem: function (k, v) {
      if (closed) return Promise.reject(closed)
      v = String(v)
      var data; try { data = JSON.parse(v) } catch (e) { return Promise.reject(e) }
      if (kv[k] === v) return Promise.resolve()
      kv[k] = v
      if (k !== 'orbix-matcheck') notifyLater()
      if (DEMO) return Promise.resolve()
      return write('kv/' + k, data).then(function () {})
    },
    removeItem: function (k) {
      if (closed || !(k in kv)) return
      delete kv[k]
      notifyLater()
      if (!DEMO) write('kv/' + k, null).catch(function () {})
    },
  }

  /*
   * One stock: when the loop has the shared inventory (Store stock's materials),
   * the stock collection is read from it and stock writes go to it; work
   * orders reserve against it. Otherwise the stock documents are used.
   */
  function inventory() { try { return JSON.parse(ORBIX_KV.getItem('orbix-mnt-v2') || 'null') } catch (e) { return null } }
  function stockDocs() {
    var o = inventory(); if (!o || !o.mats || !o.mats.length) return null
    var res = {}
    Object.keys(store).forEach(function (k) {
      if (k.indexOf('wos/') !== 0) return
      var w = store[k]
      if (w.stage >= 1 && w.stage < 6) (w.spares || []).forEach(function (sp) { if (sp.st === 'Reserved') { var c = String(sp.sap || ''); res[c] = (res[c] || 0) + (+sp.q || 1) } })
    })
    return o.mats.map(function (m) {
      var sp = m.sap || {}
      return { id: String(m.code), d: { sap: String(m.code), name: m.name, unit: m.unit || 'Nos', onHand: Math.max(0, (+sp.stock || 0) - (+sp.blocked || 0)), reserved: res[m.code] || 0, updatedAt: new Date().toISOString(), orbix: true } }
    })
  }
  /** A new, empty shared inventory (what ORBIX Master Data starts), taking in any stock the loop already had as documents. */
  function newInventory() {
    var mats = []
    Object.keys(store).forEach(function (k) {
      if (k.indexOf('stock/') !== 0) return
      var s = store[k]
      mats.push({ code: String(s.sap || k.slice(6)), name: s.name || String(s.sap || k.slice(6)), unit: s.unit || 'Nos', cat: '', spec: '', min: 0, max: 0, reo: 0, crit: 'Medium', loc: '', sup: '', cost: 0, sap: { stock: Math.max(0, +s.onHand || 0), blocked: 0, wh2: 0 } })
    })
    return {
      mats: mats, SAPX: [], prq: [], users: [], log: [],
      events: [
        { k: 'ready', name: 'All materials available', on: true, to: ['manager'], mails: [] },
        { k: 'short', name: 'Material shortage', on: true, to: ['store', 'manager'], mails: [] },
      ],
    }
  }
  window.ORBIX_NEW_INVENTORY = newInventory
  /** Store stock saved (`stock/<code>`): kept in the shared inventory. A part it does not have yet is added. */
  function stockSet(code, d) {
    var o = inventory()
    if (!o || !o.mats) {
      if (DEMO) return false
      o = Object.assign(newInventory(), o || {})
    }
    var m = o.mats.find(function (x) { return String(x.code) === String(code) })
    if (!m) {
      m = { code: String(d.sap || code), name: String(d.name || d.sap || code), unit: d.unit || 'Nos', cat: '', spec: '', min: 0, max: 0, reo: 0, crit: 'Medium', loc: '', sup: '', cost: 0, sap: { stock: 0, blocked: 0, wh2: 0 } }
      o.mats.push(m)
    } else if (d.name && !m.name) m.name = String(d.name)
    m.sap = m.sap || {}
    m.sap.stock = Math.max(0, Math.round(+d.onHand || 0) + (+m.sap.blocked || 0))
    ORBIX_KV.setItem('orbix-mnt-v2', JSON.stringify(o))
    return true
  }

  /* ---------------------------------------------------------------- db --*/

  var snap = function (path) {
    var d = store[path]
    return { id: path.split('/').pop(), exists: d !== undefined, data: function () { return clone(d) }, metadata: { fromCache: false } }
  }
  var db = {
    collection: function (c) {
      return {
        onSnapshot: function (cb, onError) {
          var f = function () {
            if (c === 'stock') {
              var sd = stockDocs()
              if (sd) return cb({ docs: sd.map(function (x) { return { id: x.id, exists: true, data: function () { return clone(x.d) }, metadata: { fromCache: false } } }), metadata: { fromCache: false } })
            }
            var docs = Object.keys(store).filter(function (k) { return k.indexOf(c + '/') === 0 && depth(k) === depth(c) + 1 }).map(snap)
            cb({ docs: docs, metadata: { fromCache: false } })
          }
          listeners.push(f)
          start().then(function () { setTimeout(f, 0) }, function (e) { if (onError) onError(e) })
          return function () { listeners = listeners.filter(function (x) { return x !== f }) }
        },
      }
    },
    doc: function (path) {
      return {
        set: function (d) {
          if (closed) return Promise.reject(closed)
          if (path.indexOf('stock/') === 0 && stockSet(path.slice(6), d)) { notifyLater(); return Promise.resolve() }
          var data = clone(d)
          store[path] = data
          notifyLater()
          return DEMO ? Promise.resolve() : write(path, data).then(function () {})
        },
        delete: function () {
          if (closed) return Promise.reject(closed)
          delete store[path]
          notifyLater()
          return DEMO ? Promise.resolve() : write(path, null).then(function () {})
        },
        get: function () { return start().then(function () { return snap(path) }) },
        onSnapshot: function (cb, onError) {
          var f = function () { cb(snap(path)) }
          listeners.push(f)
          start().then(function () { setTimeout(f, 0) }, function (e) { if (onError) onError(e) })
          return function () { listeners = listeners.filter(function (x) { return x !== f }) }
        },
      }
    },
  }

  /* -------------------------------------------------------------- user --*/

  var user = {
    id: function () { return start().then(function () { return me.id }) },
    isOwner: function () { return start().then(function () { return !!me.isOwner }) },
    canEdit: function () { return start().then(function () { return !!me.canEdit }) },
    can: function () { return start().then(function () { return me.canWrite !== false }) },
    profiles: function (ids) {
      return start().then(function () {
        var o = {}
        ids.forEach(function (i) { var m = store['members/' + i]; o[i] = { name: (m && m.name) || (i === me.id ? me.name : i) } })
        return o
      })
    },
    search: function (q) {
      q = String(q || '').toLowerCase()
      return start().then(function () {
        return Object.keys(store).filter(function (k) { return k.indexOf('members/') === 0 })
          .map(function (k) { return { id: k.slice(8), name: store[k].name || '' } })
          .filter(function (u) { return u.name.toLowerCase().indexOf(q) >= 0 })
      })
    },
  }

  /* ------------------------------------------------------------- files --*/

  var URLS = {}
  var assets = {
    upload: function (file) {
      if (DEMO) {
        var id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
        URLS[id] = URL.createObjectURL(file)
        return Promise.resolve({ id: id, url: URLS[id], contentType: file.type })
      }
      return fetch(API + '/files', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'digital-loop', 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || '') },
        body: file,
      }).then(function (r) {
        return r.json().catch(function () { return {} }).then(function (j) {
          if (!r.ok) {
            var e = new Error((j && j.message) || ('HTTP ' + r.status))
            e.code = (j && j.message) || (r.status === 413 ? 'over 25 MB' : 'error')
            throw e
          }
          return { id: j.id, url: API + '/files/' + j.id, contentType: j.contentType, sizeBytes: j.sizeBytes }
        })
      })
    },
  }

  /* The picture of a machine on the loop: its still from the drawing, or its palette icon. */
  var LOOPIMG = {}
  function loopPic(bid) {
    if (LOOPIMG[bid]) return LOOPIMG[bid]
    var u = ''
    try {
      var w = window.ORBIX_STUDIO()
      if (w) {
        var g = w.document.getElementById('bk_' + bid)
        var im = g && (g.querySelector('image.smi-still') || g.querySelector('image'))
        if (im) u = im.getAttribute('href') || im.getAttribute('xlink:href') || ''
        if (!u) {
          var B = (w.__oxK && w.__oxK.blocks && w.__oxK.blocks()) || w.eval('typeof DOC!=="undefined"&&DOC.blocks') || []
          var b = B.find(function (x) { return x.id === bid })
          if (b && typeof w.palIcon === 'function') u = 'svg:' + String(w.palIcon(b.type))
        }
      }
    } catch (e) { u = '' }
    if (u) LOOPIMG[bid] = u
    return u || '#'
  }
  window.blobUrl = function (id) {
    id = String(id || '')
    if (id.indexOf('loop:') === 0) return loopPic(id.slice(5))
    // ORBIX's sample pictures and SOP PDFs (img:…, sop:…) are not shipped with Digital Loop.
    if (id.indexOf('img:') === 0 || id.indexOf('sop:') === 0) return '#'
    if (URLS[id]) return URLS[id]
    return !DEMO && /^f[0-9a-f]{20}$/.test(id) ? API + '/files/' + id : '#'
  }

  var downloads = {
    save: function (o) {
      var b = new Blob([o.data], { type: 'text/csv' }), a = document.createElement('a')
      a.href = URL.createObjectURL(b); a.download = o.filename || 'export.csv'
      document.body.appendChild(a); a.click()
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove() }, 500)
      return Promise.resolve()
    },
  }

  /* The module's emails ("All materials available", "Material shortage"): sent by the Digital Loop server (services/mailer.js). */
  window.ORBIX_MAIL = function (message) {
    if (DEMO) return
    call('POST', '/mail', message).catch(function (e) { console.warn('ORBIX maintenance: email not sent', e) })
  }

  window.ORBIX_RESET = function () { if (DEMO) location.reload() }
  window.ORBIX_SVC = {
    use: function (n) {
      var svc = { db: db, user: user, assets: assets, downloads: downloads }[n] || null
      // The page waits for who is signed in and the first load, then reads.
      return start().then(function () { return svc }, function (e) {
        console.warn('ORBIX maintenance: the store is not available', e)
        window.ORBIX_STORE_ERR = (e && e.message) || 'The maintenance data could not be loaded.'
        return null
      })
    },
  }
})()
