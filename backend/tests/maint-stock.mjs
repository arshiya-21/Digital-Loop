/**
 * The server's stock check (src/services/maint-stock.js) against the eight
 * cases of ORBIX's reference (ORBIX_Developer_Pack/server/stock-allocation.test.js),
 * plus what the page also does: history lines, emails, the run record.
 *
 *   node tests/maint-stock.mjs
 */
import { allocate, addressMail, stockMap } from '../src/services/maint-stock.js'

let ok = 0, bad = 0
const check = (label, cond, detail) => {
  if (cond) { ok++; console.log('  PASS ', label) } else { bad++; console.log('  FAIL ', label, '::', JSON.stringify(detail)?.slice(0, 300)) }
}

const BUCKET = '10004580'
const plans = { P1: { priority: 'High', eqId: 'MX-1' }, P2: { priority: 'Medium', eqId: 'MX-1' } }
const wo = (id, planId, q, due, stage = 1, st = '') => ({ id, num: id, kind: 'PM', planId, eqId: 'MX-1', due, stage, spares: [{ n: 'Elevator bucket', sap: BUCKET, q, st }] })
const byId = list => Object.fromEntries(list.map(w => [w.id, w]))
const stock = n => ({ [BUCKET]: { onHand: n, name: 'Elevator bucket' } })
/** One run; the work orders after it (changed or not), and what it reported. */
function run({ workOrders, onHand, plans: p = plans, equipment = {}, mat }) {
  const wos = byId(workOrders)
  const r = allocate({ wos, plans: p, eq: equipment, stock: typeof onHand === 'number' ? stock(onHand) : onHand, mat })
  const after = { ...wos, ...r.wos }
  const reserved = {}
  Object.values(after).forEach(w => { if (w.stage >= 1 && w.stage < 6) (w.spares || []).forEach(sp => { if (sp.st === 'Reserved') reserved[sp.sap] = (reserved[sp.sap] || 0) + (+sp.q || 1) }) })
  return { ...r, after, reserved }
}

console.log('ORBIX REFERENCE CASES')
{
  const r = run({ workOrders: [wo('WO-B', 'P2', 8, '2026-12-20'), wo('WO-A', 'P1', 10, '2026-12-30')], onHand: 12 })
  check('1. High priority gets its 10 and moves to Approval', r.after['WO-A'].stage === 2)
  check('1. Medium stays in Material check, short, 2 left after WO-A',
    r.after['WO-B'].stage === 1 && r.after['WO-B'].spares[0].st === 'Short' && r.after['WO-B'].spares[0].avail === 2 &&
    JSON.stringify(r.after['WO-B'].spares[0].by) === '["WO-A"]', r.after['WO-B'].spares[0])
  check('1. never more reserved than in stock; WO-A released', r.reserved[BUCKET] === 10 && JSON.stringify(r.released) === '["WO-A"]', [r.reserved, r.released])
}
{
  const r = run({ workOrders: [wo('WO-late', 'P2', 8, '2026-12-28'), wo('WO-early', 'P2', 8, '2026-12-18')], onHand: 12 })
  check('2. same priority: the earlier date goes first', r.after['WO-early'].stage === 2 && r.after['WO-late'].spares[0].st === 'Short')
}
{
  const first = run({ workOrders: [wo('WO-A', 'P1', 10, '2026-12-30'), wo('WO-B', 'P2', 8, '2026-12-20')], onHand: 12 })
  const r = run({ workOrders: Object.values(first.after), onHand: 20 })
  check('3. stock received: the waiting work order is released', r.after['WO-B'].stage === 2 && JSON.stringify(r.released) === '["WO-B"]' && r.reserved[BUCKET] === 18, [r.released, r.reserved])
}
{
  const r = run({ workOrders: [wo('WO-B', 'P2', 8, '2026-12-20', 2, 'Reserved'), wo('WO-A', 'P1', 10, '2026-12-30')], onHand: 12 })
  check('4. a later, higher priority job does not take parts from one in Approval',
    r.after['WO-B'].stage === 2 && r.after['WO-A'].spares[0].st === 'Short' && r.after['WO-A'].spares[0].avail === 4)
}
{
  const r = run({ workOrders: [wo('WO-A', 'P1', 10, '2026-12-30', 3, 'Reserved'), wo('WO-B', 'P2', 8, '2026-12-20', 2, 'Reserved')], onHand: 15 })
  check('5. stock count falls: the lowest priority not started goes back',
    r.after['WO-A'].stage === 3 && r.after['WO-B'].stage === 1 && JSON.stringify(r.back) === '["WO-B"]' && r.after['WO-B'].spares[0].avail === 5, [r.back, r.after['WO-B'].spares[0]])
}
{
  const r = run({ workOrders: [wo('WO-B', 'P2', 8, '2026-12-20', 4, 'Reserved'), wo('WO-A', 'P1', 10, '2026-12-30', 2, 'Reserved')], onHand: 12 })
  check('6. a started job keeps its parts even when the count is short', r.after['WO-B'].stage === 4 && r.after['WO-A'].stage === 1)
}
{
  const r = run({ workOrders: [{ ...wo('WO-X', 'P1', 1, '2026-12-20'), spares: [{ n: 'Unknown part', sap: '999', q: 1, st: '' }] }], onHand: {} })
  check('7. a part not in store stock at all is short, 0 free', r.after['WO-X'].spares[0].st === 'Short' && r.after['WO-X'].spares[0].avail === 0)
}
{
  const equipment = { 'CD-1': { crit: 'A' }, 'SO-1': { crit: 'C' } }
  const pl = { PA: { eqId: 'CD-1' }, PC: { eqId: 'SO-1' } }
  const r = run({ workOrders: [
    { ...wo('WO-C', 'PC', 6, '2026-12-17'), eqId: 'SO-1' },
    { ...wo('WO-A', 'PA', 6, '2026-12-29'), eqId: 'CD-1' },
    { id: 'WO-BD', num: 'WO-BD', kind: 'Breakdown', planId: '', due: '2026-12-31', stage: 1, spares: [{ n: 'Elevator bucket', sap: BUCKET, q: 6, st: '' }] },
  ], onHand: 12, plans: pl, equipment })
  check('8. Breakdown first, then criticality A, criticality C waits',
    r.after['WO-BD'].stage === 2 && r.after['WO-A'].stage === 2 && r.after['WO-C'].spares[0].st === 'Short')
}

{
  const r = run({ workOrders: [
    { id: 'WO-X', num: 'WO-X', kind: 'PM', planId: 'P1', due: '2026-12-20', stage: 1,
      spares: [{ n: 'Elevator bucket', sap: BUCKET, q: 4, st: 'Short' }, { n: 'Local filter', sap: '99999999', q: 1, st: 'Direct' }] },
    { id: 'WO-Y', num: 'WO-Y', kind: 'PM', planId: 'P2', due: '2026-12-21', stage: 1,
      spares: [{ n: 'Elevator bucket', sap: BUCKET, q: 4, st: 'NotNeeded' }] },
  ], onHand: 4, plans: { P1: { priority: 'High' }, P2: { priority: 'Critical' } } })
  check('9. a line resolved outside the store takes no stock and no longer holds the job',
    r.after['WO-X'].stage === 2 && r.after['WO-X'].spares[1].st === 'Direct' && r.after['WO-Y'].stage === 2 && r.reserved[BUCKET] === 4, [r.after['WO-X'], r.after['WO-Y'], r.reserved])
}

{
  const { overdue } = await import('../src/services/maint-stock.js')
  const at = new Date(2026, 11, 17, 9, 0)
  const wos = { a: { id: 'a', num: 'WO-A', stage: 3, due: '2026-12-10', task: 'T', eqId: 'E' }, b: { id: 'b', num: 'WO-B', stage: 6, due: '2026-12-01' }, c: { id: 'c', num: 'WO-C', stage: 1, due: '2026-12-20' } }
  const r1 = overdue({ wos, eq: { E: { name: 'Mixer', tag: 'MX' } }, mat: { over: { gone: '2026-11-01' } } }, at)
  check('overdue: only open work orders past their due date, once each', r1.mails.length === 1 && r1.mails[0].wo === 'WO-A' && /Current stage: Assigned/.test(r1.mails[0].body) && /^Work order WO-A overdue$/.test(r1.mails[0].subject) && r1.over.a === '2026-12-10' && !('gone' in r1.over), r1)
  const r2 = overdue({ wos, eq: {}, mat: { over: r1.over } }, at)
  check('overdue: nothing new the next time', r2.mails.length === 0 && !r2.changed, r2)
}

{
  const { initialNotices, addressMail } = await import('../src/services/maint-stock.js')
  const at = new Date(2026, 11, 17, 9, 0)
  const eq = { E: { name: 'Mixer', tag: 'MX' } }
  const wos = {
    soon: { id: 'soon', num: 'WO-1', stage: 0, planned: '2026-12-24', task: 'Blade change', eqId: 'E' },
    far: { id: 'far', num: 'WO-2', stage: 1, planned: '2026-12-30', task: 'T', eqId: 'E' },
    past: { id: 'past', num: 'WO-3', stage: 3, planned: '2026-12-10', task: 'T', eqId: 'E' },
    done: { id: 'done', num: 'WO-4', stage: 6, planned: '2026-12-20', task: 'T', eqId: 'E' },
  }
  const inv = { events: [{ k: 'd7', name: 'Initial notice', to: ['Plant Manager'], mails: [] }], users: [{ name: 'P', email: 'p@x.in', role: 'Plant Manager', active: true }] }
  const r1 = initialNotices({ wos, eq, mat: {} }, inv, at)
  check('initial notice: open work orders planned within 7 days, not past, not closed', r1.mails.length === 1 && r1.mails[0].wo === 'WO-1' && r1.mails[0].k === 'd7' && /planned on this equipment on 24-Dec-2026/.test(r1.mails[0].body) && /^Work order WO-1 planned for 24-Dec-2026$/.test(r1.mails[0].subject) && r1.notice.soon === '2026-12-24', r1)
  const r2 = initialNotices({ wos, eq, mat: { notice: r1.notice } }, inv, at)
  check('initial notice: once per planned date', r2.mails.length === 0 && !r2.changed, r2)
  const moved = { ...wos, soon: { ...wos.soon, planned: '2026-12-22' } }
  check('initial notice: again when the planned date moves', initialNotices({ wos: moved, eq, mat: { notice: r1.notice } }, inv, at).mails.length === 1)
  const inv3 = { ...inv, events: [{ ...inv.events[0], off: 3 }] }
  check('initial notice: the alert\'s own days before', initialNotices({ wos, eq, mat: {} }, inv3, at).mails.length === 0 &&
    initialNotices({ wos, eq, mat: {} }, inv3, new Date(2026, 11, 21, 9)).mails.length === 1)
  check('initial notice: goes to the people holding the alert\'s roles', addressMail(inv, 'd7', at)?.to?.[0] === 'P <p@x.in>', addressMail(inv, 'd7', at))
  check('initial notice: switched off sends nothing', addressMail({ ...inv, events: [{ ...inv.events[0], on: false }] }, 'd7', at) === null)
}

console.log('AS THE PAGE DOES IT')
{
  const at = new Date('2026-12-17T10:00:00Z')
  const workOrders = [wo('WO-A', 'P1', 10, '2026-12-30'), wo('WO-B', 'P2', 8, '2026-12-20')]
  const r = allocate({ wos: byId(workOrders), plans, eq: { 'MX-1': { name: 'Bucket elevator', tag: 'BE-1' } }, stock: stock(12), mat: {} }, 'scheduled', at)
  const A = r.wos['WO-A'], B = r.wos['WO-B']
  check('history lines as the page writes them', A.log.some(l => l.t === 'Stock check: Elevator bucket × 10 reserved (12 free, High priority)' && l.by === 'system') &&
    A.log.some(l => /^All material available and reserved — moved to Approval automatically/.test(l.t)) &&
    B.log.some(l => l.t === 'Hold: Elevator bucket short — need 8, 2 free after WO-A. Notified to store for procurement'), [A.log, B.log])
  check('one "ready" and one "short" email', r.mails.length === 2 && r.mails[0].k === 'ready' && /^Work order WO-A ready for approval$/.test(r.mails[0].subject) && /Work order: WO-A/.test(r.mails[0].body) &&
    r.mails[1].k === 'short' && /Elevator bucket: need 8, 2 free after WO-A/.test(r.mails[1].body), r.mails)
  check('the run record the page shows', r.mat.lastRun === at.getTime() && r.mat.last.src === 'scheduled' && r.mat.last.checked === 2 &&
    JSON.stringify(r.mat.last.released) === '["WO-A"]' && r.mat.last.queued === 1 && r.mat.mailed['ready:WO-A'] && r.mat.mailed['short:WO-B'], r.mat)
  const again = allocate({ wos: { 'WO-A': A, 'WO-B': B }, plans, eq: {}, stock: stock(12), mat: r.mat }, 'change', at)
  check('a second run changes nothing and emails nobody again', !Object.keys(again.wos).length && !again.mails.length, again)
  check('stock documents get their reserved figure; inventory parts do not',
    allocate({ wos: byId([wo('W', 'P1', 2, '2026-12-20')]), plans, stock: { [BUCKET]: { onHand: 5 } } }).stock[BUCKET]?.reserved === 2 &&
    !Object.keys(allocate({ wos: byId([wo('W', 'P1', 2, '2026-12-20')]), plans, stock: { [BUCKET]: { onHand: 5, orbix: true } } }).stock).length)
}
{
  const inv = { mats: [{ code: BUCKET, name: 'Elevator bucket', sap: { stock: 9, blocked: 2 } }] }
  check('the inventory is the stock when it has parts (on hand = stock − blocked)', stockMap(inv, { x: { onHand: 1 } })[BUCKET].onHand === 7 && !stockMap(inv, { x: {} }).x)
  check('without inventory parts, the stock documents are', stockMap({ mats: [] }, { x: { onHand: 1 } }).x.onHand === 1)
  const people = { users: [
    { name: 'Asha', email: 'asha@plant.example', role: 'manager', active: true },
    { name: 'Ravi', email: 'ravi@plant.example', role: 'Store Manager', active: true },
    { name: 'Old', email: 'old@plant.example', role: 'manager', active: false },
  ] }
  const ready = addressMail(people, 'ready'), short = addressMail(people, 'short')
  check('"ready" goes to the Maintenance Manager (role by id or by ORBIX name), not to inactive users',
    JSON.stringify(ready.to) === '["Asha <asha@plant.example>"]', ready)
  check('"short" goes to Store and Maintenance Manager', short.to.length === 2, short)
  check('an alert switched off sends nothing', addressMail({ ...people, events: [{ k: 'ready', on: false }] }, 'ready') === null)
  check('extra addresses on an alert are added', addressMail({ ...people, events: [{ k: 'ready', to: [], mails: ['x@plant.example'] }] }, 'ready').to[0] === 'x@plant.example <x@plant.example>')
}

console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
