import { transaction } from '../config/db.js'
import { readAll, bumpHead, putIn } from './maint-store.js'
import { runStockCheck } from './maint-stock.js'

/**
 * PM WORK ORDERS FROM PM PLANS — on the server, around the clock.
 *
 * ORBIX's Maintenance page raises a work order from each active PM plan when
 * the plan falls within its lead time (its `generate()`): calendar plans when
 * the next due date is no more than "Raise WO before due (days)" away,
 * running-hour plans when the machine's hours reach the next service less the
 * lead. A plan has one open work order at a time. One with parts goes straight
 * to the store's Material check, where the stock check reserves its parts.
 *
 * In ORBIX that ran only while somebody who may edit had the page open, so a
 * plan nobody looked at raised nothing. Here it runs on the server: every few
 * minutes, and a moment after a plan or a machine's running hours are saved.
 * The page asks for a run (POST /:loop/pm-check) instead of running its own.
 *
 * It is the page's rule, line for line: the same work-order id
 * (`pm_<plan>_<due>`, so a due date is raised once, whoever raises it), the
 * same number series, fields and history line.
 */

const PRIO = ['Critical', 'High', 'Medium', 'Low']
const CRIT_PRIO = { A: 'High', B: 'Medium', C: 'Low' }
const SAFE0 = 'Isolate power and apply lock-out / tag-out (LOTO)'
const SAFE1 = 'Restore guards, remove LOTO and test run'
const SENT = 'Sent to the store for material check automatically, so its parts are reserved by priority'

const pad = n => String(n).padStart(2, '0')
const clone = o => JSON.parse(JSON.stringify(o))
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parse = s => { const p = String(s || '').split('-').map(Number); return new Date(p[0], (p[1] || 1) - 1, p[2] || 1) }
const addD = (s, n) => { const d = parse(s); d.setDate(d.getDate() + Number(n || 0)); return isoOf(d) }
const diffD = (a, b) => Math.round((parse(a) - parse(b)) / 864e5)
const fn = v => Number(v || 0).toLocaleString('en-IN')
/** The page's document ids (safeId). */
const safeId = t => String(t).trim().replace(/[^A-Za-z0-9_\-.~:@+]/g, '_').slice(0, 80)

/**
 * The work orders due to be raised or sent to the store now. Pure.
 * `state`: { plans, eq, wos } by id. → { wos: { id: workOrder }, raised: [ids], released: [ids] }
 */
export function raise(state, at = new Date()) {
  const S = { plans: state.plans || {}, eq: state.eq || {}, wos: { ...(state.wos || {}) } }
  const now = at.toISOString()
  const today = isoOf(at)
  const sysLog = t => ({ at: now, by: 'system', t })
  const eqOf = id => S.eq[id] || { name: id, tag: id }
  const planPrio = p => (p && PRIO.includes(p.priority) ? p.priority : CRIT_PRIO[((p && S.eq[p.eqId]) || {}).crit] || 'Medium')
  const trigText = p => (p.trigger === 'hours' ? `Every ${fn(p.interval)} run h` : `Every ${fn(p.interval)} days`)
  const openWOfor = pid => Object.values(S.wos).find(w => w.planId === pid && w.stage >= 0 && w.stage < 6)
  const condFor = (e, cpm) => ((e && e.cps) || []).filter(c => !cpm || cpm.includes(c.id)).map(c => ({ id: c.id, p: c.p, u: c.u || '', min: c.min, max: c.max, wb: c.wb, v: '' }))
  const year = at.getFullYear()
  const re = new RegExp(`^WO-${year}-(\\d+)$`)
  let top = 0
  Object.values(S.wos).forEach(w => { const m = re.exec(w.num || ''); if (m) top = Math.max(top, +m[1]) })
  const nextNum = () => `WO-${year}-${String(++top).padStart(4, '0')}`

  const makeWO = (p, key, due, id) => {
    const e = eqOf(p.eqId), safe = p.safety !== false
    const checks = (safe ? [SAFE0] : []).concat(p.checklist || []).concat(safe ? [SAFE1] : [])
    return {
      id, num: nextNum(), kind: 'PM', priority: planPrio(p), eqId: p.eqId, planId: p.id, task: p.task, type: p.type, trigger: trigText(p), hoursPlan: p.trigger === 'hours',
      due, dueKey: key, stage: 0, tech: '', planned: '', skill: p.skill || '', duration: +p.duration || 0, shutdown: !!p.shutdown, downtime: p.shutdown ? (+p.downtime || 0) : 0, sop: p.sop || '', sopFile: p.sopFile || null,
      checklist: checks.map(t => ({ t, d: false })), readings: (p.readings || []).map(r => ({ l: r.u ? `${r.l} (${r.u})` : r.l, min: r.min, max: r.max, v: '' })), cond: condFor(e, p.cpm || null),
      spares: (p.spares || []).map(s => ({ n: s.n, sap: s.sap, q: s.q, st: '' })), findings: '', actual: '', meter: '',
      log: [{ at: now, by: 'system', t: `Created from PM plan (${trigText(p)}) for ${e.name}` }], createdAt: now,
    }
  }

  const out = {}, raised = [], released = []
  // PM work orders still waiting at Planned with parts go to the store.
  for (const w0 of Object.values(S.wos)) {
    if (w0.kind === 'PM' && w0.stage === 0 && (w0.spares || []).length) {
      const w = clone(w0)
      w.stage = 1; w.log = Array.isArray(w.log) ? w.log : []; w.log.push(sysLog(SENT))
      S.wos[w.id] = out[w.id] = w; released.push(w.id)
    }
  }
  // Oldest plan first: when two fall due together, the one registered first takes the lower number.
  const plans = Object.values(S.plans).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id)))
  for (const p of plans) {
    if (p.status !== 'active' || !S.eq[p.eqId]) continue
    let key, due, inWin
    if (p.trigger === 'hours') {
      const e = S.eq[p.eqId], run = +e.runHours || 0, hpd = +e.hpd || 20
      inWin = run >= (+p.nextAt || 0) - (+p.lead || 0)
      key = `h${+p.nextAt || 0}`
      due = addD(today, Math.max(0, Math.ceil(((+p.nextAt || 0) - run) / hpd)))
    } else {
      if (!p.nextDue) continue
      inWin = diffD(p.nextDue, today) <= (+p.lead || 0)
      key = p.nextDue; due = p.nextDue
    }
    if (!inWin) continue
    const id = safeId(`pm_${p.id}_${key}`)
    if (S.wos[id] || openWOfor(p.id)) continue
    const w = makeWO(p, key, due, id)
    if (w.spares.length) { w.stage = 1; w.log.push(sysLog(SENT)); released.push(id) }
    S.wos[id] = out[id] = w; raised.push(id)
  }
  return { wos: out, raised, released }
}

/**
 * Raise what is due in one loop now, then (when any went to the store) run
 * the stock check so their parts are reserved. Holds the loop's head row like
 * every save. → { raised, released } or null when the loop has no maintenance.
 */
export async function runPmCheck(loopId, at = new Date()) {
  const outcome = await transaction(async tx => {
    const head = await tx.prepare('SELECT rev FROM maint_head WHERE design_id = ? FOR UPDATE').get(loopId)
    if (!head) return null
    const [plans, eq, wos] = await Promise.all(['plans', 'equipment', 'wos'].map(c => readAll(tx, loopId, c)))
    const run = raise({ plans, eq, wos }, at)
    if (!Object.keys(run.wos).length) return run
    const rev = await bumpHead(tx, loopId)
    for (const [id, w] of Object.entries(run.wos)) await putIn(tx, loopId, 'wos', id, w, 'system', rev)
    return run
  })
  if (!outcome) return null
  if (outcome.released.length) await runStockCheck(loopId, 'raised')
  return { raised: outcome.raised, released: outcome.released }
}

/* ------------------------------------------------------------ when it runs --*/

const pending = new Map()
const AFTER_CHANGE_MS = 1200

/** A moment after a plan or a machine (its running hours) is saved: once however many saves came in. */
export function pmCheckSoon(loopId) {
  if (pending.has(loopId)) return
  const timer = setTimeout(() => {
    pending.delete(loopId)
    runPmCheck(loopId).catch(error => console.error(`   !  PM check failed  ${error.message}`))
  }, AFTER_CHANGE_MS)
  timer.unref?.()
  pending.set(loopId, timer)
}

/** Every 10 minutes, each loop with PM plans: a due date that arrived overnight raises its work order. */
const SWEEP_MS = 10 * 60 * 1000
export async function pmCheckAll(runner) {
  const loops = await runner.prepare('SELECT DISTINCT design_id FROM maint_plan WHERE deleted = 0').all()
  let raised = 0
  for (const { design_id: loopId } of loops) {
    try { raised += (await runPmCheck(loopId))?.raised.length || 0 } catch (error) { console.error(`   !  PM check failed  ${error.message}`) }
  }
  return raised
}

export function startPmChecker(runner) {
  const tick = () => pmCheckAll(runner).catch(error => console.error(`   !  PM sweep failed  ${error.message}`))
  const first = setTimeout(tick, 20 * 1000)
  first.unref?.()
  const timer = setInterval(tick, SWEEP_MS)
  timer.unref?.()
  return { first, timer }
}
