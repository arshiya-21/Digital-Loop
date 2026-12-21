import { db, now, transaction } from '../config/db.js'

/**
 * MAINTENANCE STORE — the documents of ORBIX's Maintenance module, per loop.
 *
 * The module (sandman/orbix/mnt.html) was written against a small document
 * store: collections of documents it reads whole, watches, and writes whole.
 * This is that store, on the `maint_*` tables (database/schema.sql). Each
 * collection has a table; each table keeps the document as written plus a few
 * columns copied out of it so the data can be queried and reported on.
 *
 * Every write raises the loop's `maint_head.rev` inside the same transaction,
 * and stamps the row with it. A page keeps the highest rev it has seen and
 * asks for everything after it, so changes made in another browser arrive in
 * order and none are skipped. The head row is locked for the length of the
 * write, which also means two writes to one loop never interleave.
 */

const text = (value, max) => (value === undefined || value === null || value === '' ? null : String(value).slice(0, max))
const number = value => (value === undefined || value === null || value === '' || !Number.isFinite(+value) ? null : +value)
const day = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null)

/**
 * The collections the module uses, their tables, and the columns copied out of
 * each document. Anything not listed is refused.
 */
export const COLLECTIONS = {
  equipment: {
    table: 'maint_equipment',
    columns: d => ({ tag: text(d.tag, 160), name: text(d.name, 200), area: text(d.area, 160), crit: text(d.crit, 4) }),
  },
  plans: {
    table: 'maint_plan',
    columns: d => ({ eq_id: text(d.eqId, 80), task: text(d.task, 300), priority: text(d.priority, 12) }),
  },
  wos: {
    table: 'maint_work_order',
    columns: d => ({
      num: text(d.num, 40), kind: text(d.kind, 40), plan_id: text(d.planId, 80), eq_id: text(d.eqId, 80),
      stage: Number.isInteger(d.stage) ? d.stage : null, priority: text(d.priority, 12), due: day(d.due), planned: day(d.planned),
    }),
  },
  stock: {
    table: 'maint_stock',
    columns: d => ({ name: text(d.name, 200), on_hand: number(d.onHand), reserved: number(d.reserved) }),
  },
  roles: { table: 'maint_role', columns: d => ({ role: text(d.role, 80) }) },
  members: { table: 'maint_member', columns: d => ({ name: text(d.name, 200) }) },
  settings: { table: 'maint_setting', columns: () => ({}) },
  // What ORBIX keeps in the browser's localStorage: the shared inventory and the stock-check record.
  kv: { table: 'maint_store', columns: () => ({}) },
}

/** The browser-side keys the module may keep in `kv`. */
export const KV_KEYS = ['orbix-mnt-v2', 'orbix-matcheck']

/** Largest document, as JSON. The shared inventory (materials, SAP list, email log) is the big one. */
export const MAX_BYTES = { kv: 6 * 1024 * 1024, default: 512 * 1024 }

export const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 160 && !/[/\\\u0000-\u001f]/.test(id)

/** The loop's current rev (0 when nothing has been written yet). */
export async function headRev(loopId, runner = db) {
  const row = await runner.prepare('SELECT rev FROM maint_head WHERE design_id = ?').get(loopId)
  return row ? Number(row.rev) : 0
}

/**
 * Every document changed after `since` (all of them when `since` is 0), in
 * the order they were written, and the rev to ask from next time. Deleted documents come back as `data: null`
 * so the pages that still show them drop them; a first load leaves them out.
 */
export async function changes(loopId, since = 0) {
  const rev = await headRev(loopId)
  const docs = []
  if (rev > since) {
    for (const [c, { table }] of Object.entries(COLLECTIONS)) {
      const rows = await db.prepare(
        `SELECT id, data, deleted, rev FROM ${table} WHERE design_id = ? AND rev > ? AND rev <= ? ORDER BY rev`
      ).all(loopId, since, rev)
      for (const row of rows) {
        if (row.deleted) {
          if (since > 0) docs.push({ c, id: row.id, data: null, rev: Number(row.rev) })
          continue
        }
        let data = null
        try { data = JSON.parse(row.data) } catch { continue }
        docs.push({ c, id: row.id, data, rev: Number(row.rev) })
      }
    }
  }
  // In the order they were written, whatever their collection.
  docs.sort((a, b) => a.rev - b.rev)
  return { rev, docs: docs.map(({ c, id, data }) => ({ c, id, data })) }
}

/** One document, or null. */
export async function readDoc(loopId, c, id) {
  const spec = COLLECTIONS[c]
  if (!spec) return null
  const row = await db.prepare(`SELECT data FROM ${spec.table} WHERE design_id = ? AND id = ? AND deleted = 0`).get(loopId, id)
  if (!row) return null
  try { return JSON.parse(row.data) } catch { return null }
}

/**
 * A work order's number, made unique in the loop.
 *
 * The module numbers a new work order itself (WO-<year>-<n>, one more than the
 * highest it has seen), so two people raising one in the same few seconds get
 * the same number. The second to be saved is given the next free one. A work
 * order that keeps the number it was saved with is never renumbered. Runs
 * inside the write's transaction, which holds the loop's head row, so two
 * writes cannot both take the same "next".
 */
async function uniqueNumber(tx, loopId, id, data) {
  const num = typeof data.num === 'string' ? data.num : ''
  if (!num) return data
  const mine = await tx.prepare('SELECT num FROM maint_work_order WHERE design_id = ? AND id = ?').get(loopId, id)
  if (mine && mine.num === num) return data
  const clash = await tx.prepare(
    'SELECT id FROM maint_work_order WHERE design_id = ? AND num = ? AND id <> ? AND deleted = 0 LIMIT 1'
  ).get(loopId, num, id)
  if (!clash) return data
  const match = /^(.*-)(\d+)$/.exec(num)
  if (!match) return data
  const [, prefix, digits] = match
  const rows = await tx.prepare(
    'SELECT num FROM maint_work_order WHERE design_id = ? AND num LIKE ? AND deleted = 0'
  ).all(loopId, `${prefix.replace(/[\\%_]/g, '\\$&')}%`)
  let top = 0
  for (const row of rows) {
    const n = Number(String(row.num).slice(prefix.length))
    if (Number.isInteger(n) && n > top) top = n
  }
  return { ...data, num: prefix + String(top + 1).padStart(digits.length, '0') }
}

/** Every live document of one collection in the loop, by id. */
export async function readAll(runner, loopId, c) {
  const rows = await runner.prepare(`SELECT id, data FROM ${COLLECTIONS[c].table} WHERE design_id = ? AND deleted = 0`).all(loopId)
  const out = {}
  for (const row of rows) {
    try { out[row.id] = JSON.parse(row.data) } catch { /* a damaged row is left out */ }
  }
  return out
}

/** One document inside a transaction, or null. */
export async function readIn(runner, loopId, c, id) {
  const row = await runner.prepare(`SELECT data FROM ${COLLECTIONS[c].table} WHERE design_id = ? AND id = ? AND deleted = 0`).get(loopId, id)
  if (!row) return null
  try { return JSON.parse(row.data) } catch { return null }
}

/**
 * Take the loop's head row for this transaction and raise its rev: every
 * write to the loop starts here, so writes (a person's save, the stock check)
 * never interleave. Returns the new rev, which the documents written in this
 * transaction are stamped with.
 */
export async function bumpHead(tx, loopId) {
  await tx.prepare(
    'INSERT INTO maint_head (design_id, rev) VALUES (?, 1) ON DUPLICATE KEY UPDATE rev = rev + 1'
  ).run(loopId)
  return headRev(loopId, tx)
}

/** Store one document (or with `data === null`, mark it deleted) at `rev`. */
export async function putIn(tx, loopId, c, id, data, by, rev) {
  const spec = COLLECTIONS[c]
  const at = now()
  if (data === null) {
    await tx.prepare(
      `UPDATE ${spec.table} SET deleted = 1, rev = ?, updated_by = ?, updated_at = ? WHERE design_id = ? AND id = ?`
    ).run(rev, by, at, loopId, id)
    return
  }
  const extra = spec.columns(data)
  const names = Object.keys(extra)
  const cols = ['design_id', 'id', ...names, 'data', 'rev', 'deleted', 'updated_by', 'updated_at']
  const values = [loopId, id, ...names.map(n => extra[n]), JSON.stringify(data), rev, 0, by, at]
  const update = [...names, 'data', 'rev', 'deleted', 'updated_by', 'updated_at'].map(n => `${n} = VALUES(${n})`).join(', ')
  await tx.prepare(
    `INSERT INTO ${spec.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON DUPLICATE KEY UPDATE ${update}`
  ).run(...values)
}

/**
 * Write (or with `data === null`, delete) one document. Returns the new rev,
 * and the document as stored when the server had to change it (a work order
 * renumbered); otherwise it is stored exactly as given.
 *
 * `check(before, tx)`, when given, runs inside the transaction once the loop
 * is held, with the document as it is now (null if new): it throws to refuse
 * the write, and nothing is saved. The caller has already checked the
 * collection, the id and the size.
 */
export async function writeDoc(loopId, c, id, data, by, check) {
  return transaction(async tx => {
    const rev = await bumpHead(tx, loopId)
    if (check) await check(await readIn(tx, loopId, c, id), tx)
    if (data === null) {
      await putIn(tx, loopId, c, id, null, by, rev)
      return { rev }
    }
    const given = data
    if (c === 'wos') data = await uniqueNumber(tx, loopId, id, data)
    await putIn(tx, loopId, c, id, data, by, rev)
    return data === given ? { rev } : { rev, data }
  })
}

/* ------------------------------------------------------------------ files --*/

export async function saveFile(loopId, { id, name, contentType, body }, by) {
  await db.prepare(
    'INSERT INTO maint_file (design_id, id, name, content_type, size_bytes, body, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(loopId, id, name, contentType, body.length, body, by, now())
}

export const readFile = (loopId, id) =>
  db.prepare('SELECT name, content_type, body FROM maint_file WHERE design_id = ? AND id = ?').get(loopId, id)

/* ------------------------------------------------------- the QR phone page --*/

const STAGES = ['Planned', 'Material check', 'Approval', 'Assigned', 'In progress', 'Closure review', 'Closed']
const PRIO_RANK = { Critical: 0, High: 1, Medium: 2, Low: 3 }
const json = text => { try { return JSON.parse(text) } catch { return null } }

/**
 * What the machine's QR page shows of its maintenance: its open work orders,
 * its PM plans' next dates and the last job done. Read-only. The machine is
 * found by the drawing's block (`blk`, which the module records when it takes
 * the machine from the loop) or else by its tag. Null when Maintenance has no
 * record of it.
 */
export async function machineSummary(loopId, equipKey, tag, { withId = false, eqId: byId = null } = {}) {
  const machines = await db.prepare('SELECT id, tag, data FROM maint_equipment WHERE design_id = ? AND deleted = 0').all(loopId)
  const all = machines.map(row => ({ row, data: json(row.data) || {} }))
  const found = (byId && all.find(({ row }) => row.id === byId)) ||
    (!byId && (all.find(({ data }) => String(data.blk || '') === String(equipKey)) || all.find(({ row }) => row.tag && row.tag === tag)))
  if (!found) return null
  const eqId = found.row.id
  const today = new Date().toISOString().slice(0, 10)

  const orders = (await db.prepare(
    'SELECT id, data FROM maint_work_order WHERE design_id = ? AND eq_id = ? AND deleted = 0'
  ).all(loopId, eqId)).map(row => { const w = json(row.data); return w && Object.assign(w, { _id: row.id }) }).filter(Boolean)

  const open = orders.filter(w => Number.isInteger(w.stage) && w.stage >= 0 && w.stage < 6)
    .map(w => ({
      ...(withId ? { id: w._id } : {}),
      num: w.num || '',
      task: w.task || '',
      kind: w.kind || '',
      stage: STAGES[w.stage],
      priority: w.priority || '',
      due: w.due || null,
      late: !!w.due && w.due < today,
      shortOfParts: w.stage === 1 && (w.spares || []).some(s => s.st === 'Short'),
    }))
    .sort((a, b) => (PRIO_RANK[a.priority] ?? 9) - (PRIO_RANK[b.priority] ?? 9) || String(a.due || '9').localeCompare(String(b.due || '9')))
    .slice(0, 10)

  const closed = orders.filter(w => w.stage === 6).sort((a, b) => String(b.closedAt || b.closedDate || '').localeCompare(String(a.closedAt || a.closedDate || '')))[0]

  const plans = (await db.prepare(
    'SELECT data FROM maint_plan WHERE design_id = ? AND eq_id = ? AND deleted = 0'
  ).all(loopId, eqId)).map(row => json(row.data)).filter(p => p && p.status === 'active')
  const runHours = Number(found.data.runHours) || 0
  const next = plans.map(p => p.trigger === 'hours'
    ? { task: p.task || '', due: null, atHours: Number(p.nextAt) || null, late: Number(p.nextAt) > 0 && runHours >= Number(p.nextAt) }
    : { task: p.task || '', due: p.nextDue || null, atHours: null, late: !!p.nextDue && p.nextDue < today })
    .sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9')))
    .slice(0, 8)

  return {
    // The module's record, for opening it from the studio (not sent to the QR page).
    ...(withId ? { eqId: eqId, blk: found.data.blk || null, detail: await machineDetail(loopId, found.data, orders, today) } : {}),
    name: found.data.name || '',
    area: found.data.area || '',
    criticality: found.data.crit || '',
    runHours: runHours || null,
    open,
    next,
    lastDone: closed ? { num: closed.num || '', task: closed.task || '', date: closed.closedDate || String(closed.closedAt || '').slice(0, 10) || null } : null,
  }
}

/**
 * Everything the studio's machine pop-up shows, worked out from the loop's own
 * records (nothing is a sample): every PM plan of the machine, life and health
 * from its work orders, the last 30 days and the last work. Spend is the spares
 * used, at the store's cost per part.
 */
const DAY = 86400000
async function machineDetail(loopId, eq, orders, today) {
  const eqId = eq.id
  const planRows = (await db.prepare('SELECT id, data FROM maint_plan WHERE design_id = ? AND eq_id = ? AND deleted = 0').all(loopId, eqId))
    .map(row => { const p = json(row.data); return p && Object.assign(p, { _id: row.id }) }).filter(Boolean)
  const inv = json((await db.prepare("SELECT data FROM maint_store WHERE design_id = ? AND id = 'orbix-mnt-v2' AND deleted = 0").get(loopId))?.data) || {}
  const cost = new Map((Array.isArray(inv.mats) ? inv.mats : []).map(m => [String(m.code), Number(m.cost) || 0]))
  const runHours = Number(eq.runHours) || 0
  const now = Date.parse(`${today}T00:00:00Z`)
  const ago = d => (d ? Math.round((now - Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`)) / DAY) : null)
  const spend = w => (w.spares || []).reduce((s, x) => s + (Number(x.q) || 0) * (cost.get(String(x.sap)) || 0), 0)
  const closedOn = w => w.closedDate || String(w.closedAt || '').slice(0, 10) || null
  const raisedOn = w => String(w.createdAt || w.due || '').slice(0, 10) || null
  const isBreak = w => /breakdown/i.test(`${w.kind || ''} ${w.type || ''}`)
  const isRequest = w => /breakdown|corrective/i.test(`${w.kind || ''} ${w.type || ''}`)
  const isPm = w => /preventive|^pm$/i.test(String(w.type || w.kind || ''))
  const isOverhaul = w => /overhaul/i.test(`${w.type || ''} ${w.task || ''}`)
  const closed = orders.filter(w => w.stage === 6).sort((a, b) => String(closedOn(b) || '').localeCompare(String(closedOn(a) || '')))
  const lastOf = f => closed.find(f) || null
  const within = (d, days) => d != null && ago(d) != null && ago(d) <= days

  const plans = planRows.map(p => {
    const hours = p.trigger === 'hours'
    const every = Number(p.interval) || 0
    const late = hours ? Number(p.nextAt) > 0 && runHours >= Number(p.nextAt) : !!p.nextDue && p.nextDue < today
    return {
      id: p._id, task: p.task || '', type: p.type || '', status: p.status || '',
      every: every ? (hours ? `Every ${every.toLocaleString('en-GB')} running hours` : `Every ${every} day${every === 1 ? '' : 's'}`) : '',
      nextDue: hours ? null : p.nextDue || null, nextAt: hours ? Number(p.nextAt) || null : null,
      daysLate: !hours && late ? ago(p.nextDue) : null, late,
      lastDone: p.lastDone || null, steps: Array.isArray(p.checklist) ? p.checklist.slice(0, 8).map(String) : [],
      duration: Number(p.duration) || null, skill: p.skill || '', shutdown: !!p.shutdown,
      // Its SOP: the reference and the attached file (this detail is only for the studio), opened in the SOP preview.
      sop: p.sop || '', sopFile: p.sopFile?.id ? { id: String(p.sopFile.id), name: String(p.sopFile.name || ''), type: String(p.sopFile.type || '') } : null,
    }
  }).sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || (b.late - a.late) || String(a.nextDue || '9').localeCompare(String(b.nextDue || '9')))

  const breaks = orders.filter(isBreak)
  const breaks12 = breaks.filter(w => within(raisedOn(w), 365))
  const repaired12 = breaks12.filter(w => w.stage === 6)
  const repairH = repaired12.map(w => Number(w.actual) || Number(w.duration) || 0).filter(h => h > 0)
  const down12 = orders.filter(w => w.stage === 6 && within(closedOn(w), 365)).reduce((s, w) => s + (w.shutdown || isBreak(w) ? Number(w.downtime) || Number(w.actual) || 0 : 0), 0)
  const hoursYear = 365 * (Number(eq.hpd) || 24)
  const lastOverhaul = lastOf(isOverhaul)
  const overhaulPlan = planRows.find(p => /overhaul/i.test(`${p.type || ''} ${p.task || ''}`) && p.nextDue)
  const overduePm = plans.filter(p => p.status === 'active' && p.late).length
  const lateWo = orders.filter(w => Number.isInteger(w.stage) && w.stage < 6 && w.due && w.due < today).length
  const breaks90 = breaks.filter(w => within(raisedOn(w), 90)).length
  const score = Math.max(0, Math.min(100, 100 - 8 * overduePm - 10 * breaks90 - 5 * lateWo))

  const in30 = orders.filter(w => w.stage === 6 && within(closedOn(w), 30))
  const last = closed[0] || null
  return {
    spec: { make: eq.make || '', model: eq.spec?.model || '', serial: eq.spec?.serial || '', power: eq.spec?.power || '', capacity: eq.spec?.capacity || '', manufacturer: eq.spec?.manufacturer || '' },
    hpd: Number(eq.hpd) || null,
    plans,
    health: {
      score, label: score >= 80 ? 'Healthy' : score >= 60 ? 'Watch' : 'At risk',
      overduePm, lateWo, breakdowns90: breaks90,
      lastPreventive: closedOn(lastOf(isPm) || {}) , lastBreakdown: closedOn(lastOf(isBreak) || {}) || raisedOn(breaks.sort((a, b) => String(raisedOn(b)).localeCompare(String(raisedOn(a))))[0] || {}),
      lastOverhaul: lastOverhaul ? closedOn(lastOverhaul) : null,
      nextOverhaul: overhaulPlan ? overhaulPlan.nextDue : null,
      breakdowns12: breaks12.length, breakdownsAll: breaks.length,
      repairCost12: Math.round(breaks12.reduce((s, w) => s + spend(w), 0)),
      mtbfH: breaks12.length ? Math.round(hoursYear / breaks12.length) : null,
      mttrH: repairH.length ? +(repairH.reduce((s, h) => s + h, 0) / repairH.length).toFixed(1) : null,
      availability: +(Math.max(0, 100 * (1 - down12 / hoursYear))).toFixed(1),
    },
    last30: {
      jobs: in30.length,
      requests: orders.filter(w => isRequest(w) && within(raisedOn(w), 30)).length,
      downtimeH: +in30.reduce((s, w) => s + (w.shutdown || isBreak(w) ? Number(w.downtime) || Number(w.actual) || 0 : 0), 0).toFixed(1),
      spend: Math.round(in30.reduce((s, w) => s + spend(w), 0)),
    },
    lastWork: last ? { num: last.num || '', task: last.task || '', date: closedOn(last), by: last.tech || '', hours: Number(last.actual) || null, findings: String(last.findings || '').slice(0, 300) } : null,
  }
}
