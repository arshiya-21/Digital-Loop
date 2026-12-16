import { readRows } from './db-connect.js'
import {
  NAME, dialectOf, tableRef, sinceOf, configOf, connectionOf, bookingOf, readBooking, loopEquipment,
} from './trace-booking.js'

/**
 * COMPONENT TRACEABILITY — the consumption table.
 *
 * A second table beside Production Booking, connected the same way (a
 * database registered in Data sources, a table, its columns): the plant's
 * sand consumption, one row per mixer, shift and component with the boxes it
 * made sand for. Each row is given the time its component ran, from the
 * booking, as the plant's consumptionTimestamp.py does:
 *
 *   - rows meet on the same production date, shift and component;
 *   - the booking rows of that component in that shift, in time order, are
 *     split into as many consecutive groups as there are consumption rows,
 *     the split whose mould counts come closest to each row's boxes;
 *   - a consumption row's start is its group's first start, its end the last
 *     end — continuous booking rows join, separate runs stay apart.
 *
 * Without a shift column on either table, rows meet on date and component.
 */

const DAYS = Math.max(2, Number(process.env.DL_TRACE_DAYS) || 7)
const MAX_ROWS = 20000
const FRESH_MS = 60_000
/** At most this many extra value columns (sand, bentonite, water …) are read and shown. */
const MAX_VALUES = 16

const COLS = ['date', 'time', 'shift', 'componentId', 'componentName', 'mixer', 'boxes', 'batches', 'deleted']
const NEED = ['date', 'componentId', 'boxes']
export const CONSUMPTION_COLUMNS = {
  date: 'date', time: '', shift: '', componentId: 'component_id', componentName: '', mixer: '', boxes: 'no_of_boxes',
  batches: '', deleted: '',
}

/** What the page sends, cut down to what is kept. Host, user and password are not. */
export function consumptionFrom(body) {
  const columns = {}
  for (const k of COLS) columns[k] = String(body?.columns?.[k] ?? '').trim().slice(0, 64)
  const values = (Array.isArray(body?.values) ? body.values : [])
    .map(v => String(v ?? '').trim().slice(0, 64)).filter(Boolean).slice(0, MAX_VALUES)
  return {
    sourceId: String(body?.sourceId || '').slice(0, 80),
    sourceName: String(body?.sourceName || '').slice(0, 120),
    database: String(body?.database || '').slice(0, 128),
    table: String(body?.table || '').slice(0, 200),
    columns,
    values: [...new Set(values)],
  }
}

function columnsOf(source) {
  const c = { ...CONSUMPTION_COLUMNS, ...(source?.columns || {}) }
  for (const k of COLS) {
    c[k] = String(c[k] ?? '').trim()
    if (c[k] && !NAME.test(c[k])) return { error: `The column for ${k} can be letters, digits, _ and spaces only.` }
  }
  for (const k of NEED) if (!c[k]) return { error: `Choose the column for ${k === 'boxes' ? 'No of Boxes' : k}.` }
  const values = (source?.values || []).filter(v => NAME.test(v))
  return { columns: c, values }
}

/** The one SELECT for a consumption table, every name checked, the date bound as a parameter. */
export function buildConsumptionStatement(row, source, { since, top, order = true } = {}) {
  const D = dialectOf(row)
  if (!D) return { error: 'The consumption table can be read from MySQL, MariaDB, SQL Server, Azure SQL or PostgreSQL.' }
  const t = tableRef(D, source?.table, source?.database && source.database !== row.database_name ? source.database : '')
  if (!t) return { error: 'The table or view name can be letters, digits and _ only.' }
  const cc = columnsOf(source)
  if (cc.error) return cc
  const c = cc.columns
  const col = name => `b.${D.q(name)}`
  const opt = (k, as) => `${c[k] ? col(c[k]) : 'NULL'} AS ${as}`
  const params = [since.day]
  const where = [`${col(c.date)} >= ${D.p(1)}`]
  if (c.deleted) where.push(D.notDeleted(col(c.deleted)))
  const values = cc.values.map((v, i) => `${col(v)} AS v${i}`)
  const sql = `SELECT ${D.day(col(c.date))} AS d, ${c.time ? D.time(col(c.time)) : 'NULL'} AS tm, ${opt('shift', 'sh')}, ` +
    `${col(c.componentId)} AS componentId, ${opt('componentName', 'componentName')}, ${opt('mixer', 'mixer')}, ` +
    `${col(c.boxes)} AS boxes, ${opt('batches', 'batches')}${values.length ? ', ' + values.join(', ') : ''} ` +
    `FROM ${t} b WHERE ${where.join(' AND ')}` +
    (order ? ` ORDER BY ${col(c.date)}${c.time ? ', ' + col(c.time) : ''}` : '')
  return { sql: D.limit(sql, top || MAX_ROWS + 1), params, values: cc.values }
}

const text = v => (v == null ? '' : String(v).trim())
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const shiftKey = v => text(v).toUpperCase()
const hhmm = v => { const m = /^(\d{1,2}):(\d{2})/.exec(text(v)); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '' }
/** Numbers that are whole in one table and decimal in another still meet: 51010007 and "51010007.0". */
const compKey = v => { const s = text(v); return /^\d+\.0+$/.test(s) ? s.replace(/\.0+$/, '') : s }

/**
 * Booking rows 0..m-1 (in time order) → n consecutive groups, the split whose
 * mould counts are closest to the n consumption rows' boxes.
 */
export function splitByBoxes(boxes, moulds) {
  const n = boxes.length, m = moulds.length
  const pre = [0]
  for (const x of moulds) pre.push(pre[pre.length - 1] + x)
  const best = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(Infinity))
  const back = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  best[0][0] = 0
  for (let k = 1; k <= n; k++) {
    for (let j = k; j <= m - (n - k); j++) {
      for (let i = k - 1; i < j; i++) {
        if (best[k - 1][i] === Infinity) continue
        const e = best[k - 1][i] + Math.abs(boxes[k - 1] - (pre[j] - pre[i]))
        if (e < best[k][j]) { best[k][j] = e; back[k][j] = i }
      }
    }
  }
  const cuts = []
  for (let k = n, j = m; k > 0; k--) { const i = back[k][j]; cuts.push([i, j]); j = i }
  return cuts.reverse()
}

/**
 * Consumption rows (as read) + booking rows (as read) → consumption rows with
 * the start and end of the booking they were made for.
 */
export function matchConsumption(rows, booking, { shifts = true } = {}) {
  const key = (d, sh, c) => `${text(d)}|${shifts ? shiftKey(sh) : ''}|${compKey(c)}`
  const book = new Map()
  for (const b of booking) {
    if (!b.d) continue
    const k = key(b.d, b.sh, b.componentId)
    if (!book.has(k)) book.set(k, [])
    book.get(k).push(b)
  }
  for (const list of book.values()) list.sort((x, y) => hhmm(x.s).localeCompare(hhmm(y.s)))
  const groups = new Map()
  rows.forEach((r, i) => {
    const k = key(r.d, r.sh, r.componentId)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(i)
  })
  const out = rows.map(r => ({ ...r, start: '', end: '', bookingRows: 0 }))
  for (const [k, idx] of groups) {
    const list = book.get(k)
    if (!list || !list.length) continue
    let use = idx
    if (idx.length > list.length) {
      // more consumption rows than booking rows: the closest box counts get one each, the rest stay blank
      const moulds = list.map(b => num(b.moulds))
      use = idx
        .map(i => ({ i, e: Math.min(...moulds.map(m => Math.abs(num(rows[i].boxes) - m))) }))
        .sort((a, b) => a.e - b.e).slice(0, list.length).map(x => x.i).sort((a, b) => a - b)
    }
    const cuts = splitByBoxes(use.map(i => num(rows[i].boxes)), list.map(b => num(b.moulds)))
    use.forEach((i, g) => {
      const [a, b] = cuts[g]
      Object.assign(out[i], { start: hhmm(list[a].s), end: hhmm(list[b - 1].e), bookingRows: b - a })
    })
  }
  return out
}

/** A source's consumption rows now (not cached). */
export async function readConsumption(row, source, { days = DAYS, top = 0, order = true } = {}) {
  const built = buildConsumptionStatement(row, source, { since: sinceOf(days), top, order })
  if (built.error) throw new Error(built.error)
  const raw = await readRows(row, built.sql, built.params)
  const rows = raw.map(r => {
    const values = {}
    built.values.forEach((v, i) => { values[v] = r[`v${i}`] == null ? null : Number.isFinite(Number(r[`v${i}`])) ? Number(r[`v${i}`]) : String(r[`v${i}`]) })
    return {
      d: text(r.d), time: hhmm(r.tm), sh: text(r.sh), componentId: compKey(r.componentId), componentName: text(r.componentName),
      mixer: text(r.mixer), boxes: num(r.boxes), batches: r.batches == null ? null : num(r.batches), values,
    }
  })
  return { rows, truncated: !top && raw.length > MAX_ROWS }
}

/** loopId → { at, readAt, rows, error, reading } */
const cache = new Map()
export const forgetConsumption = loopId => cache.delete(loopId)

/** The booking rows as read (not joined), to match against: the shared read, or a read of its own. */
async function bookingRows(loop, foundryId, DOC) {
  const entry = await bookingOf(loop, foundryId, DOC)
  if (entry.raw) return { raw: entry.raw, error: entry.error }
  const { source } = await configOf(loop.id)
  if (!source || !source.sourceId || !source.table || source.off) return { raw: [], error: 'Production Booking is not connected.' }
  const row = await connectionOf(foundryId, source.sourceId)
  if (!row) return { raw: [], error: 'The Production Booking database is no longer registered in Data sources.' }
  const lines = loopEquipment(DOC).mould.map(b => b.name).filter(Boolean)
  const { raw } = await readBooking(row, source, lines)
  return { raw, error: null }
}

/**
 * The loop's consumption rows with their booking times, read at most once a
 * minute. A failed read keeps the last good one and says why.
 */
export async function consumptionOf(loop, foundryId, DOC) {
  let entry = cache.get(loop.id)
  if (!entry) { entry = { at: 0, readAt: null, rows: [], error: null, bookingError: null, reading: null }; cache.set(loop.id, entry) }
  if (entry.reading) { await entry.reading; return entry }
  if (Date.now() - entry.at < FRESH_MS) return entry
  entry.reading = (async () => {
    try {
      const { consumption: source } = await configOf(loop.id)
      if (!source || !source.sourceId || !source.table) { Object.assign(entry, { rows: [], error: 'The consumption table is not connected yet.' }); return }
      if (source.off) { Object.assign(entry, { rows: [], error: 'The consumption table is disconnected.' }); return }
      const row = await connectionOf(foundryId, source.sourceId)
      if (!row) throw new Error('That database is no longer registered in Data sources.')
      const [{ rows }, booking, booked] = await Promise.all([
        readConsumption(row, source), bookingRows(loop, foundryId, DOC), configOf(loop.id),
      ])
      // shifts are matched only when both tables have a shift column
      const shifts = !!(source.columns?.shift && booked.source?.columns?.shift)
      Object.assign(entry, {
        rows: matchConsumption(rows, booking.raw, { shifts }), shifts, readAt: Date.now(), error: null, bookingError: booking.error || null,
      })
    } catch (error) {
      entry.error = String(error?.message || error).slice(0, 300)
    } finally {
      entry.at = Date.now()
    }
  })()
  try { await entry.reading } finally { entry.reading = null }
  return entry
}
