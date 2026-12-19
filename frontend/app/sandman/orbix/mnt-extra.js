/*
 * Digital Loop additions to ORBIX's Maintenance page (mnt.html, ported by
 * frontend/studio/port-mnt.mjs). Loaded after ORBIX's own script, it changes
 * the page through the page's own functions and actions, so the page itself
 * stays as ORBIX wrote it and a new ORBIX drop can be ported again.
 *
 *  1. The stock check runs on the server (backend/src/services/maint-stock.js,
 *     ORBIX's rule line for line). Where the page ran its own, it asks the
 *     server and shows what came back; the server also runs it on a timer and
 *     after every save that can change it. The demo keeps the page's own.
 *  2. Master Data that ORBIX keeps in legacy.html, which Digital Loop does not
 *     have: starting the store's material list, adding a part that is not in
 *     the SAP list, the people emailed by the stock check and their alerts,
 *     and the email log. They sit on Store stock and on Master data.
 *     The overdue emails are sent by the server too.
 *  3. Automatic writes the page made for anyone with it open (the NPD plan
 *     email) run only for someone with a role, as the server requires.
 *  4. DL_MACHINE(eqId, 'eq' | 'wo' | { wo: id }): the studio opens one machine's
 *     page, a new work order for it, or one of its work orders (sandman/maint.mjs).
 */
(function () {
  if (typeof S === 'undefined' || typeof A === 'undefined') return
  var DEMO = !!window.ORBIX_DEMO
  var esc = typeof h === 'function' ? h : function (v) { return String(v == null ? '' : v) }

  // Inside Digital Loop the ORBIX side panel (orbix-nav.mjs) lists the module's pages: its own side bar is hidden.
  try { if (window.parent !== window && parent.document.getElementById('oxRail')) document.body.classList.add('emb') } catch (e) { /* not ours */ }

  /* ------------------------------------------------------ the stock check --*/

  // The server's check writes the run record too: the page shows it as it arrives.
  window.ORBIX_MAT_IN = function (m) { if (!matBusy && m && typeof m === 'object') { S.mat = m; schedule() } }

  if (!DEMO && window.ORBIX_STOCK_CHECK) {
    autoMaterial = async function (src) {
      // Called after every change the page sees: the server has already been told by the save itself.
      if (!src) return
      if (!ready() || !db) return
      if (matBusy) { matAgain = src; return }
      matBusy = true
      try {
        var m = await window.ORBIX_STOCK_CHECK(src)
        if (m) S.mat = m
        var L = (m && m.last) || {}
        if (src === 'scheduled' && L.released && L.released.length) toast(L.released.length + ' work order' + (L.released.length > 1 ? 's' : '') + ' released to Approval — material now in stock.')
      } catch (e) {
        toast('Stock check did not run: ' + ((e && e.message) || 'try again') + '.')
      } finally {
        matBusy = false
        schedule()
        if (matAgain) { var again = matAgain; matAgain = false; setTimeout(function () { autoMaterial(again === true ? 'change' : again) }, 200) }
      }
    }
    // A work order sent to the store: check its parts now, not at the next poll.
    var stage0 = A.stage
    A.stage = async function (d) { await stage0(d); if (+d.to === 1) await autoMaterial('change') }
    A.recheck = async function () { await autoMaterial('manual'); toast('Stock re-checked.') }
    // PM work orders: the server raises them (every 10 minutes, and after a plan or running hours are saved).
    // The page asks it wherever ORBIX ran its own generate(), at most once every 20 s unless something was saved.
    if (window.ORBIX_PM_CHECK && typeof generate === 'function') {
      var pmAt = 0, pmBusy = false, pmPlans = ''
      generate = async function () {
        if (!ready() || !db || pmBusy) return
        var sig = JSON.stringify([Object.keys(S.plans).length, Object.values(S.plans).map(function (p) { return p.status + p.nextDue + p.nextAt }).join(), Object.values(S.eq).map(function (e) { return e.runHours }).join()])
        if (sig === pmPlans && Date.now() - pmAt < 20000) return
        pmPlans = sig; pmAt = Date.now(); pmBusy = true
        try {
          var r = await window.ORBIX_PM_CHECK()
          if (r && r.raised && r.raised.length) toast(r.raised.length + ' PM work order' + (r.raised.length > 1 ? 's' : '') + ' raised from PM plans.')
        } catch (e) { /* the server raises them on its own a moment later */ } finally { pmBusy = false; schedule() }
      }
    }
    // Overdue emails: the server sends them every 10 minutes, whether or not a page is open.
    if (typeof overdueMail === 'function') overdueMail = function () { return 0 }
  }

  // The NPD plan email: sent by the first page that sees it due, if that person has a role.
  if (typeof npdAuto === 'function') {
    var npd0 = npdAuto
    npdAuto = function () { if (!myRole()) return; return npd0.apply(this, arguments) }
  }

  // A save the server refused: say why (its rules are the page's own, so this is rare — a role changed meanwhile).
  if (typeof onErr === 'function') {
    var onErr0 = onErr
    onErr = function (e) {
      if (e && e.code === 'not allowed' && e.message) return toast(e.message + ' Not saved.')
      return onErr0.apply(this, arguments)
    }
  }

  /* --------------------------------------------------------- master data --*/

  function inv() { return orbixO() }
  /** Change the shared inventory and save it; starts it when the loop has none yet. */
  function saveInv(change, done) {
    var O = inv() || (window.ORBIX_NEW_INVENTORY ? window.ORBIX_NEW_INVENTORY() : { mats: [], SAPX: [], prq: [], users: [], events: [], log: [] })
    O.mats = O.mats || []; O.users = O.users || []; O.events = O.events || []; O.log = O.log || []
    if (change(O) === false) return
    var p = ORBIX_KV.saveItem ? ORBIX_KV.saveItem('orbix-mnt-v2', JSON.stringify(O)) : (ORBIX_KV.setItem('orbix-mnt-v2', JSON.stringify(O)), Promise.resolve())
    render()
    return Promise.resolve(p).then(function () { if (done) done() }, function (e) {
      toast(((e && e.message) || 'Not saved') + '.')
      render()
    })
  }
  var mayAdmin = function () { return !!(S.canAdmin || S.isOwner) }
  var mayStock = function () { return can('stock') }
  var roleName = function (id) { var r = roleDef(id); return r ? r.name : (id || '—') }
  var emailOk = function (v) { return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(String(v || '').trim()) }

  /* Store stock: a material list to start from, and parts that are not in the SAP list. */
  var newPartFields = function (f, qty) {
    return '<label class="lb">Name<input class="in" data-f="ivan" value="' + esc(f.ivan || '') + '" placeholder="Part name" aria-label="Part name"></label>' +
      '<label class="lb">Unit<input class="in" style="max-width:90px" data-f="ivau" value="' + esc(f.ivau || 'Nos') + '" aria-label="Unit"></label>' +
      (qty ? '<label class="lb">In stock<input class="in n" style="max-width:100px" type="number" min="0" data-f="ivaq" value="' + esc(f.ivaq || '0') + '" aria-label="Quantity in stock"></label>' : '')
  }
  var vStock0 = vStock
  // Role & Access lists everyone of the foundry in SandMan: the server saves them as the loop's
  // members (routes/maint.js) and roles are given here. A line on top says where the list stands.
  var smBusy = false
  A.smRefresh = function () {
    if (smBusy || !window.ORBIX_SANDMAN_USERS) return
    smBusy = true; schedule()
    window.ORBIX_SANDMAN_USERS().then(function (r) {
      smBusy = false; schedule()
      toast(r.error ? 'SandMan did not answer: ' + r.error : r.count + ' users from SandMan' + (r.added ? ', ' + r.added + ' new.' : ', none new.'))
    }, function (e) { smBusy = false; schedule(); toast(e && e.message || 'Could not refresh from SandMan.') })
  }
  if (typeof vUsers === 'function') {
    var users0 = vUsers
    vUsers = function () {
      var html = users0.apply(this, arguments)
      var sm = (window.ORBIX_ME && window.ORBIX_ME() || {}).sandmanUsers
      if (DEMO || !sm || !mayAdmin()) return html
      var when = sm.at ? new Date(sm.at).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
      var btn = '<button class="btn2" data-act="smRefresh"' + (smBusy ? ' disabled' : '') + '>' + (smBusy ? 'Taking the list…' : 'Refresh from SandMan') + '</button>'
      var note = sm.error && !sm.at
        ? '<div class="dl-sm-users dl-sm-bad"><span>Could not get this foundry\'s users from SandMan (' + esc(sm.error) + '). The list shows people who have opened Maintenance.</span>' + btn + '</div>'
        : '<div class="dl-sm-users"><span>' + sm.count + ' user' + (sm.count === 1 ? '' : 's') + ' of this foundry taken from SandMan on ' + esc(when) + ' and saved in Digital Loop. Roles are given here. If users change in SandMan, refresh the list.' + (sm.error ? ' The last refresh failed: ' + esc(sm.error) + '.' : '') + '</span>' + btn + '</div>'
      var at = html.indexOf('<div class="ur-bar">')
      return at < 0 ? note + html : html.slice(0, at) + note + html.slice(at)
    }
  }

  vStock = function () {
    var O = inv(), f = S.form
    if (DEMO) return vStock0()
    if (!O || !O.mats || !O.mats.length) {
      return '<div class="head"><div><div class="crumb">Maintenance</div><h1>Store stock</h1><p class="sub">No parts yet. Add the spare parts the store keeps, or load them from a CSV in Data Management › Data Integration › Store stock (sap_code, material, on_hand). Work orders reserve parts from here automatically.</p></div></div>' +
        (mayStock()
          ? '<div class="card pad" style="max-width:760px"><h2 style="margin-bottom:10px">Add the first part</h2><div class="iv-add" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">' +
            '<label class="lb">SAP material code<input class="in n" data-f="ivac" value="' + esc(f.ivac || '') + '" placeholder="Code" aria-label="SAP material code"></label>' +
            newPartFields(f, true) + '<button class="btn" data-act="ivAdd">Add</button>' +
            '<button class="btn2" data-act="go" data-v="io">Import CSV</button></div></div>'
          : '<div class="card pad note">The store adds parts here.</div>')
    }
    var html = vStock0()
    html = html.replace('+ Add material from SAP', '+ Add material')
    // A code that is not in the SAP list: add it by name instead of refusing it.
    html = html.replace('<span class="chip bad">Not found in SAP</span></div><button class="btn" data-act="ivAdd" disabled>Add</button>',
      '<span class="s m">Not in the SAP list: add it as a new part.</span></div>' + newPartFields(f, true) + '<button class="btn" data-act="ivAdd">Add</button>')
    return html
  }
  var ivAdd0 = A.ivAdd
  A.ivAdd = function (d) {
    var O = inv(), c = String(S.form.ivac || '').trim()
    if (!c) return toast('Give the part its SAP material code.')
    if (O && (O.SAPX || []).some(function (x) { return x[0] === c }) && O.mats && O.mats.length) return ivAdd0(d)
    if (!mayStock()) return toast('Only the store can add parts.')
    var name = String(S.form.ivan || '').trim()
    if (!name) return toast('Give the part a name.')
    if (O && (O.mats || []).some(function (m) { return String(m.code) === c })) return toast('That code is already in store stock.')
    var q = Math.max(0, Math.floor(+S.form.ivaq || 0))
    return saveInv(function (O2) {
      O2.mats.push({ code: c, name: name, unit: String(S.form.ivau || 'Nos').trim() || 'Nos', cat: 'Mechanical', spec: '', min: 1, max: 5, reo: 2, crit: 'Medium', loc: '', sup: '', cost: 0, sap: { stock: q, blocked: 0, wh2: 0 } })
      O2.SAPX = (O2.SAPX || []).filter(function (x) { return x[0] !== c })
    }, function () {
      S.form.ivadd = ''; S.form.ivac = ''; S.form.ivan = ''; S.form.ivaq = ''
      toast(name + ' added to store stock.')
      autoMaterial('stock')
    })
  }

  /* Master data: the people the stock check emails, its alerts, and what was sent. */
  var EVENTS = [['ready', 'All materials available', ['manager']], ['short', 'Material shortage', ['store', 'manager']]]
  function eventsOf(O) {
    var list = ((O && O.events) || []).slice()
    EVENTS.forEach(function (e) { if (!list.some(function (x) { return x.k === e[0] })) list.push({ k: e[0], name: e[1], on: true, to: e[2].slice(), mails: [] }) })
    return list
  }
  var sameRole = function (a, b) { var A1 = roleDef(a), B1 = roleDef(b); return a === b || (!!A1 && !!B1 && A1.id === B1.id) }

  function mdPeople() {
    var O = inv() || {}, f = S.form, ed = mayAdmin(), U = O.users || [], R = roleList()
    var roleSel = function (k, v) {
      return '<select class="in" data-f="' + k + '" aria-label="Role"' + (ed ? '' : ' disabled') + '>' +
        '<option value="">No role</option>' + R.map(function (r) { return '<option value="' + esc(r.id) + '"' + (sameRole(r.id, v) ? ' selected' : '') + '>' + esc(r.name) + '</option>' }).join('') + '</select>'
    }
    var names = people().map(function (id) { return S.names[id] }).filter(Boolean)
    var rows = U.map(function (u, i) {
      var pick = f['mdr_' + i], changed = pick != null && pick !== u.role
      var sub = [u.designation, u.department].filter(Boolean).map(esc).join(' · ')
      return '<tr><td><b>' + esc(u.name) + '</b>' + (u.sm ? ' <span class="dl-sm-tag" title="SandMan user ' + esc(u.sm) + '">SandMan</span>' : '') + (sub ? '<br><small class="m">' + sub + '</small>' : '') + '</td><td>' + esc(u.email || '—') + '</td><td>' + (ed ? roleSel('mdr_' + i, pick != null ? pick : u.role) : esc(roleName(u.role))) + '</td>' +
        '<td>' + chip(u.active ? 'Active' : 'Inactive', u.active ? 'ok' : 'mute') + '</td>' +
        '<td class="r nw">' + (ed ? (changed ? '<button class="btn2" data-act="mdUserRole" data-i="' + i + '">Save role</button> ' : '') +
          '<button class="btn2" data-act="mdUserActive" data-i="' + i + '">' + (u.active ? 'Deactivate' : 'Activate') + '</button> ' +
          '<button class="btn2 red" data-act="mdUserDel" data-i="' + i + '">Remove</button>' : '') + '</td></tr>'
    }).join('')
    return '<section class="card pad" style="grid-column:1/-1"><h2>People and email alerts</h2>' +
      '<p class="s m" style="margin:2px 0 12px">Who the automatic stock check emails, by role. A person listed here also takes this role in Maintenance (matched by name), as in ORBIX Master Data › Users. The foundry\'s SandMan users are listed here automatically (Role &amp; Access › Refresh from SandMan); give each a role.</p>' +
      '<div class="tw"><table class="t"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="5" class="empty">Nobody yet: the stock check sends no emails until someone is listed here.</td></tr>') + '</tbody></table></div>' +
      (ed ? '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:12px">' +
        '<label class="lb">Name<input class="in" data-f="mdun" value="' + esc(f.mdun || '') + '" list="md-people" placeholder="As in Digital Loop" aria-label="Name"></label>' +
        '<datalist id="md-people">' + names.map(function (n) { return '<option value="' + esc(n) + '"></option>' }).join('') + '</datalist>' +
        '<label class="lb">Email<input class="in" type="email" data-f="mdue" value="' + esc(f.mdue || '') + '" placeholder="name@plant" aria-label="Email"></label>' +
        '<label class="lb">Role' + roleSel('mdur', f.mdur || '') + '</label>' +
        '<button class="btn" data-act="mdUserAdd">Add person</button></div>' : '<p class="s m" style="margin-top:10px">Only a Maintenance Manager can change this list.</p>') +
      '</section>'
  }

  function mdAlerts() {
    var O = inv() || {}, f = S.form, ed = mayAdmin(), R = roleList()
    return '<section class="card pad" style="grid-column:1/-1"><h2>Email alerts</h2><p class="s m" style="margin:2px 0 12px">Sent by the automatic stock check, once per work order per change.</p>' +
      eventsOf(O).filter(function (e) { return e.k === 'ready' || e.k === 'short' }).map(function (e) {
        var to = e.to || []
        return '<div style="padding:10px 0;border-bottom:1px solid #eef0f3"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">' +
          '<b>' + esc(e.name) + '</b>' + (ed ? '<button class="btn2" data-act="mdEvOn" data-k="' + esc(e.k) + '">' + (e.on === false ? 'Turn on' : 'Turn off') + '</button>' : chip(e.on === false ? 'Off' : 'On', e.on === false ? 'mute' : 'ok')) + '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' + R.map(function (r) {
            var on = to.some(function (x) { return sameRole(x, r.id) })
            return ed ? '<button class="btn2' + (on ? '' : ' m') + '" style="height:30px' + (on ? ';border-color:#1F5FA8;color:#1F5FA8' : '') + '" aria-pressed="' + on + '" data-act="mdEvRole" data-k="' + esc(e.k) + '" data-r="' + esc(r.id) + '">' + (on ? '✓ ' : '') + esc(r.name) + '</button>'
              : (on ? chip(r.name, 'info') : '')
          }).join('') + '</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:8px"><label class="lb" style="flex:1 1 320px">Also send to<input class="in" data-f="mdm_' + esc(e.k) + '" value="' + esc(f['mdm_' + e.k] != null ? f['mdm_' + e.k] : (e.mails || []).join(', ')) + '" placeholder="Addresses, separated by commas"' + (ed ? '' : ' disabled') + ' aria-label="Extra addresses"></label>' +
          (ed ? '<button class="btn2" data-act="mdEvMails" data-k="' + esc(e.k) + '">Save</button>' : '') + '</div></div>'
      }).join('') + '</section>'
  }

  function mdLog() {
    var L = ((inv() || {}).log || []).slice(0, 50)
    return '<section class="card pad" style="grid-column:1/-1"><h2>Email log</h2><p class="s m" style="margin:2px 0 12px">The latest ' + L.length + ' emails (up to 400 are kept).</p>' +
      '<div class="tw"><table class="t"><thead><tr><th>When</th><th>Alert</th><th>To</th><th>Subject</th><th>WO</th></tr></thead><tbody>' +
      (L.map(function (x) {
        return '<tr><td class="nw n">' + esc(x.t) + '</td><td>' + esc(x.ev) + '</td><td>' + esc((x.to || []).map(function (a) { return String(a).replace(/\s*<.*$/, '') }).join(', ')) + '</td><td>' + esc(x.subj) + '</td><td class="nw">' + esc(x.wo || '') + '</td></tr>'
      }).join('') || '<tr><td colspan="5" class="empty">No emails yet.</td></tr>') + '</tbody></table></div></section>'
  }

  var vMasters0 = vMasters
  vMasters = function () {
    var html = vMasters0()
    if (DEMO) return html
    // The page's grid of lists ends the view: the new sections go inside it, at full width.
    var i = html.lastIndexOf('</div>')
    var extra = mdPeople() + mdAlerts() + mdLog()
    return i < 0 ? html + extra : html.slice(0, i) + extra + html.slice(i)
  }

  A.mdUserAdd = function () {
    if (!mayAdmin()) return
    var f = S.form, name = String(f.mdun || '').trim(), email = String(f.mdue || '').trim(), role = String(f.mdur || '')
    if (!name) return toast('Give the person\'s name, as Digital Loop shows it.')
    if (!emailOk(email)) return toast('Give a valid email address.')
    if (!role) return toast('Choose a role.')
    if (((inv() || {}).users || []).some(function (u) { return u.name === name })) return toast(name + ' is already listed.')
    return saveInv(function (O) { O.users.push({ name: name, email: email, role: role, active: true }) },
      function () { f.mdun = ''; f.mdue = ''; f.mdur = ''; toast(name + ' added.') })
  }
  A.mdUserRole = function (d) {
    if (!mayAdmin()) return
    var i = +d.i, role = S.form['mdr_' + i]
    return saveInv(function (O) { if (!O.users[i]) return false; O.users[i].role = role }, function () { delete S.form['mdr_' + i]; toast('Role saved.') })
  }
  A.mdUserActive = function (d) {
    if (!mayAdmin()) return
    var i = +d.i
    return saveInv(function (O) { if (!O.users[i]) return false; O.users[i].active = !O.users[i].active })
  }
  A.mdUserDel = function (d) {
    if (!mayAdmin()) return
    var i = +d.i, U = (inv() || {}).users || []
    if (!U[i] || !confirm('Remove ' + U[i].name + ' from the email list?')) return
    return saveInv(function (O) { O.users.splice(i, 1) }, function () { Object.keys(S.form).filter(function (k) { return /^mdr_/.test(k) }).forEach(function (k) { delete S.form[k] }) })
  }
  function editEvent(k, change) {
    return saveInv(function (O) {
      O.events = eventsOf(O)
      var e = O.events.find(function (x) { return x.k === k }); if (!e) return false
      change(e)
    })
  }
  A.mdEvOn = function (d) { if (mayAdmin()) return editEvent(d.k, function (e) { e.on = e.on === false }) }
  A.mdEvRole = function (d) {
    if (!mayAdmin()) return
    return editEvent(d.k, function (e) {
      var to = (e.to || []).filter(function (x) { return !sameRole(x, d.r) })
      if (to.length === (e.to || []).length) to.push(d.r)
      e.to = to
    })
  }
  A.mdEvMails = function (d) {
    if (!mayAdmin()) return
    var raw = String(S.form['mdm_' + d.k] || ''), list = raw.split(/[,;\s]+/).map(function (x) { return x.trim() }).filter(Boolean)
    var badOne = list.find(function (x) { return !emailOk(x) })
    if (badOne) return toast(badOne + ' is not an email address.')
    return editEvent(d.k, function (e) { e.mails = list }).then(function () { delete S.form['mdm_' + d.k]; toast('Saved.') })
  }

  /* ------------------------------- Master Data lists, kept in the database --*/

  // The lists the forms' dropdowns read (Areas, Teams, PM maintenance types, Work order types) start as the
  // module's defaults and were saved only once someone changed one. A real loop saves them the first time a
  // Maintenance administrator opens it, so what the dropdowns offer is the loop's own record (maint_setting).
  // The defaults' sample technician names are not people of this plant: they are not kept.
  if (!DEMO) {
    var seeded = false, tries = 0
    var seed = function () {
      if (seeded) return
      if (!ready() || S.canAdmin === undefined) { if (++tries < 150) setTimeout(seed, 400); return }
      seeded = true
      if (S.settings || !mayAdmin()) return
      var d = { techs: [], areas: DEF_SET.areas.slice(), skills: DEF_SET.skills.slice(), ptypes: DEF_SET.ptypes.slice(), wtypes: DEF_SET.wtypes.slice() }
      Promise.resolve(save('settings/main', d)).then(function (ok) { if (ok !== false) { S.settings = d; schedule() } })
    }
    seed()
  }

  /* ------------------------------------- one machine, from the studio --*/

  // The studio's PLC Tag Monitor and machine panel open one machine here (maint.mjs): its page, or a new work order for it.
  window.DL_MACHINE = function (eqId, what) {
    var n = 0
    var wo = what && typeof what === 'object' ? what.wo : null
    var plan = what && typeof what === 'object' ? what.plan : null
    ;(function now() {
      if (!(ready() && (wo ? S.wos[wo] : plan ? S.plans[plan] : S.eq[eqId]))) { if (++n < 75) setTimeout(now, 200); return }
      if (wo) A.openWO({ id: wo })
      else if (plan) A.editPlan({ id: plan })
      else if (what === 'wo') A.newCWO({ id: eqId })
      else if (what === 'plan') A.newPlan({ id: eqId })
      else if (what === 'edit') A.editEq({ id: eqId })
      else A.openEq({ id: eqId })
    })()
  }

  // Maintenance › Equipment: a click on a machine opens its maintenance in Digital Loop's large pop-up
  // (sandman/maint.mjs DL_EQ_POPUP), the same view as the PLC Tag Monitor's Maintenance tab.
  document.addEventListener('click', function (e) {
    var row = e.target.closest && e.target.closest('tr[data-act="openEq"]')
    if (!row || !S.route || S.route.v !== 'eq' || e.target.closest('button')) return
    var pop = null
    try { pop = window.parent !== window && parent.DL_EQ_POPUP } catch (x) { pop = null }
    if (typeof pop !== 'function') return
    e.preventDefault(); e.stopPropagation()
    pop(row.dataset.id)
  }, true)

  try { render() } catch (e) { /* the page draws itself once its data is in */ }
})()
