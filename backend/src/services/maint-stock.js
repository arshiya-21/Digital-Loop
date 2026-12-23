import { db, transaction } from '../config/db.js'
import { readAll, readIn, bumpHead, putIn } from './maint-store.js'
import { ALIAS } from './maint-roles.js'
import { sendMaintMail } from './maint-mail.js'

/**
 * MAINTENANCE STOCK CHECK — on the server, around the clock.
 *
 * ORBIX's Maintenance module reserves store stock for work orders by priority
 * (its `autoMaterial()`, DEVELOPER.md §3.4): a work order waiting for parts is
 * released to Approval as soon as they are in the store, and one that has
 * lost its parts goes back to Material check. In ORBIX that ran only while
 * somebody had the page open. Its notes (§4) say to run it on the server on a
 * timer and after every stock or work-order change; this is that.
 *
 * It is the page's rule, line for line — the same order, the same history
 * lines, the same emails, the same record in `orbix-matcheck` — so whichever
 * runs, the result is the same. The pack's reference (server/stock-allocation.js)
 * and its eight cases are kept in tests/maint-stock.mjs against this code.
 *
 * Each run holds the loop's head row (the lock every save takes first), so a
 * run and a person's save never interleave, and two runs never overlap.
 * Emails go out after the run is saved.
 *
 * The page asks for a run (POST /:loop/stock-check) instead of running its
 * own, so in Digital Loop there is one stock check and it is this one.
 */

const PRIO = ['Critical', 'High', 'Medium', 'Low']
/** Lines the store resolved outside the store (ORBIX's SP_DONE): they take no stock and no longer hold the job. */
const SP_DONE = { Direct: 'Issued outside store', NotNeeded: 'Not needed' }
const spOk = x => x.st === 'Reserved' || !!SP_DONE[x.st]
const CRIT_PRIO = { A: 'High', B: 'Medium', C: 'Low' }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = n => String(n).padStart(2, '0')
const clone = o => JSON.parse(JSON.stringify(o))
const nowIso = () => new Date().toISOString()
const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** The page's date as shown in emails: 05-Dec-2026. */
const fd = s => {
  if (!s) return '—'
  const p = String(s).split('-').map(Number)
  const d = new Date(p[0], (p[1] || 1) - 1, p[2] || 1)
  return pad(d.getDate()) + '-' + MON[d.getMonth()] + '-' + d.getFullYear()
}
/** The page's document ids (safeId) — so a part's key here is the key the page uses. */
/*
 * Work order emails, as the Maintenance page writes them (mnt.html woMail): one plain sentence, then
 * "Label: value" lines, which the email shows as a details table.
 */
const KIND_L = { PM: 'Preventive maintenance (PM)', Corrective: 'Corrective maintenance', Breakdown: 'Breakdown repair' }
const prioOf = (state, w) => {
  const p = w.planId && state.plans?.[w.planId]
  if (p) return PRIO.includes(p.priority) ? p.priority : CRIT_PRIO[(state.eq?.[p.eqId] || {}).crit] || 'Medium'
  if (PRIO.includes(w.priority)) return w.priority
  return w.kind === 'Breakdown' ? 'Critical' : 'Medium'
}
function woText(state, w, e, lead, more = []) {
  const kl = KIND_L[w.kind] || w.kind || 'Maintenance'
  const type = w.type && w.type !== w.kind && w.type !== 'PM' && !kl.toLowerCase().includes(String(w.type).toLowerCase()) ? ' · ' + w.type : ''
  const L = [lead, '', 'Work order: ' + w.num, 'Maintenance type: ' + kl + type, 'Task: ' + w.task,
    'Equipment: ' + e.name + (e.tag && e.tag !== e.name ? ' (' + e.tag + ')' : ''), 'Priority: ' + prioOf(state, w)]
  if (w.planned) L.push('Planned date: ' + fd(String(w.planned).slice(0, 10)))
  if (w.due) L.push('Due date: ' + fd(String(w.due).slice(0, 10)))
  if (w.tech) L.push('Assigned to: ' + w.tech)
  if (w.shutdown || w.stop) L.push('Shutdown: Equipment shutdown needed')
  return L.concat(more).join('\n')
}
/* Short subjects (the user, 23 Dec): the task and equipment are in the email's details table */
const woSubj = (w, e, what) => `Work order ${w.num} ${what}`

const safeId = t => String(t).trim().replace(/[^A-Za-z0-9_\-.~:@+]/g, '_').slice(0, 80)
export const stockKey = sp => safeId(String(sp.sap || '').trim() || ('n_' + String(sp.n || '').trim().toLowerCase()))

/** Default check interval in minutes when the store has not set one (the page's matEvery()). */
export const DEFAULT_EVERY = 15

/**
 * The stock the check hands out, keyed as the page keys it (its `S.stock`):
 * the shared inventory's materials when there are any (on hand = SAP stock
 * − blocked), else the loop's own stock documents.
 */
export function stockMap(inventory, stockDocs) {
  const mats = Array.isArray(inventory?.mats) ? inventory.mats : []
  if (mats.length) {
    const out = {}
    for (const m of mats) {
      const sap = m.sap || {}
      out[String(m.code)] = { sap: String(m.code), name: m.name, onHand: Math.max(0, (+sap.stock || 0) - (+sap.blocked || 0)), orbix: true }
    }
    return out
  }
  return { ...stockDocs }
}

/**
 * One run of the stock check over a loop's documents. Pure: no database, no
 * clock beyond `at`, no email. Returns what to save and what to send.
 *
 *   state: { wos, plans, eq, stock, inventory, mat }   (by id, as stored)
 *   →      { wos: {id: changed work order}, stock: {id: changed stock doc},
 *            mails: [{k, subject, body, wo}], mat, released, back, moved }
 */
export function allocate(state, src = 'change', at = new Date()) {
  const S = { wos: { ...state.wos }, plans: state.plans || {}, eq: state.eq || {}, stock: state.stock || {} }
  const now = () => at.toISOString()
  const sysLog = t => ({ at: now(), by: 'system', t })
  const planPrio = p => (p && PRIO.includes(p.priority) ? p.priority : CRIT_PRIO[((p && S.eq[p.eqId]) || {}).crit] || 'Medium')
  const woPrio = w => {
    if (w.planId && S.plans[w.planId]) return planPrio(S.plans[w.planId])
    if (PRIO.includes(w.priority)) return w.priority
    return w.kind === 'Breakdown' ? 'Critical' : 'Medium'
  }
  const rank = w => PRIO.indexOf(woPrio(w))
  const woSeq = (a, b) => rank(a) - rank(b) ||
    String(a.planned || a.due || '9999').localeCompare(String(b.planned || b.due || '9999')) ||
    String(a.num || '').localeCompare(String(b.num || ''))
  const onHandOf = k => { const st = S.stock[k]; return st ? Math.max(0, +st.onHand || 0) : null }
  const isShort = w => w.stage === 1 && (w.spares || []).some(s => s.st === 'Short')
  const eqOf = id => S.eq[id] || { name: id, tag: id }

  const R = { at: now(), src, checked: 0, released: [], short: [], back: [], moved: 0 }
  const open = Object.values(S.wos).filter(w => w.stage >= 1 && w.stage < 6)
  const W = {}
  const edit = w => W[w.id] || (W[w.id] = (x => { x.log = Array.isArray(x.log) ? x.log : []; x.spares = Array.isArray(x.spares) ? x.spares : []; return x })(clone(w)))
  const pool = {}, got = {}
  const P = k => { if (!(k in pool)) pool[k] = onHandOf(k); return pool[k] }

  /* 1 · jobs past Material check keep their parts while the store still holds them (started jobs first) */
  const com = open.filter(w => w.stage >= 2).sort((a, b) => (b.stage >= 4) - (a.stage >= 4) || woSeq(a, b))
  for (const w of com) {
    const need = {}
    ;(w.spares || []).forEach(sp => { if (sp.st !== 'Reserved') return; const k = stockKey(sp); if (P(k) === null) return; need[k] = (need[k] || 0) + (+sp.q || 1) })
    if (w.stage >= 4 || Object.keys(need).every(k => pool[k] >= need[k])) {
      for (const k in need) { pool[k] -= need[k]; (got[k] = got[k] || []).push(w.num) }
      continue
    }
    const x = edit(w), lost = Object.keys(need).filter(k => pool[k] < need[k])
    x.stage = 1; R.back.push(x)
    x.spares.forEach(sp => { if (sp.st === 'Reserved') sp.st = 'Checking' })
    x.log.push(sysLog('Stock check: on-hand stock of ' + lost.map(k => (S.stock[k] || {}).name || k).join(', ') + ' fell below what was reserved. Reservation given back; moved back to Material check'))
  }

  /* 2 · Material check queue: priority, then planned / due date, then number */
  const ids = new Set(open.filter(w => w.stage === 1).map(w => w.id).concat(R.back.map(w => w.id)))
  const Q = [...ids].map(id => edit(S.wos[id])).sort(woSeq)
  for (const w of Q) {
    R.checked++
    const was = JSON.stringify(w.spares), newShort = []
    for (const sp of w.spares) {
      if (SP_DONE[sp.st]) continue
      const k = stockKey(sp), q = +sp.q || 1, p = P(k), prev = sp.st
      if (p !== null && p >= q) {
        pool[k] = p - q; (got[k] = got[k] || []).push(w.num); sp.avail = p; sp.by = []
        if (prev !== 'Reserved') { sp.st = 'Reserved'; sp.auto = true; w.log.push(sysLog('Stock check: ' + sp.n + ' × ' + q + ' reserved (' + p + ' free, ' + woPrio(w) + ' priority)')) }
      } else {
        const free = Math.max(0, p || 0), by = (got[k] || []).slice()
        if (prev === 'Reserved') { R.moved++; w.log.push(sysLog('Stock check: ' + sp.n + ' × ' + q + ' reservation given to ' + by.join(', ') + ' (higher priority or earlier date)')) }
        if (prev !== 'Short') {
          sp.notifiedAt = now(); newShort.push(sp)
          w.log.push(sysLog('Hold: ' + sp.n + ' short — need ' + q + ', ' + (p === null ? 'not in store stock' : free + ' free' + (by.length ? ' after ' + by.join(', ') : '')) + '. Notified to store for procurement'))
        }
        sp.st = 'Short'; sp.avail = free; sp.by = by
      }
    }
    if (w.spares.length && w.spares.every(spOk)) {
      w.stage = 2; R.released.push(w)
      w.log.push(sysLog('All material available and reserved — moved to Approval automatically. Maintenance Manager notified'))
    } else if (newShort.length) R.short.push({ w, L: newShort })
    if (JSON.stringify(w.spares) === was && w.stage === S.wos[w.id].stage) delete W[w.id]
  }

  /* 3 · what to save, the stock's reserved figure, emails */
  for (const id in W) S.wos[id] = W[id]
  const res = {}
  Object.values(S.wos).forEach(w => {
    if (w.stage >= 1 && w.stage < 6) (w.spares || []).forEach(sp => { if (sp.st === 'Reserved') { const k = stockKey(sp); res[k] = (res[k] || 0) + (+sp.q || 1) } })
  })
  const stockOut = {}
  for (const k in S.stock) {
    const st = S.stock[k]
    if (st.orbix) continue
    if ((+st.reserved || 0) !== (res[k] || 0)) stockOut[k] = { ...st, reserved: res[k] || 0, updatedAt: now() }
  }

  const mat = clone(state.mat || {})
  const sent = mat.mailed = mat.mailed || {}
  const once = (k, w) => {
    const key = k + ':' + w.id
    if (sent[key]) return false
    sent[key] = at.getTime()
    delete sent[(k === 'ready' ? 'short' : 'ready') + ':' + w.id]
    return true
  }
  const mails = []
  R.released.forEach(w => {
    if (!once('ready', w)) return
    const e = eqOf(w.eqId)
    mails.push({ k: 'ready', wo: w.num, subject: woSubj(w, e, 'ready for approval'),
      body: woText(S, w, e, 'All material for this work order is now in store and reserved, so it has moved from Material check to Approval. Please approve it and assign a technician.',
        ['Current stage: Approval', '', 'Material reserved:', ...w.spares.map(s => '  ' + s.n + ' × ' + s.q)]) })
  })
  R.short.concat(R.back.filter(w => w.stage === 1).map(w => ({ w, L: w.spares.filter(s => s.st === 'Short') }))).forEach(({ w, L }) => {
    if (!L.length || !once('short', w)) return
    const e = eqOf(w.eqId)
    mails.push({ k: 'short', wo: w.num, subject: woSubj(w, e, 'on hold, material short'),
      body: woText(S, w, e, 'This work order is on hold because some material is not in store. Please arrange the parts below. It moves to Approval automatically when the stock is in.',
        ['Current stage: Material check · on hold', '', 'Material short:', ...L.map(s => '  ' + s.n + ': need ' + s.q + ', ' + s.avail + ' free' + (s.by && s.by.length ? ' after ' + s.by.join(', ') : ''))]) })
  })

  R.queued = Object.values(S.wos).filter(isShort).length
  mat.lastRun = at.getTime()
  mat.last = { at: R.at, src: R.src, checked: R.checked, released: R.released.map(w => w.num), back: R.back.map(w => w.num), moved: R.moved, queued: R.queued }
  for (const key in mat.mailed) { const w = S.wos[key.split(':')[1]]; if (!w || w.stage < 1 || w.stage >= 6) delete mat.mailed[key] }
  if (R.released.length || R.back.length || R.moved) mat.lastChange = mat.last

  return {
    wos: W, stock: stockOut, mails, mat,
    released: R.released.map(w => w.id), back: R.back.map(w => w.id), shortNew: R.short.map(x => x.w.id), moved: R.moved,
  }
}

/** The page's alert defaults (evMail), used until Master Data sets the alert. */
const MAIL_DEFS = {
  ready: { name: 'All materials available', to: ['Maintenance Manager'] },
  short: { name: 'Material shortage', to: ['Store Manager', 'Maintenance Manager'] },
  reg: { name: 'New request registered', to: ['Maintenance Manager'] },
  asg: { name: 'Work order assigned', to: ['Technician (assigned)'] },
  val: { name: 'Work submitted for validation', to: ['Maintenance Manager'] },
  over: { name: 'Work order overdue', to: ['Maintenance Manager'] },
  // 21 Dec: two of ORBIX's Plant communication notices, kept as Maintenance email alerts in Digital Loop.
  d7: { name: 'Initial notice', to: ['Plant Manager', 'Production Manager'] },
  npd: { name: 'NPD announcement', to: ['Plant Manager', 'Production Manager', 'Maintenance Manager'] },
}

const STAGES = ['Planned', 'Material check', 'Approval', 'Assigned', 'In progress', 'Closure review', 'Closed']
const shortHold = w => w.stage === 1 && (w.spares || []).some(s => s.st === 'Short')
const stageLabel = w => w.stage < 0 ? 'Cancelled' : shortHold(w) ? 'Material check · Hold (shortage)' : STAGES[w.stage]

/**
 * The page's overdueMail(): one "Work order overdue" email per open work
 * order per due date, recorded in `orbix-matcheck.over`. Pure.
 *   → { over, mails: [{k, subject, body, wo}], changed }
 */
export function overdue(state, at = new Date()) {
  const today = isoDay(at)
  const before = state.mat?.over || {}
  const over = { ...before }
  const eqOf = id => state.eq?.[id] || { name: id, tag: id }
  const late = w => w && w.stage >= 0 && w.stage < 6 && w.due && String(w.due).slice(0, 10) < today
  const mails = []
  for (const w of Object.values(state.wos || {})) {
    if (!late(w) || over[w.id] === w.due) continue
    over[w.id] = w.due
    const e = eqOf(w.eqId)
    mails.push({ k: 'over', wo: w.num, subject: woSubj(w, e, 'overdue'),
      body: woText(state, w, e, `This work order was due on ${fd(String(w.due).slice(0, 10))} and is not finished yet.`, ['Current stage: ' + stageLabel(w)]) })
  }
  for (const id in over) if (!late(state.wos?.[id])) delete over[id]
  return { over, mails, changed: JSON.stringify(over) !== JSON.stringify(before) }
}

/**
 * "Initial notice" (21 Dec): one email per open work order per planned date, the alert's set number of days before
 * that date (7 when unset; ORBIX's Plant communication › Initial notice). A work order planned sooner than that when
 * it is raised is told at once, up to its planned date. Recorded in `orbix-matcheck.notice`. Pure.
 *   → { notice, mails: [{k, subject, body, wo}], changed }
 */
export function initialNotices(state, inventory, at = new Date()) {
  const today = isoDay(at)
  const before = state.mat?.notice || {}
  const notice = { ...before }
  const ev = (inventory?.events || []).find(e => e.k === 'd7')
  const off = Number.isFinite(+ev?.off) && ev?.off !== null && ev?.off !== '' ? Math.max(0, +ev.off) : 7
  const eqOf = id => state.eq?.[id] || { name: id, tag: id }
  const plannedOf = w => String(w?.planned || '').slice(0, 10)
  const open = w => w && w.stage >= 0 && w.stage < 6 && /^\d{4}-\d{2}-\d{2}$/.test(plannedOf(w))
  const from = d => { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() - off); return isoDay(x) }
  const mails = []
  for (const w of Object.values(state.wos || {})) {
    if (!open(w)) continue
    const p = plannedOf(w)
    if (notice[w.id] === p || today < from(p) || today > p) continue
    notice[w.id] = p
    const e = eqOf(w.eqId)
    mails.push({ k: 'd7', wo: w.num, subject: woSubj(w, e, 'planned for ' + fd(p)),
      body: woText(state, w, e, `Advance notice: maintenance is planned on this equipment on ${fd(p)}${w.stop || w.shutdown ? ', and the machine will be stopped' : ''}. Please plan production around it.`, ['Current stage: ' + stageLabel(w)]) })
  }
  for (const id in notice) if (!open(state.wos?.[id])) delete notice[id]
  return { notice, mails, changed: JSON.stringify(notice) !== JSON.stringify(before) }
}

/** Whether a role on a user matches a role named in an email alert (by id or by its ORBIX Master Data name). */
const sameRole = (a, b) => !!a && !!b && (a === b || ALIAS[a] === b || ALIAS[b] === a)

/**
 * Who an email goes to and the email-log line, as the page's evMail() does:
 * the active Master Data users whose role the alert names, plus its extra
 * addresses. Null when nobody is to be told (or the alert is off).
 */
export function addressMail(inventory, k, at = new Date()) {
  if (!inventory) return null
  const def = MAIL_DEFS[k] || { name: k, to: ['Maintenance Manager'] }
  const ev = (inventory.events || []).find(e => e.k === k) || def
  if (ev.on === false) return null
  const users = (inventory.users || []).filter(u => u && u.active)
  const to = [...new Set(users.filter(u => (ev.to || []).some(r => sameRole(u.role, r))).map(u => u.name + ' <' + u.email + '>')
    .concat((ev.mails || []).map(m => m + ' <' + m + '>')))]
  if (!to.length) return null
  return { to, name: ev.name || def.name, t: isoDay(at) + ' ' + pad(at.getHours()) + ':' + pad(at.getMinutes()) }
}

/**
 * Run the stock check for one loop now, save what it changed and send its
 * emails. Returns the run record (what the page shows as "last check"), or
 * null when the loop has no maintenance yet.
 */
export async function runStockCheck(loopId, src = 'change', { quiet = false } = {}) {
  const at = new Date()
  const outcome = await transaction(async tx => {
    const head = await tx.prepare('SELECT rev FROM maint_head WHERE design_id = ? FOR UPDATE').get(loopId)
    if (!head) return null
    const [wos, plans, eq, stockDocs] = await Promise.all(['wos', 'plans', 'equipment', 'stock'].map(c => readAll(tx, loopId, c)))
    let inventory = await readIn(tx, loopId, 'kv', 'orbix-mnt-v2')
    const mat = (await readIn(tx, loopId, 'kv', 'orbix-matcheck')) || {}
    const run = allocate({ wos, plans, eq, stock: stockMap(inventory, stockDocs), mat }, src, at)

    const { out, inventory: logged } = addressAll(inventory, run.mails, at)
    inventory = logged

    // After a save that changed nothing here, leave the loop as it is: no new rev for every page to fetch.
    if (quiet && !Object.keys(run.wos).length && !Object.keys(run.stock).length && !out.length) return { run, out, unchanged: true }
    const rev = await bumpHead(tx, loopId)
    for (const [id, w] of Object.entries(run.wos)) await putIn(tx, loopId, 'wos', id, w, 'system', rev)
    for (const [id, s] of Object.entries(run.stock)) await putIn(tx, loopId, 'stock', id, s, 'system', rev)
    if (out.length) await putIn(tx, loopId, 'kv', 'orbix-mnt-v2', inventory, 'system', rev)
    await putIn(tx, loopId, 'kv', 'orbix-matcheck', run.mat, 'system', rev)
    return { run, out }
  })
  if (!outcome) return null
  await sendAll(loopId, outcome.out)
  return outcome.run.mat
}

/** Who each email goes to, with its line in the email log (kept in the shared inventory, as the page keeps it). */
function addressAll(inventory, mails, at) {
  const out = []
  for (const m of mails) {
    const addr = addressMail(inventory, m.k, at)
    if (!addr) continue
    inventory = { ...inventory, log: [{ t: addr.t, ev: addr.name, to: addr.to, subj: m.subject, body: m.body, wo: m.wo || '' }, ...(inventory.log || [])].slice(0, 400) }
    out.push({ event: m.k, to: addr.to, subject: m.subject, body: m.body, wo: m.wo })
  }
  return { out, inventory }
}

/** Send a run's emails, once its changes are saved. */
async function sendAll(loopId, out) {
  if (!out.length) return
  const loop = await db.prepare('SELECT id, foundry_id, line_id FROM design WHERE id = ?').get(loopId)
  if (!loop) return
  for (const mail of out) {
    try { await sendMaintMail(loop, mail) } catch (error) { console.error(`   !  maintenance email not sent  ${error.message}`) }
  }
}

/**
 * The overdue emails for one loop now (the page sends them every 10 minutes
 * while it is open; the server does it for Digital Loop), and the Initial
 * notices that are due. Returns how many.
 */
export async function runOverdue(loopId, at = new Date()) {
  const outcome = await transaction(async tx => {
    const head = await tx.prepare('SELECT rev FROM maint_head WHERE design_id = ? FOR UPDATE').get(loopId)
    if (!head) return null
    const [wos, eq] = await Promise.all(['wos', 'equipment'].map(c => readAll(tx, loopId, c)))
    const mat = (await readIn(tx, loopId, 'kv', 'orbix-matcheck')) || {}
    const inventory = await readIn(tx, loopId, 'kv', 'orbix-mnt-v2')
    const run = overdue({ wos, eq, mat }, at)
    const tell = initialNotices({ wos, eq, mat }, inventory, at)
    if (!run.changed && !tell.changed) return null
    const { out, inventory: logged } = addressAll(inventory, [...run.mails, ...tell.mails], at)
    const rev = await bumpHead(tx, loopId)
    if (out.length) await putIn(tx, loopId, 'kv', 'orbix-mnt-v2', logged, 'system', rev)
    await putIn(tx, loopId, 'kv', 'orbix-matcheck', { ...mat, over: run.over, notice: tell.notice }, 'system', rev)
    return out
  })
  if (!outcome) return 0
  await sendAll(loopId, outcome)
  return outcome.length
}

/* ------------------------------------------------------------ when it runs --*/

/** Runs waiting per loop: one at a time per loop, and a burst of saves gives one run. */
const pending = new Map()
const AFTER_CHANGE_MS = 1500

/**
 * Run the check for a loop a moment after something that changes stock or
 * work orders was saved (by anyone, from anywhere), once however many saves
 * came in.
 */
export function stockCheckSoon(loopId) {
  if (pending.has(loopId)) return
  const timer = setTimeout(() => {
    pending.delete(loopId)
    runStockCheck(loopId, 'change', { quiet: true }).catch(error => console.error(`   !  stock check failed  ${error.message}`))
  }, AFTER_CHANGE_MS)
  timer.unref?.()
  pending.set(loopId, timer)
}

/**
 * Every minute: each loop with work orders in progress whose check is due —
 * every `settings/matcheck.every` minutes (15 when unset, never when 0),
 * counted from its last run, by the server or a page.
 */
const SWEEP_MS = 60 * 1000
const OVERDUE_MS = 10 * 60 * 1000
const overdueAt = new Map()
export async function stockCheckDue() {
  const open = await db.prepare(
    'SELECT design_id, MIN(stage) AS lo, MAX(stage) AS hi FROM maint_work_order WHERE deleted = 0 AND stage BETWEEN 0 AND 5 GROUP BY design_id'
  ).all()
  // Overdue emails: every 10 minutes per loop with open work orders.
  for (const { design_id: loopId } of open) {
    if (Date.now() - (overdueAt.get(loopId) || 0) < OVERDUE_MS) continue
    overdueAt.set(loopId, Date.now())
    try { await runOverdue(loopId) } catch (error) { console.error(`   !  overdue check failed  ${error.message}`) }
  }
  const loops = open.filter(r => +r.hi >= 1)
  let ran = 0
  for (const { design_id: loopId } of loops) {
    const cfg = await readIn(db, loopId, 'settings', 'matcheck')
    const every = cfg?.every === undefined || cfg?.every === null || cfg?.every === '' ? DEFAULT_EVERY : +cfg.every
    if (!every) continue
    const mat = await readIn(db, loopId, 'kv', 'orbix-matcheck')
    if (Date.now() - (+mat?.lastRun || 0) < every * 60000) continue
    try { await runStockCheck(loopId, 'scheduled'); ran++ } catch (error) { console.error(`   !  stock check failed  ${error.message}`) }
  }
  return ran
}

export function startStockChecker() {
  const timer = setInterval(() => {
    stockCheckDue().catch(error => console.error(`   !  stock check sweep failed  ${error.message}`))
  }, SWEEP_MS)
  timer.unref?.()
  return timer
}
