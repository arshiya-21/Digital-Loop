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
 *  2. Master Data, users and roles are ORBIX's own page (legacy.html, ported
 *     by frontend/studio/port-legacy.mjs), not drawn here.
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
      if (S.settings || !(S.canAdmin || S.isOwner)) return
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

  try { render() } catch (e) { /* the page draws itself once its data is in */ }
})()
